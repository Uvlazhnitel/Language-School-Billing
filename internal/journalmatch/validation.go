package journalmatch

import (
	"math"
	"strings"
	"time"

	"langschool/internal/journalimport"
	"langschool/internal/validation"
)

// Validate checks the stateless rematch input before any database queries.
// This review is advisory; the original workbook is revalidated by a future
// write stage rather than trusting client-supplied preview data.
func Validate(request Request) error {
	_, err := validateRequest(request.Preview, request.Decisions)
	return err
}

func validateRequest(preview journalimport.Preview, decisions Decisions) (map[BlockKey]BlockDecision, error) {
	if !journalimport.ValidPeriod(preview.Year, preview.Month) {
		return nil, journalimport.ErrInvalidPeriod
	}
	if preview.TeacherID <= 0 {
		return nil, journalimport.ErrInvalidTeacher
	}
	if len(preview.Blocks) > maxRows || len(decisions.Blocks) > maxRows || len(decisions.AcknowledgedWarnings) > maxWarnings {
		return nil, journalimport.ErrLimitExceeded
	}
	photo := preview.SourceType == journalimport.PhotoSourceType
	maxColumns := 10
	if photo {
		maxColumns = journalimport.MaxPhotoLessonColumns
	}
	rows := map[BlockKey]map[int]bool{}
	rowCount, warningCount := 0, len(preview.Warnings)
	for _, block := range preview.Blocks {
		key := BlockKey{block.SourceSheet, block.SourceStartRow}
		if key.SourceSheet == "" || len(key.SourceSheet) > 256 || key.SourceStartRow <= 0 || key.SourceStartRow > maxRows || rows[key] != nil {
			return nil, ErrInvalidReview
		}
		if block.LessonType != journalimport.Group && block.LessonType != journalimport.Individual && block.LessonType != journalimport.Unknown {
			return nil, ErrInvalidReview
		}
		rowCount += len(block.Students)
		warningCount += len(block.Warnings)
		if rowCount > maxRows || warningCount > maxWarnings || len(block.LessonColumns) > maxColumns {
			return nil, journalimport.ErrLimitExceeded
		}
		rows[key] = map[int]bool{}
		columns := map[int]bool{}
		for _, lesson := range block.LessonColumns {
			date, err := time.Parse("2006-01-02", lesson.Date)
			if err != nil || date.Year() != preview.Year || int(date.Month()) != preview.Month || (!photo && (lesson.SourceColumn < 2 || lesson.SourceColumn > 11)) || (photo && (lesson.SourceColumn < 1 || lesson.SourceColumn > maxRows)) || columns[lesson.SourceColumn] {
				return nil, ErrInvalidReview
			}
			columns[lesson.SourceColumn] = true
		}
		distinctNames := map[string]bool{}
		for _, student := range block.Students {
			distinctNames[strings.ToLower(strings.Join(strings.Fields(student.RawName), " "))] = true
			if strings.TrimSpace(student.RawName) == "" || len(student.RawName) > 4096 || student.SourceRow <= 0 || (!photo && student.SourceRow <= key.SourceStartRow) || student.SourceRow > maxRows || rows[key][student.SourceRow] || len(student.AttendanceEntries) != len(block.LessonColumns) {
				return nil, ErrInvalidReview
			}
			rows[key][student.SourceRow] = true
			warningCount += len(student.Warnings)
			if warningCount > maxWarnings {
				return nil, journalimport.ErrLimitExceeded
			}
			for i, entry := range student.AttendanceEntries {
				lesson := block.LessonColumns[i]
				if entry.Date != lesson.Date || entry.SourceColumn != lesson.SourceColumn {
					return nil, ErrInvalidReview
				}
				if entry.Hours != nil && (math.IsNaN(*entry.Hours) || math.IsInf(*entry.Hours, 0) || validation.ValidateQuarterHours(*entry.Hours) != nil) {
					return nil, ErrInvalidReview
				}
			}
		}
		listed := len(distinctNames)
		if photo {
			listed = block.ListedStudentCount
			if listed < len(block.Students) || listed > maxRows {
				return nil, ErrInvalidReview
			}
		}
		typeByCount := journalimport.Unknown
		if listed == 1 {
			typeByCount = journalimport.Individual
		} else if listed > 1 {
			typeByCount = journalimport.Group
		}
		if block.LessonType != typeByCount {
			return nil, ErrInvalidReview
		}
	}
	if warningCount > maxWarnings {
		return nil, journalimport.ErrLimitExceeded
	}
	choices := map[BlockKey]BlockDecision{}
	for _, decision := range decisions.Blocks {
		if rows[decision.BlockKey] == nil || (decision.CourseID != nil && *decision.CourseID < 0) {
			return nil, ErrInvalidReview
		}
		if _, ok := choices[decision.BlockKey]; ok || len(decision.Students) > len(rows[decision.BlockKey]) {
			return nil, ErrInvalidReview
		}
		seen := map[int]bool{}
		for _, student := range decision.Students {
			if !rows[decision.BlockKey][student.SourceRow] || seen[student.SourceRow] || (student.StudentID != nil && *student.StudentID < 0) || len(student.ExclusionReason) > maxReasonLength {
				return nil, ErrInvalidReview
			}
			seen[student.SourceRow] = true
		}
		choices[decision.BlockKey] = decision
	}
	return choices, nil
}
