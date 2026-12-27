package teacherhours

import (
	"encoding/json"
	"testing"

	"langschool/ent"
	"langschool/internal/journalapply"
	"langschool/internal/journalimport"
	"langschool/internal/journalmatch"
	"langschool/internal/journalvision"
)

func testCell(h float64) evidenceCell { return evidenceCell{quarters: quarters(&h)} }
func testBlock(id, sheet string, block, course int, typ journalimport.LessonType, dates []string, rows ...[]float64) evidenceBlock {
	result := evidenceBlock{location: Location{ImportID: id, SourceSheet: sheet, Block: block}, courseID: course, courseName: "Synthetic", lessonType: typ}
	for i, date := range dates {
		result.columns = append(result.columns, evidenceColumn{id: i + 1, date: date})
	}
	for i, values := range rows {
		row := evidenceRow{id: i + 1, studentID: i + 1, name: "Synthetic", cells: map[int]evidenceCell{}}
		for j, value := range values {
			row.cells[j+1] = testCell(value)
		}
		result.rows = append(result.rows, row)
	}
	return result
}
func TestTeachingHoursUseOriginalLessonColumns(t *testing.T) {
	source := sourceEvidence{blocks: []evidenceBlock{
		testBlock("one", "Group", 1, 1, journalimport.Group, []string{"2026-09-01", "2026-09-01", "2026-09-02"}, []float64{1.5, 0, .25}, []float64{1, .75, 0}, []float64{1.5, 0, 0}),
		testBlock("one", "One listed student", 5, 2, journalimport.Individual, []string{"2026-09-01", "2026-09-02"}, []float64{.5, 1.25}),
	}}
	e, err := calculate([]sourceEvidence{source}, Request{})
	if err != nil {
		t.Fatal(err)
	}
	if !e.Ready || e.group != 10 || e.individual != 7 || *e.TotalHours != 4.25 || len(e.CourseTotals) != 2 || len(e.Lessons) != 5 {
		t.Fatalf("calculation: %+v", e.Review)
	}
	if e.Lessons[1].Type != journalimport.Group || *e.Lessons[1].Hours != .75 || e.Lessons[0].ID == e.Lessons[1].ID {
		t.Fatal("group type or repeated date was lost")
	}
	amount, err := compensation(e.group+e.individual, 1250)
	if err != nil || amount != 5313 {
		t.Fatalf("rounded monthly amount %d %v", amount, err)
	}
	if amount, err = compensation(1, 1250); err != nil || amount != 313 {
		t.Fatalf("quarter rounding %d %v", amount, err)
	}
}
func TestTeachingHoursReviewExcludedAndUnknownValues(t *testing.T) {
	block := testBlock("one", "Group", 1, 1, journalimport.Group, []string{"2026-09-01", "2026-09-02"}, []float64{1, 0}, []float64{1.5, 0})
	loc := block.location
	loc.Row = 2
	issue := issueAt(loc, "billingExclusion", true)
	issue.OriginalReason = "Locked invoice"
	block.rows[1].issue = &issue
	block.rows[1].cells[2] = evidenceCell{raw: "unreadable"}
	source := sourceEvidence{blocks: []evidenceBlock{block}}
	e, err := calculate([]sourceEvidence{source}, Request{})
	if err != nil || e.Ready || *e.TotalHours != 1 {
		t.Fatalf("unresolved: %+v %v", e.Review, err)
	}
	req := Request{Decisions: []EvidenceDecision{{ID: issue.ID, Action: "include", Reason: "Valid actual hours despite locked invoice"}}}
	e, err = calculate([]sourceEvidence{source}, req)
	if err != nil || e.Ready || *e.TotalHours != 1.5 || len(e.Issues) != 2 {
		t.Fatalf("invalid entry must remain unresolved: %+v %v", e.Review, err)
	}
	req.Decisions = append(req.Decisions, EvidenceDecision{ID: e.Issues[1].ID, Action: "exclude", Reason: "Invalid mark, other row confirms no attendance"})
	e, err = calculate([]sourceEvidence{source}, req)
	if err != nil || !e.Ready || *e.TotalHours != 1.5 {
		t.Fatalf("reviewed: %+v %v", e.Review, err)
	}
	zero := testBlock("zero", "Zero", 1, 2, journalimport.Individual, []string{"2026-09-01"}, []float64{0})
	e, err = calculate([]sourceEvidence{{blocks: []evidenceBlock{zero}}}, Request{})
	if err != nil || !e.Ready || e.TotalHours == nil || *e.TotalHours != 0 {
		t.Fatal("valid zero hours lost")
	}
	zero.rows[0].cells = nil
	e, err = calculate([]sourceEvidence{{blocks: []evidenceBlock{zero}}}, Request{})
	if err != nil || e.Ready || e.TotalHours != nil {
		t.Fatal("unknown hours treated as zero")
	}
}
func TestTeachingHoursOverlapAndSeparateSources(t *testing.T) {
	one := testBlock("one", "photo:shared", 1, 1, journalimport.Individual, []string{"2026-09-01"}, []float64{1.5})
	two := testBlock("two", "photo:shared", 1, 1, journalimport.Individual, []string{"2026-09-01"}, []float64{1.5})
	three := testBlock("two", "Different", 3, 2, journalimport.Individual, []string{"2026-09-01"}, []float64{.75})
	three.rows[0].name = "Other"
	three.rows[0].studentID = 2
	sources := []sourceEvidence{{blocks: []evidenceBlock{one}}, {blocks: []evidenceBlock{two, three}}}
	e, err := calculate(sources, Request{})
	if err != nil || e.Ready || len(e.Overlaps) != 1 || !e.Overlaps[0].Exact {
		t.Fatalf("duplicate lesson: %+v %v", e.Review, err)
	}
	e, err = calculate(sources, Request{AcknowledgedOverlaps: []string{e.Overlaps[0].ID}})
	if err != nil || e.Ready {
		t.Fatal("exact lesson accepted after acknowledgement")
	}
	e, err = calculate(sources, Request{LessonExclusions: []LessonExclusion{{ID: e.Overlaps[0].SecondLessonID, Reason: "Duplicate photo"}}})
	if err != nil || !e.Ready || *e.TotalHours != 2.25 || len(e.Overlaps) != 0 {
		t.Fatalf("exclusion: %+v %v", e.Review, err)
	}
	two.location.SourceSheet = "revised"
	sources[1].blocks = []evidenceBlock{two, three}
	e, err = calculate(sources, Request{})
	if err != nil || e.Ready || len(e.Overlaps) != 1 || e.Overlaps[0].Exact {
		t.Fatal("potential overlap not detected")
	}
	e, err = calculate(sources, Request{AcknowledgedOverlaps: []string{e.Overlaps[0].ID}})
	if err != nil || !e.Ready || *e.TotalHours != 3.75 {
		t.Fatal("separate lessons not combined")
	}
}
func TestStoredPhotoBillingExclusionRetainsOriginalGroup(t *testing.T) {
	val := .5
	preview := journalimport.Preview{Metadata: journalimport.Metadata{TeacherID: 1, Year: 2026, Month: 9, SourceType: "photo"}, Blocks: []journalimport.Block{{SourceSheet: "photo:hash", SourceStartRow: 1, LessonType: journalimport.Group, ListedStudentCount: 2, LessonColumns: []journalimport.LessonColumn{{SourceColumn: 1, Date: "2026-09-01"}}, Students: []journalimport.Student{{RawName: "Recorded", SourceRow: 1, AttendanceEntries: []journalimport.AttendanceEntry{{Date: "2026-09-01", SourceColumn: 1, Hours: &val}}}}}}}
	key := journalmatch.BlockKey{SourceSheet: "photo:hash", SourceStartRow: 1}
	page := journalvision.Page{Status: "recognized", PageEdit: journalvision.PageEdit{Hash: "hash", Confirmed: true, Blocks: []journalvision.Block{{ID: 1, Columns: []journalvision.Column{{ID: 1, RawDate: "1", Status: "readable"}}, Rows: []journalvision.Row{{ID: 1, RawName: "Recorded", Status: "readable", Cells: []journalvision.Cell{{ColumnID: 1, RawValue: "0.5", Status: "readable"}}}, {ID: 2, RawName: "Excluded", Status: "readable", Excluded: true, Reason: "No billing enrollment", Cells: []journalvision.Cell{{ColumnID: 1, RawValue: "1,5", Status: "readable"}}}}}}}}
	raw, _ := json.Marshal(map[string]any{"pages": []journalvision.Page{page}})
	plan := journalapply.Plan{Parsed: preview, Request: journalapply.PrepareRequest{SourceFingerprint: "hash", ExpectedMatches: []journalapply.ExpectedBlock{{BlockKey: key, CourseID: 1, Students: []journalapply.ExpectedStudent{{SourceRow: 1, StudentID: 1}}}}}, Review: journalapply.Review{Pairs: []journalapply.PairReview{{PairKey: journalapply.PairKey{StudentID: 1, CourseID: 1}, CourseName: "Course", Sources: []journalapply.SourceRow{{BlockKey: key, SourceRow: 1}}}}}, PhotoSource: &journalimport.PhotoSource{Evidence: raw}}
	data, _ := json.Marshal(plan)
	source := loadEvidence(&ent.JournalImport{ImportID: "one", TeacherID: 1, Year: 2026, Month: 9, SourceType: "photo", SourceSha256: "hash", Status: "applied", PlanJSON: string(data)})
	e, err := calculate([]sourceEvidence{source}, Request{})
	if err != nil || e.Ready || len(e.Issues) != 1 || !e.Issues[0].CanInclude || *e.GroupHours != .5 {
		t.Fatalf("photo evidence %+v %v", e.Review, err)
	}
	e, err = calculate([]sourceEvidence{source}, Request{Decisions: []EvidenceDecision{{ID: e.Issues[0].ID, Action: "include", Reason: "Confirmed actual teaching despite billing exclusion"}}})
	if err != nil || !e.Ready || *e.GroupHours != 1.5 || *e.IndividualHours != 0 {
		t.Fatalf("photo evidence not restored %+v %v", e.Review, err)
	}
}
