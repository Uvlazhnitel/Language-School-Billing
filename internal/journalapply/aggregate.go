package journalapply

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"math"
	"sort"
	"strings"

	"langschool/internal/journalimport"
	"langschool/internal/journalmatch"
	"langschool/internal/validation"
)

func Digest(value any) (string, error) {
	data, err := json.Marshal(value)
	if err != nil {
		return "", err
	}
	hash := sha256.Sum256(data)
	return hex.EncodeToString(hash[:]), nil
}

func validQuantity(value float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0) && validation.ValidateQuarterHours(value) == nil
}

// Aggregate validates all Stage 2 review requirements other than the specific
// cross-block overlap warning which requires a separate pair confirmation.
// Expected identities must exactly match the fresh server-side matching result.
func Aggregate(parsed journalimport.Preview, matching journalmatch.Result, expected []ExpectedBlock) ([]PairReview, int, error) {
	if len(expected) != len(parsed.Blocks) || len(matching.Blocks) != len(parsed.Blocks) {
		return nil, 0, ErrMatchingChanged
	}
	byBlock := map[journalmatch.BlockKey]ExpectedBlock{}
	for _, block := range expected {
		if _, ok := byBlock[block.BlockKey]; ok {
			return nil, 0, ErrInvalidReview
		}
		byBlock[block.BlockKey] = block
	}
	for _, warning := range matching.ParsingWarnings {
		if !warning.Resolved {
			return nil, 0, ErrUnreviewed
		}
	}
	pairs := map[PairKey]*PairReview{}
	excluded := 0
	for bi, block := range matching.Blocks {
		source := parsed.Blocks[bi]
		visible, ok := byBlock[block.BlockKey]
		if !ok || visible.CourseID != block.CourseID || len(visible.Students) != len(block.Students) {
			return nil, 0, ErrMatchingChanged
		}
		if (block.CourseStatus != "matched" && !block.Excluded) || len(block.Warnings) != 0 {
			return nil, 0, ErrUnreviewed
		}
		for _, warning := range block.ParsingWarnings {
			if !warning.Resolved {
				return nil, 0, ErrUnreviewed
			}
		}
		visibleRows := map[int]ExpectedStudent{}
		for _, row := range visible.Students {
			if _, ok := visibleRows[row.SourceRow]; ok {
				return nil, 0, ErrInvalidReview
			}
			visibleRows[row.SourceRow] = row
		}
		courseName := ""
		for _, course := range block.Candidates {
			if course.ID == block.CourseID {
				courseName = course.Name
				break
			}
		}
		for si, student := range block.Students {
			expectedRow, ok := visibleRows[student.SourceRow]
			if !ok || expectedRow.Excluded != student.Excluded || (!student.Excluded && expectedRow.StudentID != student.StudentID) {
				return nil, 0, ErrMatchingChanged
			}
			if student.Excluded {
				if strings.TrimSpace(student.ExclusionReason) == "" || len(student.Warnings) != 0 {
					return nil, 0, ErrUnreviewed
				}
				excluded++
				continue
			}
			if student.Status != "matched" || student.StudentID <= 0 || block.CourseID <= 0 || student.Enrollment.Status != "valid" || student.Enrollment.EnrollmentID <= 0 || courseName == "" {
				return nil, 0, ErrUnreviewed
			}
			for _, issue := range student.Warnings {
				if issue.Code != "overlappingBlocks" {
					return nil, 0, ErrUnreviewed
				}
			}
			row := source.Students[si]
			if row.SourceRow != student.SourceRow || len(row.AttendanceEntries) == 0 {
				return nil, 0, ErrUnreviewed
			}
			key := PairKey{student.StudentID, block.CourseID}
			pair := pairs[key]
			if pair == nil {
				pair = &PairReview{PairKey: key, StudentName: student.DisplayName, CourseName: courseName, LessonType: block.LessonType, EnrollmentID: student.Enrollment.EnrollmentID, BillingMode: student.Enrollment.BillingMode, Sources: []SourceRow{}, Issues: []string{}}
				pairs[key] = pair
			}
			if pair.EnrollmentID != student.Enrollment.EnrollmentID || pair.LessonType != block.LessonType || pair.BillingMode != student.Enrollment.BillingMode {
				return nil, 0, ErrUnreviewed
			}
			for _, entry := range row.AttendanceEntries {
				if entry.Hours == nil || !validQuantity(*entry.Hours) {
					return nil, 0, ErrUnreviewed
				}
				pair.ImportedHours += *entry.Hours
			}
			pair.Sources = append(pair.Sources, SourceRow{BlockKey: block.BlockKey, SourceRow: row.SourceRow, SourceLabel: source.SourceLabel, RawName: row.RawName, LessonType: block.LessonType, Entries: row.AttendanceEntries})
		}
	}
	result := make([]PairReview, 0, len(pairs))
	for _, pair := range pairs {
		if !validQuantity(pair.ImportedHours) {
			return nil, 0, ErrUnreviewed
		}
		sort.Slice(pair.Sources, func(i, j int) bool {
			a, b := pair.Sources[i], pair.Sources[j]
			if a.SourceSheet != b.SourceSheet {
				return a.SourceSheet < b.SourceSheet
			}
			if a.SourceStartRow != b.SourceStartRow {
				return a.SourceStartRow < b.SourceStartRow
			}
			return a.SourceRow < b.SourceRow
		})
		canonical := append([]SourceRow(nil), pair.Sources...)
		for i := range canonical {
			canonical[i].SourceLabel = ""
		}
		key, err := Digest(struct {
			PairKey
			Sources []SourceRow
		}{pair.PairKey, canonical})
		if err != nil {
			return nil, 0, err
		}
		pair.SourceKey = key
		result = append(result, *pair)
	}
	sort.Slice(result, func(i, j int) bool {
		a, b := result[i], result[j]
		if a.StudentID != b.StudentID {
			return a.StudentID < b.StudentID
		}
		return a.CourseID < b.CourseID
	})
	if len(result) == 0 {
		return nil, 0, ErrUnreviewed
	}
	return result, excluded, nil
}

// ApplyDecisions validates pair identities and calculates final billing quantities.
// Database state and locks are added separately to the final review.
func ApplyDecisions(pairs []PairReview, decisions []PairDecision) error {
	choices := map[PairKey]PairDecision{}
	for _, decision := range decisions {
		if _, exists := choices[decision.PairKey]; exists || len(decision.ExclusionReason) > 1000 {
			return ErrInvalidReview
		}
		choices[decision.PairKey] = decision
	}
	for i := range pairs {
		pair := &pairs[i]
		decision, found := choices[pair.PairKey]
		if found && decision.SourceKey != pair.SourceKey {
			return ErrInvalidReview
		}
		delete(choices, pair.PairKey)
		decision.PairKey, decision.SourceKey = pair.PairKey, pair.SourceKey
		decision.ExclusionReason = strings.TrimSpace(decision.ExclusionReason)
		pair.Decision = decision
		if decision.Excluded {
			pair.Status = "excluded"
			if decision.ExclusionReason == "" {
				pair.Issues = append(pair.Issues, "exclusionReasonRequired")
			}
			continue
		}
		if !decision.Complete {
			pair.Issues = append(pair.Issues, "confirmComplete")
		}
		if len(pair.Sources) > 1 && !decision.OverlapConfirmed {
			pair.Issues = append(pair.Issues, "confirmOverlap")
		}
		switch pair.BillingMode {
		case "per_lesson":
			if decision.SubscriptionQuantity != nil || decision.SubscriptionConfirmed {
				return ErrInvalidReview
			}
			hours := pair.ImportedHours
			pair.FinalQuantity = &hours
		case "subscription":
			if decision.SubscriptionQuantity != nil && validQuantity(*decision.SubscriptionQuantity) {
				pair.FinalQuantity = decision.SubscriptionQuantity
			} else {
				pair.Issues = append(pair.Issues, "subscriptionQuantityRequired")
			}
			if !decision.SubscriptionConfirmed {
				pair.Issues = append(pair.Issues, "confirmSubscription")
			}
		default:
			return ErrUnreviewed
		}
		if pair.FinalQuantity != nil && *pair.FinalQuantity == 0 && !decision.ZeroConfirmed {
			pair.Issues = append(pair.Issues, "confirmZero")
		}
	}
	if len(choices) != 0 {
		return ErrInvalidReview
	}
	return nil
}

// TeacherHours is source attendance evidence, independent of billable quantities.
func TeacherHours(pairs []PairReview) float64 {
	type column struct {
		journalmatch.BlockKey
		index int
	}
	maxima := map[column]float64{}
	for _, pair := range pairs {
		if pair.Decision.Excluded {
			continue
		}
		for _, row := range pair.Sources {
			for _, entry := range row.Entries {
				key := column{row.BlockKey, entry.SourceColumn}
				if entry.Hours != nil && *entry.Hours > maxima[key] {
					maxima[key] = *entry.Hours
				}
			}
		}
	}
	var sum float64
	for _, hours := range maxima {
		sum += hours
	}
	return sum
}

// OutcomeHash identifies the effective source mapping and final quantities,
// excluding reason wording and timestamps. Excluded source coordinates are
// implicit in the included rows and the unchanged original file hash.
func OutcomeHash(source string, pairs []PairReview) (string, error) {
	type outcomePair struct {
		PairKey
		SourceKey string
		Quantity  float64
	}
	included := []outcomePair{}
	for _, pair := range pairs {
		if pair.Decision.Excluded {
			continue
		}
		if pair.FinalQuantity == nil {
			return "", ErrInvalidReview
		}
		included = append(included, outcomePair{pair.PairKey, pair.SourceKey, *pair.FinalQuantity})
	}
	return Digest(struct {
		Source string
		Pairs  []outcomePair
	}{source, included})
}
