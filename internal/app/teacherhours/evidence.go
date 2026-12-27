package teacherhours

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"math"
	"time"

	"langschool/ent"
	"langschool/internal/journalapply"
	"langschool/internal/journalimport"
	"langschool/internal/journalmatch"
	"langschool/internal/validation"
)

type evidenceCell struct {
	quarters *int64
	raw      string
}
type evidenceColumn struct {
	id    int
	date  string
	issue *Issue
}
type evidenceRow struct {
	id        int
	name      string
	studentID int
	cells     map[int]evidenceCell
	issue     *Issue
}
type evidenceBlock struct {
	location   Location
	courseID   int
	courseName string
	lessonType journalimport.LessonType
	columns    []evidenceColumn
	rows       []evidenceRow
	issue      *Issue
}
type sourceEvidence struct {
	source Source
	digest string
	blocks []evidenceBlock
	issues []Issue
}

func identity(parts ...any) string {
	data, _ := json.Marshal(parts)
	hash := sha256.Sum256(data)
	return hex.EncodeToString(hash[:])
}
func issueAt(location Location, code string, canInclude bool) Issue {
	return Issue{Location: location, ID: identity(location.ImportID, location.SourceSheet, location.Block, location.Row, location.Column, code), Code: code, CanInclude: canInclude}
}
func lessonIdentity(location Location) string {
	return identity(location.ImportID, location.SourceSheet, location.Block, location.Column)
}
func quarters(value *float64) *int64 {
	if value == nil || math.IsNaN(*value) || math.IsInf(*value, 0) || *value < 0 || *value > float64(maxSafeInteger)/4 || validation.ValidateQuarterHours(*value) != nil {
		return nil
	}
	result := int64(*value * 4)
	return &result
}
func hourValue(q *int64) *float64 {
	if q == nil {
		return nil
	}
	hours := float64(*q) / 4
	return &hours
}
func validDate(raw string, year, month int) bool {
	date, err := time.Parse("2006-01-02", raw)
	return err == nil && date.Year() == year && int(date.Month()) == month
}

func loadEvidence(record *ent.JournalImport) sourceEvidence {
	result := sourceEvidence{source: Source{ImportID: record.ImportID, Filename: record.SourceFilename, SourceType: record.SourceType, Fingerprint: record.SourceSha256, AppliedAt: record.AppliedAt, Status: "unavailable"}, digest: identity(record.PlanJSON, record.ResultJSON, record.SourceSha256)}
	var plan journalapply.Plan
	if record.Status != "applied" || json.Unmarshal([]byte(record.PlanJSON), &plan) != nil ||
		plan.Parsed.TeacherID != record.TeacherID || plan.Parsed.Year != record.Year || plan.Parsed.Month != record.Month ||
		plan.Request.SourceFingerprint != record.SourceSha256 || len(plan.Parsed.Blocks) == 0 {
		result.source.UnavailableReason = "missingPlan"
		return result
	}
	if record.SourceType != "xlsx" && record.SourceType != journalimport.PhotoSourceType {
		result.source.UnavailableReason = "unsupportedSource"
		return result
	}
	if record.SourceType == journalimport.PhotoSourceType && plan.Parsed.SourceType != journalimport.PhotoSourceType {
		result.source.UnavailableReason = "invalidPlan"
		return result
	}
	if len(plan.Parsed.Blocks) > 10000 {
		result.source.UnavailableReason = "invalidPlan"
		return result
	}
	type rowKey struct {
		journalmatch.BlockKey
		row int
	}
	type matchedRow struct {
		studentID, courseID   int
		reason, invoiceStatus string
		excluded              bool
	}
	matched := map[rowKey]matchedRow{}
	courses := map[int]string{}
	for _, pair := range plan.Review.Pairs {
		if pair.CourseName != "" {
			courses[pair.CourseID] = pair.CourseName
		}
		for _, row := range pair.Sources {
			key := rowKey{row.BlockKey, row.SourceRow}
			matched[key] = matchedRow{studentID: pair.StudentID, courseID: pair.CourseID, reason: pair.Decision.ExclusionReason, invoiceStatus: pair.InvoiceStatus, excluded: pair.Decision.Excluded}
		}
	}
	expected := map[journalmatch.BlockKey]journalapply.ExpectedBlock{}
	for _, block := range plan.Request.ExpectedMatches {
		expected[block.BlockKey] = block
	}
	exclusions := map[rowKey]string{}
	for _, block := range plan.Request.Decisions.Blocks {
		for _, student := range block.Students {
			if student.Excluded {
				exclusions[rowKey{block.BlockKey, student.SourceRow}] = student.ExclusionReason
			}
		}
	}
	seenBlocks := map[journalmatch.BlockKey]bool{}
	for _, source := range plan.Parsed.Blocks {
		key := journalmatch.BlockKey{SourceSheet: source.SourceSheet, SourceStartRow: source.SourceStartRow}
		if source.SourceSheet == "" || source.SourceStartRow <= 0 || seenBlocks[key] {
			result.source.UnavailableReason = "invalidPlan"
			return result
		}
		seenBlocks[key] = true
		label := source.SourceLabel
		if label == "" {
			label = source.SourceSheet
		}
		location := Location{ImportID: record.ImportID, SourceSheet: source.SourceSheet, SourceLabel: label, Block: source.SourceStartRow}
		block := evidenceBlock{location: location, lessonType: source.LessonType}
		association, hasAssociation := expected[key]
		block.courseID = association.CourseID
		block.courseName = courses[block.courseID]
		if source.LessonType != journalimport.Group && source.LessonType != journalimport.Individual {
			issue := issueAt(location, "invalidLessonType", false)
			block.issue = &issue
		} else if !hasAssociation || block.courseID <= 0 {
			issue := issueAt(location, "unassignedCourse", true)
			block.issue = &issue
		}
		dates := map[int]string{}
		for _, column := range source.LessonColumns {
			if _, exists := dates[column.SourceColumn]; column.SourceColumn <= 0 || exists {
				result.source.UnavailableReason = "invalidPlan"
				return result
			}
			dates[column.SourceColumn] = column.Date
			item := evidenceColumn{id: column.SourceColumn, date: column.Date}
			if !validDate(column.Date, record.Year, record.Month) {
				loc := location
				loc.Column = column.SourceColumn
				issue := issueAt(loc, "invalidDate", false)
				issue.OriginalReason = column.Date
				item.issue = &issue
			}
			block.columns = append(block.columns, item)
		}
		expectedRows := map[int]journalapply.ExpectedStudent{}
		for _, row := range association.Students {
			expectedRows[row.SourceRow] = row
		}
		seenRows := map[int]bool{}
		for _, student := range source.Students {
			if student.SourceRow <= 0 || seenRows[student.SourceRow] {
				result.source.UnavailableReason = "invalidPlan"
				return result
			}
			seenRows[student.SourceRow] = true
			row := evidenceRow{id: student.SourceRow, name: student.RawName, cells: map[int]evidenceCell{}}
			loc := location
			loc.Row = row.id
			matchedKey := rowKey{key, row.id}
			previous, wasMatched := matched[matchedKey]
			expectedRow, wasExpected := expectedRows[row.id]
			row.studentID = expectedRow.StudentID
			reason := exclusions[matchedKey]
			code := ""
			switch {
			case wasExpected && expectedRow.Excluded:
				code = "billingExclusion"
				if reason == "" {
					reason = "—"
				}
			case wasMatched && previous.excluded:
				code = "billingExclusion"
				reason = previous.reason
			case !wasExpected || !wasMatched || expectedRow.StudentID != previous.studentID || block.courseID != previous.courseID:
				code = "unverifiedRow"
			}
			if code != "" {
				issue := issueAt(loc, code, true)
				issue.StudentName = row.name
				issue.OriginalReason = reason
				issue.InvoiceStatus = previous.invoiceStatus
				row.issue = &issue
			}
			for _, entry := range student.AttendanceEntries {
				date, known := dates[entry.SourceColumn]
				if !known {
					cellLoc := loc
					cellLoc.Column = entry.SourceColumn
					issue := issueAt(cellLoc, "unexpectedEntry", false)
					issue.StudentName = row.name
					issue.Values = []EvidenceValue{{Column: entry.SourceColumn, Date: entry.Date, Hours: hourValue(quarters(entry.Hours))}}
					result.issues = append(result.issues, issue)
					continue
				}
				value := quarters(entry.Hours)
				if entry.Date != date {
					value = nil
				}
				if _, already := row.cells[entry.SourceColumn]; already {
					value = nil
				}
				row.cells[entry.SourceColumn] = evidenceCell{quarters: value}
			}
			for _, warning := range student.Warnings {
				if warning.Code == "invalidAttendance" {
					if cell, ok := row.cells[warning.SourceColumn]; ok {
						cell.raw = warning.RawValue
						row.cells[warning.SourceColumn] = cell
					}
				}
				appendWarning(&result, loc, warning, dates)
			}
			if row.issue != nil {
				row.issue.Values = rowValues(block.columns, row)
			}
			block.rows = append(block.rows, row)
		}
		for _, warning := range source.Warnings {
			appendWarning(&result, location, warning, dates)
		}
		result.blocks = append(result.blocks, block)
	}
	for _, warning := range plan.Parsed.Warnings {
		appendWarning(&result, Location{ImportID: record.ImportID, SourceSheet: warning.SourceSheet, SourceLabel: warning.SourceSheet}, warning, nil)
	}
	if record.SourceType == journalimport.PhotoSourceType {
		supplementPhoto(&result, plan, record.Year, record.Month)
	}
	result.source.Status = "available"
	return result
}

func rowValues(columns []evidenceColumn, row evidenceRow) []EvidenceValue {
	values := make([]EvidenceValue, 0, len(columns))
	for _, column := range columns {
		cell := row.cells[column.id]
		values = append(values, EvidenceValue{Column: column.id, Date: column.date, Hours: hourValue(cell.quarters), RawValue: cell.raw})
	}
	return values
}

func appendWarning(result *sourceEvidence, loc Location, warning journalimport.Warning, dates map[int]string) {
	switch warning.Code {
	case "missingFooter", "missingTotalHeader", "inconsistentTotal", "duplicateName", "unexpectedIndividualRows":
		return
	case "invalidAttendance":
		// A known student/date cell is already reviewed as an invalid entry.
		if loc.Row > 0 && dates[warning.SourceColumn] != "" {
			return
		}
	}
	if warning.SourceRow > 0 {
		loc.Row = warning.SourceRow
	}
	loc.Column = warning.SourceColumn
	issue := issueAt(loc, "sourceWarning:"+warning.Code, false)
	issue.OriginalReason = warning.RawValue
	for _, existing := range result.issues {
		if existing.ID == issue.ID {
			return
		}
	}
	result.issues = append(result.issues, issue)
}
