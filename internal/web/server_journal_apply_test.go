package web

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"strconv"
	"sync"
	"testing"

	"github.com/xuri/excelize/v2"
	"langschool/ent"
	"langschool/ent/attendancemonth"
	"langschool/ent/enrollment"
	"langschool/ent/invoice"
	"langschool/internal/backend"
	"langschool/internal/journalapply"
	"langschool/internal/journalmatch"
)

const journalPreparePath = "/api/attendance/import/prepare"
const journalYear = 2026
const journalMonth = 9

type journalApplyFixture struct {
	*testServerEnv
	teacher, first, second, course, firstEnrollment, secondEnrollment int
	workbook                                                          []byte
}

func newJournalApplyFixture(t *testing.T, workbook []byte, subscription bool) journalApplyFixture {
	t.Helper()
	env := newTestServer(t)
	t.Cleanup(env.Close)
	teacher := postJSON[backend.TeacherDTO](t, env.Client, env.Server.URL, "/api/teachers", map[string]any{"fullName": "Synthetic Teacher"})
	first := postJSON[backend.StudentDTO](t, env.Client, env.Server.URL, "/api/students", map[string]any{"fullName": "Synthetic Student"})
	second := postJSON[backend.StudentDTO](t, env.Client, env.Server.URL, "/api/students", map[string]any{"fullName": "Synthetic Classmate"})
	course := postJSON[backend.CourseDTO](t, env.Client, env.Server.URL, "/api/courses", map[string]any{"name": "Synthetic Course", "teacherId": teacher.ID, "type": "group", "lessonPrice": 20, "subscriptionPrice": 80})
	mode := "per_lesson"
	if subscription {
		mode = "subscription"
	}
	a := postJSON[backend.EnrollmentDTO](t, env.Client, env.Server.URL, "/api/enrollments", map[string]any{"studentId": first.ID, "courseId": course.ID, "billingMode": mode, "chargeMaterials": false})
	b := postJSON[backend.EnrollmentDTO](t, env.Client, env.Server.URL, "/api/enrollments", map[string]any{"studentId": second.ID, "courseId": course.ID, "billingMode": "per_lesson", "chargeMaterials": false})
	return journalApplyFixture{env, teacher.ID, first.ID, second.ID, course.ID, a.ID, b.ID, workbook}
}

func (f journalApplyFixture) request(t *testing.T, decisions journalmatch.Decisions) journalapply.PrepareRequest {
	t.Helper()
	response, data := postJournal(t, f.Client, f.Server.URL, "journal.xlsx", f.workbook, f.teacher, journalYear, journalMonth)
	if response.StatusCode != 200 {
		t.Fatalf("preview %d: %s", response.StatusCode, data)
	}
	var preview journalmatch.Preview
	if err := json.Unmarshal(data, &preview); err != nil {
		t.Fatal(err)
	}
	matching := preview.Matching
	if len(decisions.Blocks) > 0 || len(decisions.AcknowledgedWarnings) > 0 {
		matching, _ = journalReviewJSON[journalmatch.Result](t, f.Client, f.Server.URL+journalRematchPath, journalmatch.Request{Preview: *preview.Preview, Decisions: decisions})
	}
	req := journalapply.PrepareRequest{SourceFingerprint: preview.SourceFingerprint, Decisions: decisions}
	for _, block := range matching.Blocks {
		expected := journalapply.ExpectedBlock{BlockKey: block.BlockKey, CourseID: block.CourseID}
		for _, row := range block.Students {
			expected.Students = append(expected.Students, journalapply.ExpectedStudent{SourceRow: row.SourceRow, StudentID: row.StudentID, Excluded: row.Excluded})
		}
		req.ExpectedMatches = append(req.ExpectedMatches, expected)
	}
	return req
}

func (f journalApplyFixture) prepare(t *testing.T, req journalapply.PrepareRequest, status int) journalapply.Review {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	for key, value := range map[string]string{"teacherId": strconv.Itoa(f.teacher), "year": strconv.Itoa(journalYear), "month": strconv.Itoa(journalMonth), "review": string(mustJSON(t, req))} {
		if err := writer.WriteField(key, value); err != nil {
			t.Fatal(err)
		}
	}
	part, err := writer.CreateFormFile("file", "journal.xlsx")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = part.Write(f.workbook); err != nil {
		t.Fatal(err)
	}
	if err = writer.Close(); err != nil {
		t.Fatal(err)
	}
	response, err := f.Client.Post(f.Server.URL+journalPreparePath, writer.FormDataContentType(), &body)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	data, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != status {
		t.Fatalf("prepare %d want %d: %s", response.StatusCode, status, data)
	}
	var review journalapply.Review
	if status == 200 {
		if err = json.Unmarshal(data, &review); err != nil {
			t.Fatal(err)
		}
	}
	return review
}

func (f journalApplyFixture) apply(t *testing.T, id string, confirmed bool, status int) journalapply.Result {
	t.Helper()
	response, data := rawRequest(t, f.Client, http.MethodPost, f.Server.URL+"/api/attendance/import/"+id+"/apply", bytes.NewReader(mustJSON(t, map[string]bool{"confirmed": confirmed})))
	if response.StatusCode != status {
		t.Fatalf("apply %d want %d: %s", response.StatusCode, status, data)
	}
	var result journalapply.Result
	if status == 200 {
		if err := json.Unmarshal(data, &result); err != nil {
			t.Fatal(err)
		}
	}
	return result
}

func confirmJournal(req *journalapply.PrepareRequest, review journalapply.Review) {
	req.ReviewedSnapshot = review.SnapshotToken
	req.Pairs = nil
	for _, pair := range review.Pairs {
		choice := pair.Decision
		choice.Complete = true
		choice.ZeroConfirmed = true
		choice.OverlapConfirmed = true
		req.Pairs = append(req.Pairs, choice)
	}
}

func (f journalApplyFixture) ready(t *testing.T, req *journalapply.PrepareRequest) journalapply.Review {
	t.Helper()
	initial := f.prepare(t, *req, 200)
	if initial.Ready || initial.ImportID != "" {
		t.Fatal("unconfirmed review was ready")
	}
	confirmJournal(req, initial)
	review := f.prepare(t, *req, 200)
	if !review.Ready || review.ImportID == "" {
		t.Fatalf("confirmed review not ready: %+v", review)
	}
	return review
}

func (f journalApplyFixture) setHours(t *testing.T, studentID, courseID int, hours float64) {
	t.Helper()
	putJSON[map[string]bool](t, f.Client, f.Server.URL, "/api/attendance", map[string]any{"studentId": studentID, "courseId": courseID, "year": journalYear, "month": journalMonth, "hours": hours})
}
func (f journalApplyFixture) hours(t *testing.T, student, course int) float64 {
	t.Helper()
	row, err := f.Runtime.DB.Ent.AttendanceMonth.Query().Where(attendancemonth.StudentIDEQ(student), attendancemonth.CourseIDEQ(course), attendancemonth.YearEQ(journalYear), attendancemonth.MonthEQ(journalMonth)).Only(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return row.Hours
}
func (f journalApplyFixture) draft(t *testing.T, student int) *ent.Invoice {
	t.Helper()
	row, err := f.Runtime.DB.Ent.Invoice.Query().Where(invoice.StudentIDEQ(student), invoice.PeriodYearEQ(journalYear), invoice.PeriodMonthEQ(journalMonth)).Only(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return row
}

func TestJournalApplyMonthlyReplacementAndReplay(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), false)
	ctx := context.Background()
	db := f.Runtime.DB.Ent
	f.setHours(t, f.first, f.course, 3.25)
	other, err := db.Course.Create().SetName("Unrelated course").SetType("individual").SetLessonPriceCents(1000).Save(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Enrollment.Create().SetStudentID(f.first).SetCourseID(other.ID).SetBillingMode("per_lesson").SetChargeMaterials(false).Save(ctx); err != nil {
		t.Fatal(err)
	}
	f.setHours(t, f.first, other.ID, 2)
	before := journalDatabaseSnapshot(t, db)
	req := f.request(t, journalmatch.Decisions{})
	review := f.ready(t, &req)
	if !bytes.Equal(before, journalDatabaseSnapshot(t, db)) {
		t.Fatal("prepare changed attendance or financial records")
	}
	if review.Summary.Created != 1 || review.Summary.Updated != 1 || review.Summary.DraftCreated != 1 || review.Summary.DraftUpdated != 1 || review.ProvisionalTeacherHours != 2 {
		t.Fatalf("review totals: %+v", review)
	}
	f.apply(t, review.ImportID, false, 400)
	result := f.apply(t, review.ImportID, true, 200)
	if result.Summary != review.Summary || f.hours(t, f.first, f.course) != 1.5 || f.hours(t, f.second, f.course) != 1.25 || f.hours(t, f.first, other.ID) != 2 {
		t.Fatalf("replacement failed: %+v", result)
	}
	if f.draft(t, f.first).TotalAmountCents != 5000 || f.draft(t, f.second).TotalAmountCents != 2500 {
		t.Fatal("draft calculation mismatch")
	}
	after := journalDatabaseSnapshot(t, db)
	if replay := f.apply(t, review.ImportID, true, 200); !replay.AlreadyApplied || replay.ImportID != result.ImportID {
		t.Fatal("apply did not replay")
	}
	repeated := f.prepare(t, req, 200)
	if repeated.AlreadyApplied == nil || !repeated.AlreadyApplied.AlreadyApplied {
		t.Fatalf("source replay undetected: %+v", repeated)
	}
	if !bytes.Equal(after, journalDatabaseSnapshot(t, db)) {
		t.Fatal("replay changed records")
	}
	if count := db.JournalImport.Query().CountX(ctx); count != 1 {
		t.Fatalf("imports: %d", count)
	}
}

func TestJournalApplySubscriptionZeroAndOverlap(t *testing.T) {
	file := excelize.NewFile()
	defer file.Close()
	for address, value := range map[string]any{
		"A1": "Grupa", "B1": 1, "C1": 1, "L1": "Kopā", "A2": "Synthetic Student", "B2": .75, "C2": .25, "A3": "Synthetic Classmate", "K4": "Skolotāja stundas:",
		"A6": "Grupa", "B6": 1, "L6": "Kopā", "A7": "Synthetic Student", "B7": 1.5, "A8": "Synthetic Classmate", "K9": "Skolotāja stundas:",
	} {
		if err := file.SetCellValue("Sheet1", address, value); err != nil {
			t.Fatal(err)
		}
	}
	workbook, err := file.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	f := newJournalApplyFixture(t, workbook.Bytes(), true)
	db := f.Runtime.DB.Ent
	ctx := context.Background()
	if _, err = db.Enrollment.UpdateOneID(f.firstEnrollment).SetSubscriptionLessonPriceCents(1250).Save(ctx); err != nil {
		t.Fatal(err)
	}
	f.setHours(t, f.second, f.course, 4)
	req := f.request(t, journalmatch.Decisions{})
	initial := f.prepare(t, req, 200)
	if len(initial.Pairs) != 2 || initial.Pairs[0].ImportedHours != 2.5 || initial.Pairs[0].FinalQuantity != nil {
		t.Fatalf("subscription aggregation: %+v", initial)
	}
	confirmJournal(&req, initial)
	req.Pairs[0].OverlapConfirmed = false
	req.Pairs[1].ZeroConfirmed = false
	overflow := 1e16
	req.Pairs[0].SubscriptionQuantity = &overflow
	f.prepare(t, req, 400)
	qty := 3.5
	req.Pairs[0].SubscriptionQuantity = &qty
	pending := f.prepare(t, req, 200)
	if pending.Ready || pending.Summary.Pending != 2 {
		t.Fatalf("missing confirmations: %+v", pending)
	}
	req.Pairs[0].OverlapConfirmed = true
	req.Pairs[0].SubscriptionConfirmed = true
	req.Pairs[1].ZeroConfirmed = true
	ready := f.prepare(t, req, 200)
	if !ready.Ready || ready.Summary.DraftRemoved != 1 {
		t.Fatalf("ready: %+v", ready)
	}
	f.apply(t, ready.ImportID, true, 200)
	if f.hours(t, f.first, f.course) != 3.5 || f.hours(t, f.second, f.course) != 0 || f.draft(t, f.first).TotalAmountCents != 4375 {
		t.Fatal("subscription/zero billing incorrect")
	}
	if db.Invoice.Query().Where(invoice.StudentIDEQ(f.second)).CountX(ctx) != 0 {
		t.Fatal("zero total draft remained")
	}
	en := db.Enrollment.GetX(ctx, f.firstEnrollment)
	if en.SubscriptionLessonPriceCents != 1250 || en.BillingMode != enrollment.BillingModeSubscription {
		t.Fatal("enrollment changed")
	}
}

func TestJournalApplyLocksAndStaleState(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), false)
	ctx := context.Background()
	db := f.Runtime.DB.Ent
	f.setHours(t, f.first, f.course, 1.5)
	draft := f.draft(t, f.first)
	for _, status := range []invoice.Status{invoice.StatusIssued, invoice.StatusPaid, invoice.StatusCanceled, invoice.StatusIssuedPendingPdf, invoice.StatusPaidPendingPdf} {
		if _, err := draft.Update().SetStatus(status).Save(ctx); err != nil {
			t.Fatal(err)
		}
		req := f.request(t, journalmatch.Decisions{})
		initial := f.prepare(t, req, 200)
		confirmJournal(&req, initial)
		blocked := f.prepare(t, req, 200)
		if blocked.Ready || blocked.Summary.Blocked != 1 {
			t.Fatalf("status %s not blocked: %+v", status, blocked)
		}
		req.Pairs[0].Excluded = true
		req.Pairs[0].ExclusionReason = "Protected invoice"
		ready := f.prepare(t, req, 200)
		if !ready.Ready || ready.Summary.Excluded != 1 {
			t.Fatalf("explicit exclusion not accepted: %+v", ready)
		}
	}
	if _, err := draft.Update().SetStatus(invoice.StatusDraft).Save(ctx); err != nil {
		t.Fatal(err)
	}
	req := f.request(t, journalmatch.Decisions{})
	ready := f.ready(t, &req)
	f.setHours(t, f.first, f.course, 5)
	f.apply(t, ready.ImportID, true, 409)
	if f.hours(t, f.first, f.course) != 5 {
		t.Fatal("newer value overwritten")
	}
	stale := f.prepare(t, req, 200)
	if !stale.Stale || stale.Ready {
		t.Fatal("stale review did not invalidate confirmation")
	}
	req = f.request(t, journalmatch.Decisions{})
	ready = f.ready(t, &req)
	if _, err := db.Course.UpdateOneID(f.course).SetLessonPriceCents(2100).Save(ctx); err != nil {
		t.Fatal(err)
	}
	f.apply(t, ready.ImportID, true, 409)
	req = f.request(t, journalmatch.Decisions{})
	ready = f.ready(t, &req)
	if _, err := db.Enrollment.UpdateOneID(f.firstEnrollment).SetIsActive(false).Save(ctx); err != nil {
		t.Fatal(err)
	}
	f.apply(t, ready.ImportID, true, 409)
	f.prepare(t, req, 409)
}

func TestJournalApplyRemappingAuthorizationAndRollback(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), false)
	ctx := context.Background()
	db := f.Runtime.DB.Ent
	req := f.request(t, journalmatch.Decisions{})
	initial := f.prepare(t, req, 200)
	confirmJournal(&req, initial)
	// Reject spoofed source or expected mappings, and staff or anonymous apply.
	incorrect := req
	incorrect.SourceFingerprint = "different"
	f.prepare(t, incorrect, 409)
	bad := req
	bad.ExpectedMatches = append([]journalapply.ExpectedBlock{}, req.ExpectedMatches...)
	bad.ExpectedMatches[0].CourseID = 99999
	f.prepare(t, bad, 409)
	ready := f.prepare(t, req, 200)
	if !ready.Ready {
		t.Fatal("plan missing")
	}
	postJSON[backend.UserDTO](t, f.Client, f.Server.URL, "/api/users", map[string]any{"username": "journal-staff", "password": "staff-pass-123", "role": "staff"})
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	staff := &http.Client{Jar: jar}
	postJSON[backend.SessionDTO](t, staff, f.Server.URL, "/api/auth/login", map[string]any{"username": "journal-staff", "password": "staff-pass-123"})
	for _, tc := range []struct {
		client *http.Client
		status int
	}{{http.DefaultClient, 401}, {staff, 403}} {
		for _, path := range []string{journalPreparePath, "/api/attendance/import/" + ready.ImportID + "/apply"} {
			response, data := rawRequest(t, tc.client, http.MethodPost, f.Server.URL+path, bytes.NewBufferString("{\"confirmed\":true}"))
			if response.StatusCode != tc.status {
				t.Fatalf("authorization %s %d: %s", path, response.StatusCode, data)
			}
		}
	}
	// Audit recording is the final mandatory operation after writes and draft rebuilds.
	// Inject a failure there and check that all edits, invoices, and status roll back.
	sqlDB, err := sql.Open("sqlite3", f.Runtime.AppDBPath)
	if err != nil {
		t.Fatal(err)
	}
	defer sqlDB.Close()
	if _, err = sqlDB.Exec("CREATE TRIGGER reject_journal_audit BEFORE INSERT ON audit_logs WHEN NEW.entity_type = 'journal_import' BEGIN SELECT RAISE(ABORT, 'synthetic rollback'); END"); err != nil {
		t.Fatal(err)
	}
	f.apply(t, ready.ImportID, true, 500)
	if db.AttendanceMonth.Query().CountX(ctx) != 0 || db.Invoice.Query().CountX(ctx) != 0 || db.InvoiceLine.Query().CountX(ctx) != 0 || string(db.JournalImport.Query().OnlyX(ctx).Status) != "prepared" {
		t.Fatal("partial import after mandatory operation failed")
	}
	if _, err = sqlDB.Exec("DROP TRIGGER reject_journal_audit"); err != nil {
		t.Fatal(err)
	}
	f.apply(t, ready.ImportID, true, 200)
	other, err := db.Course.Create().SetName("Second mapping").SetTeacherID(f.teacher).SetType("group").SetLessonPriceCents(1500).Save(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []int{f.first, f.second} {
		if _, err = db.Enrollment.Create().SetStudentID(id).SetCourseID(other.ID).SetBillingMode("per_lesson").SetChargeMaterials(false).Save(ctx); err != nil {
			t.Fatal(err)
		}
	}
	otherID := other.ID
	changed := f.request(t, journalmatch.Decisions{Blocks: []journalmatch.BlockDecision{{BlockKey: req.ExpectedMatches[0].BlockKey, CourseID: &otherID}}})
	proposed := f.prepare(t, changed, 200)
	confirmJournal(&changed, proposed)
	proposed = f.prepare(t, changed, 200)
	if proposed.Ready || !proposed.PriorRequired || proposed.Prior == nil || len(proposed.Prior.Pairs) != 2 || !proposed.Prior.Pairs[0].Remains {
		t.Fatalf("prior mapping confirmation missing: %+v", proposed)
	}
	changed.PriorConfirmedID = proposed.Prior.ImportID
	remapped := f.prepare(t, changed, 200)
	if !remapped.Ready {
		t.Fatalf("remapping not ready: %+v", remapped)
	}
	f.apply(t, remapped.ImportID, true, 200)
	if f.hours(t, f.first, f.course) != 1.5 || f.hours(t, f.first, other.ID) != 1.5 || f.draft(t, f.first).TotalAmountCents != 5250 {
		t.Fatal("remapping did not preserve previous records")
	}
}

func TestJournalApplyConcurrentPlans(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), false)
	ctx := context.Background()
	req := f.request(t, journalmatch.Decisions{})
	first := f.ready(t, &req)
	second := f.prepare(t, req, 200)
	if !second.Ready || second.ImportID == first.ImportID {
		t.Fatal("second plan missing")
	}
	var wg sync.WaitGroup
	results := make(chan journalapply.Result, 2)
	for _, id := range []string{first.ImportID, second.ImportID} {
		wg.Add(1)
		go func(id string) { defer wg.Done(); results <- f.apply(t, id, true, 200) }(id)
	}
	wg.Wait()
	close(results)
	count := 0
	appliedID := ""
	for result := range results {
		if !result.AlreadyApplied {
			count++
		}
		if appliedID != "" && appliedID != result.ImportID {
			t.Fatal("different apply results")
		}
		appliedID = result.ImportID
	}
	if count != 1 || f.Runtime.DB.Ent.AttendanceMonth.Query().CountX(ctx) != 2 || f.Runtime.DB.Ent.Invoice.Query().CountX(ctx) != 2 {
		t.Fatal("concurrent plans produced duplicate changes")
	}
}

func TestJournalApplyExcludedProtectedRecordsPreservePayment(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), false)
	ctx := context.Background()
	db := f.Runtime.DB.Ent
	f.setHours(t, f.first, f.course, 3.25)
	existing := f.draft(t, f.first)
	// A historical draft can have an attached payment. Rebuilding or removing it
	// would affect payment allocations, so it must be explicitly excluded.
	payment, err := db.Payment.Create().SetStudentID(f.first).SetInvoiceID(existing.ID).SetAmountCents(2500).SetMethod("cash").Save(ctx)
	if err != nil {
		t.Fatal(err)
	}
	req := f.request(t, journalmatch.Decisions{})
	initial := f.prepare(t, req, 200)
	confirmJournal(&req, initial)
	blocked := f.prepare(t, req, 200)
	if blocked.Ready || blocked.Summary.Blocked != 1 {
		t.Fatalf("linked payment was not blocked: %+v", blocked)
	}
	req.Pairs[0].Excluded = true
	req.Pairs[0].ExclusionReason = "Historical payment"
	ready := f.prepare(t, req, 200)
	if !ready.Ready {
		t.Fatalf("exclusion not ready: %+v", ready)
	}
	f.apply(t, ready.ImportID, true, 200)
	currentPayment := db.Payment.GetX(ctx, payment.ID)
	if currentPayment.InvoiceID == nil || *currentPayment.InvoiceID != existing.ID || currentPayment.AmountCents != 2500 || f.hours(t, f.first, f.course) != 3.25 || f.draft(t, f.first).TotalAmountCents != 6500 || f.hours(t, f.second, f.course) != 1.25 {
		t.Fatal("protected payment or invoice was modified")
	}
}

func TestJournalApplyRevisedWorkbookReplacesCurrentQuantity(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), false)
	req := f.request(t, journalmatch.Decisions{})
	plan := f.ready(t, &req)
	f.apply(t, plan.ImportID, true, 200)
	file, err := excelize.OpenReader(bytes.NewReader(f.workbook))
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if err = file.SetCellValue("Sheet1", "B2", 2.5); err != nil {
		t.Fatal(err)
	}
	revised, err := file.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	f.workbook = revised.Bytes()
	next := f.request(t, journalmatch.Decisions{})
	if next.SourceFingerprint == req.SourceFingerprint {
		t.Fatal("revised workbook has same fingerprint")
	}
	ready := f.ready(t, &next)
	if ready.Prior != nil || ready.Summary.Updated != 1 || ready.Summary.Unchanged != 1 || ready.Pairs[0].ExistingQuantity == nil || *ready.Pairs[0].ExistingQuantity != 1.5 {
		t.Fatalf("revised review: %+v", ready)
	}
	f.apply(t, ready.ImportID, true, 200)
	if f.hours(t, f.first, f.course) != 2.5 || f.hours(t, f.second, f.course) != 1.25 || f.draft(t, f.first).TotalAmountCents != 5000 {
		t.Fatal("revised import added quantities instead of replacing")
	}
}
