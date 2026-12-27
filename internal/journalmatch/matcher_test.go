package journalmatch

import (
	"context"
	"errors"
	"strings"
	"testing"

	"langschool/internal/journalimport"
)

func ptr(v int) *int { return &v }

func syntheticBlock(row int, names ...string) journalimport.Block {
	block := journalimport.Block{
		SourceSheet: "Synthetic journal", SourceStartRow: row,
		LessonColumns: []journalimport.LessonColumn{{Date: "2026-09-10", SourceColumn: 2}},
		Students:      []journalimport.Student{}, Warnings: []journalimport.Warning{},
	}
	seen := map[string]bool{}
	for i, name := range names {
		hours := 1.5
		seen[strings.ToLower(strings.Join(strings.Fields(name), " "))] = true
		block.Students = append(block.Students, journalimport.Student{
			RawName: name, SourceRow: row + i + 1, TotalHours: hours,
			AttendanceEntries: []journalimport.AttendanceEntry{{Date: "2026-09-10", SourceColumn: 2, Hours: &hours}},
			Warnings:          []journalimport.Warning{},
		})
	}
	switch len(seen) {
	case 0:
		block.LessonType = journalimport.Unknown
	case 1:
		block.LessonType = journalimport.Individual
	default:
		block.LessonType = journalimport.Group
	}
	return block
}

func syntheticPreview(blocks ...journalimport.Block) journalimport.Preview {
	return journalimport.Preview{Metadata: journalimport.Metadata{TeacherID: 1, Year: 2026, Month: 9, SourceFilename: "test.xlsx"}, Blocks: blocks, Warnings: []journalimport.Warning{}}
}

func factStudent(id int, name string) StudentFact {
	return StudentFact{ID: id, DisplayName: name, Active: true}
}
func factCourse(id int, name string, lessonType journalimport.LessonType) CourseFact {
	return CourseFact{ID: id, Name: name, Type: lessonType, Active: true, TeacherID: 1}
}
func factEnrollment(id, studentID, courseID int) EnrollmentFact {
	return EnrollmentFact{ID: id, StudentID: studentID, CourseID: courseID, Active: true, BillingMode: "per_lesson"}
}

func review(t *testing.T, preview journalimport.Preview, facts Facts, decisions Decisions) Result {
	t.Helper()
	result, err := Match(context.Background(), preview, decisions, facts)
	if err != nil {
		t.Fatal(err)
	}
	return result
}

func hasMatchWarning(warnings []Warning, code string) bool {
	for _, warning := range warnings {
		if warning.Code == code {
			return true
		}
	}
	return false
}

func TestExactStudentNameNormalization(t *testing.T) {
	facts := Facts{
		Students:    []StudentFact{factStudent(1, "Ērika Anna Kalniņa"), factStudent(2, "Jānis Ozols")},
		Courses:     []CourseFact{factCourse(11, "English individual", journalimport.Individual), factCourse(12, "English group", journalimport.Group)},
		Enrollments: []EnrollmentFact{factEnrollment(21, 1, 11), factEnrollment(22, 1, 12)},
	}
	for _, name := range []string{"Ērika Anna Kalniņa", "ēRIKA ANNA KALNIŅA", " Ērika\u00a0  Anna\tKalniņa ", "Kalniņa Ērika Anna", "E\u0304rika Anna Kalnin\u0327a"} {
		t.Run(name, func(t *testing.T) {
			result := review(t, syntheticPreview(syntheticBlock(1, name)), facts, Decisions{})
			block := result.Blocks[0]
			if block.Students[0].StudentID != 1 || block.Students[0].Status != "matched" || block.CourseID != 11 || !result.Summary.Ready {
				t.Fatalf("exact name not resolved: %+v", result)
			}
		})
	}
}

func TestAmbiguousApproximateMissingAndDuplicateNames(t *testing.T) {
	facts := Facts{Students: []StudentFact{factStudent(1, "Anna Ivanova"), factStudent(2, "Anna Ivanova"), factStudent(3, "Ērika Ozola"), factStudent(4, "Jānis Liepa")}, Courses: []CourseFact{factCourse(11, "Individual", journalimport.Individual)}, Enrollments: []EnrollmentFact{factEnrollment(12, 2, 11)}}
	for _, tc := range []struct {
		name, status string
		firstID      int
	}{
		{"Anna Ivanova", "ambiguous", 2},
		{"Anna Ivonova", "ambiguous", 2},
		{"Anna", "ambiguous", 2},
		{"Anma", "ambiguous", 2},
		{"Erika Ozola", "ambiguous", 3},
		{"Unrecognized Person", "not_found", 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			result := review(t, syntheticPreview(syntheticBlock(1, tc.name)), facts, Decisions{})
			student := result.Blocks[0].Students[0]
			if student.Status != tc.status || student.StudentID != 0 || result.Summary.Ready {
				t.Fatalf("unexpected result: %+v", student)
			}
			if tc.firstID != 0 && (len(student.Candidates) == 0 || student.Candidates[0].ID != tc.firstID) {
				t.Fatalf("candidate priority: %+v", student.Candidates)
			}
		})
	}
	result := review(t, syntheticPreview(syntheticBlock(1, "Anna Ivanova")), facts, Decisions{Blocks: []BlockDecision{{BlockKey: BlockKey{"Synthetic journal", 1}, Students: []StudentDecision{{SourceRow: 2, StudentID: ptr(2)}}}}})
	if !result.Summary.Ready || result.Blocks[0].Students[0].StudentID != 2 || result.Blocks[0].CourseID != 11 {
		t.Fatalf("manual identity did not resolve: %+v", result)
	}
	// Close but distinct full names force a review even in the presence of an exact match.
	facts.Students[1].DisplayName = "Anna Ivanovs"
	conflict := review(t, syntheticPreview(syntheticBlock(1, "Anna Ivanova")), facts, Decisions{})
	if conflict.Blocks[0].Students[0].Status != "ambiguous" {
		t.Fatalf("similar full-name conflict was auto-matched: %+v", conflict)
	}
}

func groupFacts() Facts {
	return Facts{
		Students:    []StudentFact{factStudent(1, "Anna Petrova"), factStudent(2, "Jānis Ozols"), factStudent(3, "Maria Liepa"), factStudent(4, "Robert Stone")},
		Courses:     []CourseFact{factCourse(11, "English A2", journalimport.Group), factCourse(12, "Latvian A2", journalimport.Group), factCourse(13, "Individual English", journalimport.Individual)},
		Enrollments: []EnrollmentFact{factEnrollment(21, 1, 11), factEnrollment(22, 2, 11), factEnrollment(23, 3, 11), factEnrollment(24, 1, 12), factEnrollment(25, 3, 12), factEnrollment(26, 4, 12), factEnrollment(27, 1, 13)},
	}
}

func TestCommonEnrollmentsAndManualReevaluation(t *testing.T) {
	facts := groupFacts()
	preview := syntheticPreview(syntheticBlock(1, "Anna Petrova", "Jānis Ozols", "Maria Liepa"))
	result := review(t, preview, facts, Decisions{})
	if result.Blocks[0].CourseID != 11 || result.Blocks[0].CourseStatus != "matched" || !result.Summary.Ready || result.Summary.MatchedStudents != 3 {
		t.Fatalf("wrong common course: %+v", result)
	}
	facts.Enrollments = append(facts.Enrollments, factEnrollment(28, 2, 12))
	ambiguous := review(t, preview, facts, Decisions{})
	if ambiguous.Blocks[0].CourseID != 0 || ambiguous.Blocks[0].CourseStatus != "ambiguous" || ambiguous.Summary.Ready {
		t.Fatalf("multiple common courses: %+v", ambiguous)
	}
	decisions := Decisions{Blocks: []BlockDecision{{BlockKey: BlockKey{"Synthetic journal", 1}, CourseID: ptr(11)}}}
	selected := review(t, preview, facts, decisions)
	if !selected.Summary.Ready {
		t.Fatalf("selected compatible course: %+v", selected)
	}
	decisions.Blocks[0].Students = []StudentDecision{{SourceRow: 3, StudentID: ptr(4)}}
	changed := review(t, preview, facts, decisions)
	if changed.Blocks[0].CourseID != 11 || changed.Blocks[0].Students[1].StudentID != 4 || changed.Blocks[0].Students[1].Enrollment.Status != "missing" || changed.Summary.Ready || changed.Summary.EnrollmentIssues != 1 {
		t.Fatalf("manual course selection was not preserved: %+v", changed)
	}
	decisions.Blocks[0].CourseID = ptr(12)
	resolved := review(t, preview, facts, decisions)
	if !resolved.Summary.Ready || resolved.Blocks[0].Students[1].Enrollment.EnrollmentID != 26 {
		t.Fatalf("manual course reevaluation: %+v", resolved)
	}
	decisions.Blocks[0].CourseID = ptr(0)
	cleared := review(t, preview, facts, decisions)
	if cleared.Blocks[0].CourseID != 0 || cleared.Summary.Ready {
		t.Fatalf("explicit clear was overridden: %+v", cleared)
	}
	decisions.Blocks[0].Students[0].StudentID = ptr(0)
	clearedStudent := review(t, preview, facts, decisions)
	if clearedStudent.Blocks[0].Students[1].StudentID != 0 {
		t.Fatal("explicitly cleared student was automatically reassigned")
	}
}

func TestInvalidHistoricalAndMissingEnrollmentAssociations(t *testing.T) {
	facts := groupFacts()
	wrongTeacher := factCourse(14, "Other teacher", journalimport.Group)
	wrongTeacher.TeacherID = 2
	inactive := factCourse(15, "Historical", journalimport.Group)
	inactive.Active = false
	facts.Courses = append(facts.Courses, wrongTeacher, inactive)
	facts.Enrollments = append(facts.Enrollments, factEnrollment(29, 1, 15), factEnrollment(30, 2, 15))
	preview := syntheticPreview(syntheticBlock(1, "Anna Petrova", "Jānis Ozols"))
	for _, tc := range []struct {
		course          int
		status, warning string
	}{
		{14, "incompatible", "wrongTeacher"}, {13, "incompatible", "wrongLessonType"}, {15, "inactive", "inactiveCourse"},
		{12, "valid", ""}, {999, "unresolved", "courseNotFound"},
	} {
		result := review(t, preview, facts, Decisions{Blocks: []BlockDecision{{BlockKey: BlockKey{"Synthetic journal", 1}, CourseID: ptr(tc.course)}}})
		block := result.Blocks[0]
		if result.Summary.Ready || block.Students[0].Enrollment.Status != tc.status || (tc.warning != "" && !hasMatchWarning(block.Warnings, tc.warning)) {
			t.Fatalf("course %d: %+v", tc.course, result)
		}
		if tc.course == 12 && block.Students[1].Enrollment.Status != "missing" {
			t.Fatal("missing enrollment not reported")
		}
	}
	facts.Enrollments[0].Active = false
	result := review(t, preview, facts, Decisions{})
	if result.Blocks[0].CourseID != 0 || result.Summary.Ready {
		t.Fatal("inactive enrollment automatically selected")
	}
	result = review(t, preview, facts, Decisions{Blocks: []BlockDecision{{BlockKey: BlockKey{"Synthetic journal", 1}, CourseID: ptr(11)}}})
	if result.Blocks[0].Students[0].Enrollment.Status != "inactive" || result.Summary.Ready {
		t.Fatal("inactive enrollment did not block readiness")
	}
}

func TestDuplicateStudentAndOverlappingBlocks(t *testing.T) {
	facts := groupFacts()
	duplicate := syntheticPreview(syntheticBlock(1, "Anna Petrova", "Jānis Ozols"))
	choices := Decisions{Blocks: []BlockDecision{{BlockKey: BlockKey{"Synthetic journal", 1}, Students: []StudentDecision{{SourceRow: 3, StudentID: ptr(1)}}}}}
	result := review(t, duplicate, facts, choices)
	if result.Summary.Ready || !hasMatchWarning(result.Blocks[0].Students[0].Warnings, "duplicateStudent") || !hasMatchWarning(result.Blocks[0].Students[1].Warnings, "duplicateStudent") {
		t.Fatalf("duplicate not flagged: %+v", result)
	}
	b := syntheticBlock(5, "Anna Petrova")
	b.LessonColumns[0].Date, b.Students[0].AttendanceEntries[0].Date = "2026-09-11", "2026-09-11"
	preview := syntheticPreview(syntheticBlock(1, "Anna Petrova"), b)
	result = review(t, preview, facts, Decisions{})
	if result.Summary.Ready || !hasMatchWarning(result.Blocks[0].Students[0].Warnings, "overlappingBlocks") || !hasMatchWarning(result.Blocks[1].Students[0].Warnings, "overlappingBlocks") {
		t.Fatalf("monthly overlap not flagged: %+v", result)
	}
	excluded := review(t, preview, facts, Decisions{Blocks: []BlockDecision{{BlockKey: BlockKey{"Synthetic journal", 5}, Students: []StudentDecision{{SourceRow: 6, Excluded: true, ExclusionReason: "Repeated journal row"}}}}})
	if !excluded.Summary.Ready || !excluded.Blocks[1].Excluded || excluded.Summary.ExcludedStudents != 1 || excluded.Blocks[1].Students[0].ExclusionReason == "" {
		t.Fatalf("reasoned exclusion did not resolve overlap: %+v", excluded)
	}
}

func TestParsingWarningReadiness(t *testing.T) {
	facts := groupFacts()
	block := syntheticBlock(1, "Anna Petrova")
	block.Warnings = []journalimport.Warning{{Code: "missingFooter", SourceSheet: block.SourceSheet, SourceRow: 1}}
	block.Students[0].Warnings = []journalimport.Warning{{Code: "inconsistentTotal", SourceSheet: block.SourceSheet, SourceRow: 2, SourceColumn: 12, RawValue: "99"}}
	empty := syntheticBlock(6, "Robert Stone")
	empty.LessonColumns, empty.Students[0].AttendanceEntries = nil, nil
	empty.Students[0].TotalHours = 0
	empty.Warnings = []journalimport.Warning{{Code: "noLessonDates", SourceSheet: empty.SourceSheet, SourceRow: 6}}
	preview := syntheticPreview(block, empty)
	result := review(t, preview, facts, Decisions{})
	if result.Summary.Ready || result.Summary.ParsingWarningsRequiringReview != 3 {
		t.Fatalf("warnings not blocking readiness: %+v", result.Summary)
	}
	decisions := Decisions{AcknowledgedWarnings: []string{result.Blocks[0].ParsingWarnings[0].ID, result.Blocks[0].ParsingWarnings[1].ID}, Blocks: []BlockDecision{{BlockKey: BlockKey{"Synthetic journal", 6}, Students: []StudentDecision{{SourceRow: 7, Excluded: true, ExclusionReason: "No journal lessons; irrelevant row"}}}}}
	result = review(t, preview, facts, decisions)
	if !result.Summary.Ready || result.Summary.ParsingWarningsRequiringReview != 0 || !result.Blocks[0].ParsingWarnings[0].Acknowledged || !result.Blocks[1].ParsingWarnings[0].Resolved {
		t.Fatalf("advisories or exclusion not reviewed: %+v", result)
	}
	if preview.Blocks[0].Students[0].TotalHours != 1.5 || len(preview.Blocks[0].Warnings) != 1 {
		t.Fatal("original preview modified")
	}
	decisions.Blocks[0].Students[0].ExclusionReason = " "
	if review(t, preview, facts, decisions).Summary.Ready {
		t.Fatal("exclusion without reason treated as ready")
	}
	decisions.Blocks[0].Students[0].ExclusionReason = "Irrelevant row"
	preview.Blocks[1].Warnings = append(preview.Blocks[1].Warnings, journalimport.Warning{Code: "missingName", SourceSheet: empty.SourceSheet, SourceRow: 8, SourceColumn: 2, RawValue: "1"})
	if review(t, preview, facts, decisions).Summary.Ready {
		t.Fatal("block-level unidentified attendance was silently dismissed")
	}
}

func TestInvalidAttendanceAndDuplicateRawNames(t *testing.T) {
	facts := groupFacts()
	block := syntheticBlock(1, "Anna Petrova", "Jānis Ozols")
	block.Students[1].AttendanceEntries[0].Hours = nil
	block.Students[1].Warnings = []journalimport.Warning{{Code: "invalidAttendance", SourceSheet: block.SourceSheet, SourceRow: 3, SourceColumn: 2, RawValue: "0.3"}}
	preview := syntheticPreview(block)
	result := review(t, preview, facts, Decisions{})
	if result.Summary.Ready || !result.Blocks[0].ParsingWarnings[0].Blocking {
		t.Fatal("invalid attendance was ready")
	}
	decisions := Decisions{AcknowledgedWarnings: []string{result.Blocks[0].ParsingWarnings[0].ID}}
	if review(t, preview, facts, decisions).Summary.Ready {
		t.Fatal("blocking warning was acknowledged")
	}
	decisions.Blocks = []BlockDecision{{BlockKey: BlockKey{"Synthetic journal", 1}, Students: []StudentDecision{{SourceRow: 3, Excluded: true, ExclusionReason: "Unrelated entry"}}, CourseID: ptr(11)}}
	result = review(t, preview, facts, decisions)
	if !result.Summary.Ready || result.Blocks[0].LessonType != journalimport.Group || result.Blocks[0].CourseID != 11 {
		t.Fatalf("exclusion incorrectly changed original lesson type or readiness: %+v", result)
	}
	// A second person with an identical name cannot turn an individual block into a group silently.
	duplicate := syntheticBlock(1, "Anna Petrova", "Anna Petrova")
	duplicate.Students[1].Warnings = []journalimport.Warning{{Code: "duplicateName", SourceSheet: duplicate.SourceSheet, SourceRow: 3, SourceColumn: 1}}
	facts.Students = append(facts.Students, factStudent(5, "Anna Petrova"))
	facts.Enrollments = append(facts.Enrollments, factEnrollment(31, 5, 13))
	choices := Decisions{Blocks: []BlockDecision{{BlockKey: BlockKey{"Synthetic journal", 1}, Students: []StudentDecision{{SourceRow: 2, StudentID: ptr(1)}, {SourceRow: 3, StudentID: ptr(5)}}}}}
	result = review(t, syntheticPreview(duplicate), facts, choices)
	if result.Summary.Ready || !hasMatchWarning(result.Blocks[0].Warnings, "individualMultipleStudents") {
		t.Fatal("individual type conflict not flagged")
	}
	choices.Blocks[0].Students[1].Excluded = true
	choices.Blocks[0].Students[1].ExclusionReason = "Duplicate entry"
	if !review(t, syntheticPreview(duplicate), facts, choices).Summary.Ready {
		t.Fatal("reviewed duplicate exclusion not resolved")
	}
}

func TestReviewValidationAndSearch(t *testing.T) {
	preview := syntheticPreview(syntheticBlock(1, "Anna Petrova"))
	facts := groupFacts()
	for _, decisions := range []Decisions{
		{Blocks: []BlockDecision{{BlockKey: BlockKey{"Wrong sheet", 1}}}},
		{Blocks: []BlockDecision{{BlockKey: BlockKey{"Synthetic journal", 1}, Students: []StudentDecision{{SourceRow: 3}}}}},
		{Blocks: []BlockDecision{{BlockKey: BlockKey{"Synthetic journal", 1}, CourseID: ptr(-1)}}},
		{AcknowledgedWarnings: []string{"forged-warning"}},
	} {
		_, err := Match(context.Background(), preview, decisions, facts)
		if !errors.Is(err, ErrInvalidReview) {
			t.Fatalf("invalid review accepted: %v", err)
		}
	}
	search, err := SearchStudents(facts, 1, "ozols", 0)
	if err != nil || search.Total != 1 || search.Candidates[0].ID != 2 || len(search.Candidates[0].TeacherCourses) == 0 {
		t.Fatalf("manual search: %+v %v", search, err)
	}
	search, err = SearchStudents(facts, 1, "4", 0)
	if err != nil || search.Total != 1 || search.Candidates[0].ID != 4 {
		t.Fatalf("ID search: %+v %v", search, err)
	}
}
