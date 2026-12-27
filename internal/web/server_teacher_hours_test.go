package web

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"testing"

	"github.com/xuri/excelize/v2"
	"langschool/ent"
	"langschool/internal/app/teacherhours"
	"langschool/internal/backend"
	"langschool/internal/journalapply"
	"langschool/internal/journalmatch"
	"langschool/internal/journalvision"
)

func teacherHoursPath(id int, action string) string {
	return fmt.Sprintf("/api/teacher-hours/%d/%s?year=%d&month=%d", id, action, journalYear, journalMonth)
}

const teacherHoursMonthPath = "/api/teacher-hours?year=2026&month=9"

func reviewHours(t *testing.T, f journalApplyFixture, req teacherhours.Request) teacherhours.Review {
	t.Helper()
	return postJSON[teacherhours.Review](t, f.Client, f.Server.URL, teacherHoursPath(f.teacher, "review"), req)
}
func confirmedHours(t *testing.T, f journalApplyFixture, review teacherhours.Review, status int) teacherhours.MonthlyTeacher {
	t.Helper()
	res, body := rawRequest(t, f.Client, http.MethodPost, f.Server.URL+teacherHoursPath(f.teacher, "confirm"), bytes.NewReader(mustJSON(t, teacherhours.ConfirmRequest{Review: review.Request, SnapshotToken: review.SnapshotToken, Confirmed: true})))
	if res.StatusCode != status {
		t.Fatalf("confirm %d want %d: %s", res.StatusCode, status, body)
	}
	var result teacherhours.MonthlyTeacher
	if status == 200 {
		if err := json.Unmarshal(body, &result); err != nil {
			t.Fatal(err)
		}
	}
	return result
}
func unchangedBilling(t *testing.T, db *ent.Client) []byte {
	t.Helper()
	ctx := context.Background()
	return mustJSON(t, []any{journalDatabaseSnapshot(t, db), db.Payment.Query().AllX(ctx), db.PaymentReceipt.Query().AllX(ctx), db.JournalImport.Query().AllX(ctx)})
}
func TestTeacherHoursConfirmRateReopenAndRevisedSources(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), false)
	ctx := context.Background()
	db := f.Runtime.DB.Ent
	list := getJSON[teacherhours.MonthlyList](t, f.Client, f.Server.URL, teacherHoursMonthPath)
	if len(list.Teachers) != 1 || list.Teachers[0].Status != "no_journal" || list.Teachers[0].CompensationCents != nil || list.Teachers[0].RateCents != 1250 {
		t.Fatalf("missing journal: %+v", list)
	}
	request := f.request(t, journalmatch.Decisions{})
	prepared := f.ready(t, &request)
	if before := reviewHours(t, f, teacherhours.Request{}); len(before.Sources) != 0 || before.Ready {
		t.Fatalf("prepared source included: %+v", before)
	}
	f.apply(t, prepared.ImportID, true, 200)
	if _, err := db.Payment.Create().SetStudentID(f.first).SetAmountCents(1000).SetMethod("cash").Save(ctx); err != nil {
		t.Fatal(err)
	}
	before := unchangedBilling(t, db)
	review := reviewHours(t, f, teacherhours.Request{})
	if !review.Ready || review.TotalHours == nil || *review.TotalHours != 2 || *review.GroupHours != 2 || *review.IndividualHours != 0 || *review.CompensationCents != 2500 || len(review.Request.SourceIDs) != 1 {
		t.Fatalf("Excel review: %+v", review)
	}
	confirmed := confirmedHours(t, f, review, 200)
	if confirmed.Status != "confirmed" || *confirmed.CompensationCents != 2500 || confirmed.RateCents != 1250 {
		t.Fatalf("confirmed %+v", confirmed)
	}
	if again := confirmedHours(t, f, review, 200); again.Version != confirmed.Version {
		t.Fatal("confirmation replay changed version")
	}
	if !bytes.Equal(before, unchangedBilling(t, db)) {
		t.Fatal("teacher confirmation modified student billing or journals")
	}
	putJSON[map[string]int64](t, f.Client, f.Server.URL, teacherHoursPath(f.teacher, "rate"), map[string]int64{"hourlyRateCents": 1501, "expectedRateCents": 1250})
	list = getJSON[teacherhours.MonthlyList](t, f.Client, f.Server.URL, teacherHoursMonthPath)
	if list.ConfirmedCents != 2500 || list.Teachers[0].RateCents != 1250 || list.Teachers[0].CurrentRateCents != 1501 {
		t.Fatalf("confirmed rate changed: %+v", list)
	}
	book, err := excelize.OpenReader(bytes.NewReader(f.workbook))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = book.Close() }()
	if err = book.SetCellValue("Sheet1", "B2", 2.25); err != nil {
		t.Fatal(err)
	}
	data, err := book.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	f.workbook = data.Bytes()
	request = f.request(t, journalmatch.Decisions{})
	revised := f.ready(t, &request)
	f.apply(t, revised.ImportID, true, 200)
	list = getJSON[teacherhours.MonthlyList](t, f.Client, f.Server.URL, teacherHoursMonthPath)
	if !list.Teachers[0].NewSources || list.ConfirmedCents != 2500 {
		t.Fatalf("revision changed confirmation: %+v", list)
	}
	before = unchangedBilling(t, db)
	reopened := postJSON[teacherhours.MonthlyTeacher](t, f.Client, f.Server.URL, teacherHoursPath(f.teacher, "reopen"), teacherhours.ReopenRequest{Version: confirmed.Version, Confirmed: true})
	if reopened.Status != "reopened" || reopened.RateCents != 1250 {
		t.Fatalf("reopen: %+v", reopened)
	}
	review = reviewHours(t, f, teacherhours.Request{})
	if !review.Ready || *review.CompensationCents != 2500 || review.RateCents != 1250 {
		t.Fatalf("reopened old rate: %+v", review)
	}
	multiple := reviewHours(t, f, teacherhours.Request{SourceIDs: []string{prepared.ImportID, revised.ImportID}})
	if multiple.Ready || len(multiple.Overlaps) != 2 {
		t.Fatalf("overlap accepted: %+v", multiple)
	}
	selection := teacherhours.Request{SourceIDs: []string{revised.ImportID}, UseCurrentRate: true}
	review = reviewHours(t, f, selection)
	if !review.Ready || *review.TotalHours != 2.75 || *review.CompensationCents != 4128 {
		t.Fatalf("revised calculation: %+v", review)
	}
	putJSON[map[string]int64](t, f.Client, f.Server.URL, teacherHoursPath(f.teacher, "rate"), map[string]int64{"hourlyRateCents": 1600, "expectedRateCents": 1501})
	confirmedHours(t, f, review, 409)
	review = reviewHours(t, f, selection)
	confirmed = confirmedHours(t, f, review, 200)
	if *confirmed.CompensationCents != 4400 || confirmed.NewSources || !bytes.Equal(before, unchangedBilling(t, db)) {
		t.Fatalf("revised confirmation or billing changed: %+v", confirmed)
	}
	postJSON[teacherhours.MonthlyTeacher](t, f.Client, f.Server.URL, teacherHoursPath(f.teacher, "reopen"), teacherhours.ReopenRequest{Version: confirmed.Version, Confirmed: true})
	putJSON[map[string]int64](t, f.Client, f.Server.URL, teacherHoursPath(f.teacher, "rate"), map[string]int64{"hourlyRateCents": 1700, "expectedRateCents": 1600})
	if review = reviewHours(t, f, teacherhours.Request{}); review.RateCents != 1600 {
		t.Fatal("reopened defaulted to current rate after previous current-rate selection")
	}
	if db.TeacherMonthHours.Query().CountX(ctx) != 1 {
		t.Fatal("duplicate month record")
	}
}

func TestTeacherHoursPhotoEvidenceAndAuthorization(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), false)
	provider := &journalPhotoProvider{}
	f.Server.Close()
	f.Server = httptest.NewServer(NewHandler(backend.NewWithJournalVision(f.Runtime, nil, provider), HandlerOptions{}))
	f.login(t)
	first, second := journalTestImage(t, "first.png", 1), journalTestImage(t, "second.png", 2)
	session := postJournalPhotos(t, f.Client, f.Server.URL, "/api/attendance/import/recognize", photoFields(f.teacher), []photoFile{first, second}, 200)
	req := photoReviewRequest(session)
	req.Pages[0].Blocks[0].Rows[0].Cells[1] = journalvision.Cell{ColumnID: 2, RawValue: "0.5", Status: journalvision.Readable}
	req.Pages[1].Excluded = true
	req.Pages[1].Reason = "Failed duplicate photo"
	session = photoReviewAPI(t, f, session, req)
	req = photoReviewRequest(session)
	req.Pages[0].Confirmed = true
	session = photoReviewAPI(t, f, session, req)
	if !session.Ready {
		t.Fatalf("photo not ready: %+v", session)
	}
	request := photoMatchingRequest(t, f, session)
	initial := preparePhotoAPI(t, f, session, request)
	confirmJournal(&request, initial)
	ready := preparePhotoAPI(t, f, session, request)
	f.apply(t, ready.ImportID, true, 200)
	review := reviewHours(t, f, teacherhours.Request{})
	if review.Ready || len(review.Issues) == 0 {
		t.Fatalf("excluded photo not reviewed: %+v", review)
	}
	for _, issue := range review.Issues {
		review.Request.Decisions = append(review.Request.Decisions, teacherhours.EvidenceDecision{ID: issue.ID, Action: "exclude", Reason: "Duplicate photo not contributing teaching"})
	}
	review = reviewHours(t, f, review.Request)
	if !review.Ready || *review.TotalHours != 2 || *review.CompensationCents != 2500 {
		t.Fatalf("photo calculation: %+v", review)
	}
	confirmedHours(t, f, review, 200)
	if provider.calls.Load() != 2 {
		t.Fatal("compensation used AI")
	}
	postJSON[backend.UserDTO](t, f.Client, f.Server.URL, "/api/users", map[string]any{"username": "hours-staff", "password": "staff-pass-123", "role": "staff"})
	jar, _ := cookiejar.New(nil)
	staff := &http.Client{Jar: jar}
	postJSON[backend.SessionDTO](t, staff, f.Server.URL, "/api/auth/login", map[string]any{"username": "hours-staff", "password": "staff-pass-123"})
	for _, entry := range []struct{ method, path string }{{"GET", teacherHoursMonthPath}, {"POST", teacherHoursPath(f.teacher, "review")}, {"POST", teacherHoursPath(f.teacher, "confirm")}, {"POST", teacherHoursPath(f.teacher, "reopen")}, {"PUT", teacherHoursPath(f.teacher, "rate")}} {
		for _, test := range []struct {
			client *http.Client
			status int
		}{{staff, 403}, {http.DefaultClient, 401}} {
			res, body := rawRequest(t, test.client, entry.method, f.Server.URL+entry.path, bytes.NewBufferString("{}"))
			if res.StatusCode != test.status {
				t.Fatalf("%s %d: %s", entry.path, res.StatusCode, body)
			}
		}
	}
}

func TestTeacherHoursDuplicateFingerprint(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), false)
	ctx := context.Background()
	db := f.Runtime.DB.Ent
	req := f.request(t, journalmatch.Decisions{})
	ready := f.ready(t, &req)
	f.apply(t, ready.ImportID, true, 200)
	original := db.JournalImport.Query().OnlyX(ctx)
	var plan journalapply.Plan
	if err := json.Unmarshal([]byte(original.PlanJSON), &plan); err != nil {
		t.Fatal(err)
	}
	// Simulate a previously applied alternative outcome of the exact same file.
	copy := db.JournalImport.Create().SetImportID("synthetic-duplicate").SetTeacherID(f.teacher).SetYear(journalYear).SetMonth(journalMonth).SetSourceFilename("duplicate.xlsx").SetSourceSha256(original.SourceSha256).SetOutcomeHash("other-outcome").SetSnapshotHash("other-snapshot").SetStatus("applied").SetPlanJSON(original.PlanJSON).SetResultJSON(original.ResultJSON).SetPreparedBy(original.PreparedBy).SetAppliedAt(*original.AppliedAt).SaveX(ctx)
	if review := reviewHours(t, f, teacherhours.Request{}); review.Ready || len(review.Request.SourceIDs) != 0 {
		t.Fatalf("multiple sources auto-selected: %+v", review)
	}
	res, body := rawRequest(t, f.Client, "POST", f.Server.URL+teacherHoursPath(f.teacher, "review"), bytes.NewReader(mustJSON(t, teacherhours.Request{SourceIDs: []string{original.ImportID, copy.ImportID}})))
	if res.StatusCode != 400 || !bytes.Contains(body, []byte("duplicateSource")) {
		t.Fatalf("duplicate sources accepted %d: %s", res.StatusCode, body)
	}
}

func TestTeacherHoursOneStudentGroupTemplateAndBillingExclusion(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), false)
	ctx := context.Background()
	db := f.Runtime.DB.Ent
	student := postJSON[backend.StudentDTO](t, f.Client, f.Server.URL, "/api/students", map[string]any{"fullName": "Synthetic Individual"})
	course := postJSON[backend.CourseDTO](t, f.Client, f.Server.URL, "/api/courses", map[string]any{"name": "Synthetic Individual Course", "teacherId": f.teacher, "type": "individual", "lessonPrice": 20})
	postJSON[backend.EnrollmentDTO](t, f.Client, f.Server.URL, "/api/enrollments", map[string]any{"studentId": student.ID, "courseId": course.ID, "billingMode": "per_lesson", "chargeMaterials": false})
	book, err := excelize.OpenReader(bytes.NewReader(f.workbook))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = book.Close() }()
	for address, value := range map[string]any{"A6": "Grupa", "B6": 3, "C6": 3, "L6": "Kopā", "A7": "Synthetic Individual", "B7": .25, "C7": .75, "K8": "Skolotāja stundas:"} {
		if err = book.SetCellValue("Sheet1", address, value); err != nil {
			t.Fatal(err)
		}
	}
	data, err := book.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	f.workbook = data.Bytes()
	// The previous billing quantity differs from the journal hours and is
	// protected because its invoice is already issued.
	f.setHours(t, f.first, f.course, 4)
	draft := f.draft(t, f.first)
	if _, err = draft.Update().SetStatus("issued").Save(ctx); err != nil {
		t.Fatal(err)
	}
	req := f.request(t, journalmatch.Decisions{})
	initial := f.prepare(t, req, 200)
	confirmJournal(&req, initial)
	for i := range req.Pairs {
		if req.Pairs[i].StudentID == f.first {
			req.Pairs[i].Excluded = true
			req.Pairs[i].ExclusionReason = "Issued invoice"
		}
	}
	ready := f.prepare(t, req, 200)
	if !ready.Ready {
		t.Fatalf("attendance review not ready: %+v", ready)
	}
	f.apply(t, ready.ImportID, true, 200)
	review := reviewHours(t, f, teacherhours.Request{})
	if review.Ready || len(review.Issues) != 1 || review.Issues[0].Code != "billingExclusion" || !review.Issues[0].CanInclude || *review.GroupHours != 1.25 || *review.IndividualHours != 1 {
		t.Fatalf("billing exclusion and individual classification: %+v", review)
	}
	confirmedHours(t, f, review, 400)
	review.Request.Decisions = []teacherhours.EvidenceDecision{{ID: review.Issues[0].ID, Action: "include", Reason: "Actual confirmed teaching despite issued invoice"}}
	review = reviewHours(t, f, review.Request)
	if !review.Ready || *review.GroupHours != 2 || *review.IndividualHours != 1 || *review.CompensationCents != 3750 || len(review.CourseTotals) != 2 {
		t.Fatalf("actual teaching hours: %+v", review)
	}
	confirmedHours(t, f, review, 200)
	if f.hours(t, f.first, f.course) != 4 || db.Invoice.GetX(ctx, draft.ID).Status != "issued" {
		t.Fatal("teacher calculation changed locked billing")
	}
}

func TestTeacherHoursIgnoreSubscriptionBillingQuantity(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), true)
	ctx := context.Background()
	f.Runtime.DB.Ent.Enrollment.UpdateOneID(f.firstEnrollment).SetSubscriptionLessonPriceCents(1250).SaveX(ctx)
	req := f.request(t, journalmatch.Decisions{})
	initial := f.prepare(t, req, 200)
	confirmJournal(&req, initial)
	quantity := 8.5
	for i := range req.Pairs {
		if req.Pairs[i].StudentID == f.first {
			req.Pairs[i].SubscriptionQuantity = &quantity
			req.Pairs[i].SubscriptionConfirmed = true
		}
	}
	ready := f.prepare(t, req, 200)
	if !ready.Ready {
		t.Fatalf("subscription review: %+v", ready)
	}
	f.apply(t, ready.ImportID, true, 200)
	review := reviewHours(t, f, teacherhours.Request{})
	if !review.Ready || *review.TotalHours != 2 || *review.CompensationCents != 2500 || f.hours(t, f.first, f.course) != 8.5 {
		t.Fatalf("subscription quantity affected teacher hours: %+v", review)
	}
}
