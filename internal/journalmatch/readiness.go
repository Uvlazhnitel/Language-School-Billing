package journalmatch

import (
	"fmt"

	"langschool/internal/journalimport"
)

func reasonedExclusion(student StudentMatch) bool {
	return student.Excluded && student.ExclusionReason != ""
}

func allRowsExcluded(block BlockMatch) bool {
	if !block.Excluded {
		return false
	}
	for _, student := range block.Students {
		if !reasonedExclusion(student) {
			return false
		}
	}
	return true
}

func identitiesAccountedFor(block BlockMatch) bool {
	ids := map[int]bool{}
	for _, student := range block.Students {
		if reasonedExclusion(student) {
			continue
		}
		if student.Status != "matched" || student.StudentID <= 0 || student.Enrollment.Status != "valid" || ids[student.StudentID] {
			return false
		}
		ids[student.StudentID] = true
	}
	return block.LessonType != journalimport.Individual || len(ids) <= 1
}

// ParsingWarningID identifies the warning recorded in a review decision.
func ParsingWarningID(scope string, index int, warning journalimport.Warning) string {
	return fmt.Sprintf("%s/%s/%d/%d/%s/%d", scope, warning.SourceSheet, warning.SourceRow, warning.SourceColumn, warning.Code, index)
}

func reviewParsing(preview journalimport.Preview, decisions Decisions, result *Result) error {
	acknowledged := map[string]bool{}
	known := map[string]bool{}
	for _, id := range decisions.AcknowledgedWarnings {
		acknowledged[id] = true
	}
	add := func(warning journalimport.Warning, scope string, index int, block *BlockMatch, student *StudentMatch) ParsingReview {
		id := ParsingWarningID(scope, index, warning)
		known[id] = true
		review := ParsingReview{ID: id, Warning: warning, Blocking: true}
		switch warning.Code {
		case "missingTotalHeader", "missingFooter", "inconsistentTotal":
			review.Blocking, review.CanAcknowledge = false, true
		case "unexpectedIndividualRows":
			review.Blocking = false
			review.CanAcknowledge = block != nil && identitiesAccountedFor(*block)
		case "duplicateName":
			review.Resolved = block != nil && identitiesAccountedFor(*block)
		case "noLessonDates":
			review.Resolved = block != nil && allRowsExcluded(*block)
		}
		if student != nil && reasonedExclusion(*student) {
			review.Resolved = true
		}
		if block != nil && !review.Blocking && allRowsExcluded(*block) {
			review.Resolved = true
		}
		if review.CanAcknowledge && acknowledged[id] {
			review.Acknowledged, review.Resolved = true, true
		}
		return review
	}
	for i, warning := range preview.Warnings {
		result.ParsingWarnings = append(result.ParsingWarnings, add(warning, "journal", i, nil, nil))
	}
	for bi, block := range preview.Blocks {
		matched := &result.Blocks[bi]
		scope := fmt.Sprintf("block/%d", bi)
		for i, warning := range block.Warnings {
			matched.ParsingWarnings = append(matched.ParsingWarnings, add(warning, scope, i, matched, nil))
		}
		// Independently check missing dates and invalid entries. A stateless
		// client cannot turn malformed attendance into a confirmed zero by
		// omitting a warning from the review request.
		if len(block.LessonColumns) == 0 && !allRowsExcluded(*matched) {
			matched.Warnings = append(matched.Warnings, Warning{Code: "noValidLessons"})
		}
		for si, student := range block.Students {
			row := &matched.Students[si]
			for i, warning := range student.Warnings {
				matched.ParsingWarnings = append(matched.ParsingWarnings, add(warning, fmt.Sprintf("%s/row/%d", scope, student.SourceRow), i, matched, row))
			}
			if !reasonedExclusion(*row) {
				for _, entry := range student.AttendanceEntries {
					if entry.Hours == nil {
						row.Warnings = append(row.Warnings, Warning{Code: "invalidAttendance"})
						break
					}
				}
			}
		}
	}
	for id := range acknowledged {
		if !known[id] {
			return ErrInvalidReview
		}
	}
	return nil
}

func summarize(result *Result) {
	summary := Summary{Ready: true}
	for _, review := range result.ParsingWarnings {
		if !review.Resolved {
			summary.ParsingWarningsRequiringReview++
			summary.Ready = false
		}
	}
	for i := range result.Blocks {
		block := &result.Blocks[i]
		block.Ready = (block.CourseStatus == "matched" || block.Excluded) && len(block.Warnings) == 0
		switch block.CourseStatus {
		case "matched":
			summary.MatchedBlocks++
		case "excluded":
		default:
			summary.BlocksRequiringCourseSelection++
		}
		rowWarnings := map[int]bool{}
		for _, review := range block.ParsingWarnings {
			if !review.Resolved {
				summary.ParsingWarningsRequiringReview++
				rowWarnings[review.Warning.SourceRow] = true
				block.Ready = false
			}
		}
		for _, student := range block.Students {
			if student.Excluded {
				summary.ExcludedStudents++
				if !reasonedExclusion(student) {
					block.Ready = false
					summary.StudentsRequiringReview++
				}
				continue
			}
			summary.IncludedStudents++
			if student.Status == "matched" {
				summary.MatchedStudents++
			}
			switch student.Enrollment.Status {
			case "missing", "inactive", "incompatible":
				summary.EnrollmentIssues++
			}
			if student.Status != "matched" || student.Enrollment.Status != "valid" || len(student.Warnings) > 0 || rowWarnings[student.SourceRow] {
				summary.StudentsRequiringReview++
				block.Ready = false
			}
		}
		if !block.Ready {
			summary.Ready = false
		}
	}
	summary.Ready = summary.Ready && summary.IncludedStudents > 0
	result.Summary = summary
}
