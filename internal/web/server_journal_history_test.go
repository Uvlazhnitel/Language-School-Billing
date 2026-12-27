package web

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/xuri/excelize/v2"
	"langschool/ent"
	"langschool/internal/app/teacherhours"
	"langschool/internal/backend"
	"langschool/internal/journalmatch"
	"langschool/internal/journalvision"
)

const historyPath = "/api/attendance/imports"

func historySnapshot(t *testing.T, db *ent.Client) []byte {
	t.Helper()
	ctx := context.Background()
	return mustJSON(t, []any{unchangedBilling(t, db), db.TeacherMonthHours.Query().AllX(ctx), db.AuditLog.Query().AllX(ctx)})
}

func TestJournalHistoryExcelRevisionsAndReadOnly(t *testing.T) {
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
	for address, value := range map[string]any{"A6": "Vārds:", "B6": 3, "C6": 3, "L6": "Kopā", "A7": "Synthetic Individual", "B7": .25, "C7": .75} {
		if err = book.SetCellValue("Sheet1", address, value); err != nil {
			t.Fatal(err)
		}
	}
	data, err := book.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	f.workbook = data.Bytes()
	req := f.request(t, journalmatch.Decisions{})
	initial := f.ready(t, &req)
	if list := getJSON[backend.JournalHistoryList](t, f.Client, f.Server.URL, historyPath); len(list.Items) != 0 {
		t.Fatal("prepared plan included by default")
	}
	prepared := getJSON[backend.JournalHistoryList](t, f.Client, f.Server.URL, historyPath+"?status=prepared&year=2026&month=9&sourceType=xlsx")
	if len(prepared.Items) != 1 || prepared.Items[0].Status != "prepared" || prepared.Items[0].AppliedAt != nil || prepared.Items[0].ProcessedStudents == nil || *prepared.Items[0].ProcessedStudents != 3 {
		t.Fatalf("prepared history: %+v", prepared)
	}
	plan := getJSON[backend.JournalHistoryDetail](t, f.Client, f.Server.URL, historyPath+"/"+initial.ImportID)
	if plan.Counts["created"] != 3 || len(plan.Blocks) != 2 || len(plan.Pairs) != 3 || plan.SourceGroupHours == nil || *plan.SourceGroupHours != 2 || *plan.SourceIndividualHours != 1 {
		t.Fatalf("prepared detail: %+v", plan)
	}
	f.apply(t, initial.ImportID, true, 200)
	if f.hours(t, f.first, f.course) != 1.5 || f.hours(t, f.second, f.course) != 1.25 || f.hours(t, student.ID, course.ID) != 1 {
		t.Fatal("Excel attendance mismatch")
	}
	if f.draft(t, f.first).TotalAmountCents != 3000 || f.draft(t, f.second).TotalAmountCents != 2500 || f.draft(t, student.ID).TotalAmountCents != 2000 {
		t.Fatal("Excel draft invoice mismatch")
	}
	review := reviewHours(t, f, teacherhours.Request{})
	if !review.Ready || *review.GroupHours != 2 || *review.IndividualHours != 1 || *review.CompensationCents != 3750 {
		t.Fatalf("teacher review %+v", review)
	}
	confirmedHours(t, f, review, 200)
	before := historySnapshot(t, db)
	list := getJSON[backend.JournalHistoryList](t, f.Client, f.Server.URL, historyPath+"?year=2026&month=9&teacherId=1&sourceType=xlsx")
	if len(list.Items) != 1 || len(list.Teachers) != 1 {
		t.Fatalf("list: %+v", list)
	}
	row := list.Items[0]
	if row.ImportID != initial.ImportID || row.Status != "applied" || row.TeacherHoursStatus != "confirmed" || *row.StudentHours != 3.75 || *row.ProvisionalTeacherHours != 3 || *row.ProcessedStudents != 3 || row.AppliedAt == nil || row.Administrator == "" {
		t.Fatalf("history row: %+v", row)
	}
	detail := getJSON[backend.JournalHistoryDetail](t, f.Client, f.Server.URL, historyPath+"/"+initial.ImportID)
	if detail.Counts["draftCreated"] != 3 || len(detail.Invoices) != 3 || len(detail.Blocks[1].LessonColumns) != 2 || detail.Blocks[1].LessonColumns[0].Date != detail.Blocks[1].LessonColumns[1].Date || detail.Blocks[1].Rows[0].StudentID != student.ID || detail.Blocks[1].CourseID != course.ID {
		t.Fatalf("historical mappings: %+v", detail)
	}
	if !bytes.Equal(before, historySnapshot(t, db)) {
		t.Fatal("history changed persisted records")
	}
	if err = book.SetCellValue("Sheet1", "B2", 2.25); err != nil {
		t.Fatal(err)
	}
	data, err = book.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	f.workbook = data.Bytes()
	req = f.request(t, journalmatch.Decisions{})
	revised := f.ready(t, &req)
	f.apply(t, revised.ImportID, true, 200)
	if f.hours(t, f.first, f.course) != 2.25 || f.draft(t, f.first).TotalAmountCents != 4500 {
		t.Fatal("corrected journal did not replace quantity")
	}
	list = getJSON[backend.JournalHistoryList](t, f.Client, f.Server.URL, historyPath)
	if len(list.Items) != 2 || list.Items[0].ImportID != revised.ImportID || list.Items[0].TeacherHoursStatus != "" || list.Items[1].ImportID != initial.ImportID || list.Items[1].TeacherHoursStatus != "confirmed" {
		t.Fatalf("revised history: %+v", list)
	}
	month := getJSON[teacherhours.MonthlyList](t, f.Client, f.Server.URL, teacherHoursMonthPath)
	if !month.Teachers[0].NewSources || month.ConfirmedCents != 3750 {
		t.Fatalf("confirmed pay changed: %+v", month)
	}
	later := getJSON[backend.JournalHistoryDetail](t, f.Client, f.Server.URL, historyPath+"/"+revised.ImportID)
	for _, pair := range later.Pairs {
		if pair.StudentID == f.first && (*pair.ExistingQuantity != 1.5 || *pair.FinalQuantity != 2.25) {
			t.Fatalf("revision before/after: %+v", pair)
		}
	}
	old := getJSON[backend.JournalHistoryDetail](t, f.Client, f.Server.URL, historyPath+"/"+initial.ImportID)
	if *old.Pairs[0].FinalQuantity != 1.5 || old.Invoices[0].AfterTotalCents == nil || *old.Invoices[0].AfterTotalCents != 3000 {
		t.Fatal("history consulted current billing instead of saved review")
	}
	// Rename the administrator after confirmation; the audit snapshot keeps the
	// historical name. A teacher rename is current directory metadata.
	actor := *row.AdministratorID
	db.User.UpdateOneID(actor).SetUsername("renamed-history-admin").SaveX(ctx)
	old = getJSON[backend.JournalHistoryDetail](t, f.Client, f.Server.URL, historyPath+"/"+initial.ImportID)
	if old.Administrator != row.Administrator {
		t.Fatal("historical actor changed")
	}
}

func TestJournalHistoryPhotoCorrectionUsageAndExclusions(t *testing.T) {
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
	req.Pages[1].Reason = "Duplicate failed photo"
	session = photoReviewAPI(t, f, session, req)
	req = photoReviewRequest(session)
	req.Pages[0].Confirmed = true
	session = photoReviewAPI(t, f, session, req)
	request := photoMatchingRequest(t, f, session)
	initial := preparePhotoAPI(t, f, session, request)
	confirmJournal(&request, initial)
	ready := preparePhotoAPI(t, f, session, request)
	f.apply(t, ready.ImportID, true, 200)
	if f.hours(t, f.first, f.course) != 2 || f.hours(t, f.second, f.course) != .75 || f.draft(t, f.first).TotalAmountCents != 4000 || f.draft(t, f.second).TotalAmountCents != 1500 {
		t.Fatal("photo billing mismatch")
	}
	review := reviewHours(t, f, teacherhours.Request{})
	for _, issue := range review.Issues {
		review.Request.Decisions = append(review.Request.Decisions, teacherhours.EvidenceDecision{ID: issue.ID, Action: "exclude", Reason: "Duplicate failed photo"})
	}
	review = reviewHours(t, f, review.Request)
	if !review.Ready || *review.CompensationCents != 2500 {
		t.Fatalf("photo teacher compensation %+v", review)
	}
	confirmedHours(t, f, review, 200)
	before := historySnapshot(t, f.Runtime.DB.Ent)
	list := getJSON[backend.JournalHistoryList](t, f.Client, f.Server.URL, historyPath+"?sourceType=photo")
	if len(list.Items) != 1 || list.Items[0].PhotoCount == nil || *list.Items[0].PhotoCount != 2 || list.Items[0].TeacherHoursStatus != "confirmed" {
		t.Fatalf("photo row %+v", list)
	}
	response, body := rawRequest(t, f.Client, http.MethodGet, f.Server.URL+historyPath+"/"+ready.ImportID, nil)
	if response.StatusCode != 200 || response.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("detail status %d", response.StatusCode)
	}
	for _, secret := range []string{"planJson", "resultJson", "recognitionId", "snapshotToken", "sourceKey", "originals", "evidence", "OPENAI_API_KEY"} {
		if bytes.Contains(body, []byte(`"`+secret+`"`)) {
			t.Fatalf("private field exposed: %s", secret)
		}
	}
	detail := getJSON[backend.JournalHistoryDetail](t, f.Client, f.Server.URL, historyPath+"/"+ready.ImportID)
	if detail.Photos == nil || detail.Photos.Usage == nil || *detail.Photos.Usage.Requests != 2 || *detail.Photos.Usage.InputTokens != 200 || *detail.Photos.Usage.OutputTokens != 60 || len(detail.Photos.Pages) != 2 || detail.Photos.Pages[0].ReviewChanged == nil || !*detail.Photos.Pages[0].ReviewChanged || detail.Photos.Pages[1].Excluded == nil || !*detail.Photos.Pages[1].Excluded || detail.Photos.Pages[1].Reason != "Duplicate failed photo" || *detail.Photos.Images[1].Included || *detail.Blocks[0].Rows[0].AttendanceEntries[1].Hours != .5 {
		t.Fatalf("photo history: %+v", detail)
	}
	if provider.calls.Load() != 2 || !bytes.Equal(before, historySnapshot(t, f.Runtime.DB.Ent)) {
		t.Fatal("history invoked recognition or wrote records")
	}
}

func TestJournalHistoryIncompleteRecordsFiltersAndAuthorization(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), false)
	ctx := context.Background()
	db := f.Runtime.DB.Ent
	now := time.Now()
	earlier := now.Add(-time.Hour)
	makeRecord := func(id string, year, month, teacherID int, source, status, plan, result string, created time.Time, applied *time.Time) {
		builder := db.JournalImport.Create().SetImportID(id).SetTeacherID(teacherID).SetYear(year).SetMonth(month).SetSourceType(source).SetSourceFilename("old.xlsx").SetSourceSha256("old-source").SetOutcomeHash(id).SetSnapshotHash(id).SetPlanJSON(plan).SetResultJSON(result).SetPreparedBy(999999).SetCreatedAt(created)
		if status == "applied" {
			builder.SetStatus("applied").SetNillableAppliedAt(applied)
		}
		builder.SaveX(ctx)
	}
	makeRecord("legacy-missing", 2026, 9, f.teacher, "xlsx", "applied", "{", "{}", earlier, &now)
	makeRecord("legacy-partial", 2026, 8, 999999, "legacy", "applied", `{"parsed":{"blocks":[{"sourceSheet":"Old","sourceStartRow":1,"lessonType":"individual","students":[{"rawName":"Synthetic old student","sourceRow":2}]}],"summary":{"studentHours":0}}}`, "", now, &earlier)
	makeRecord("legacy-prepared", 2026, 9, f.teacher, "photo", "prepared", "{}", "", now, nil)
	db.Teacher.UpdateOneID(f.teacher).SetIsActive(false).SaveX(ctx)
	list := getJSON[backend.JournalHistoryList](t, f.Client, f.Server.URL, historyPath)
	if len(list.Items) != 2 || list.Items[0].ImportID != "legacy-missing" || list.Items[0].ProcessedStudents != nil || list.Items[0].StudentHours != nil || list.Items[0].Administrator != "" || len(list.Teachers) != 2 {
		t.Fatalf("legacy history: %+v", list)
	}
	if list = getJSON[backend.JournalHistoryList](t, f.Client, f.Server.URL, historyPath+"?status=all&year=2026&month=9&teacherId=1"); len(list.Items) != 2 {
		t.Fatalf("all filtered %+v", list)
	}
	detail := getJSON[backend.JournalHistoryDetail](t, f.Client, f.Server.URL, historyPath+"/legacy-partial")
	if detail.StudentHours == nil || *detail.StudentHours != 0 || detail.ProcessedStudents != nil || detail.ProvisionalTeacherHours != nil || detail.Counts != nil || detail.SourceIndividualHours != nil || detail.Blocks[0].Rows[0].TotalHours != nil || detail.Blocks[0].Rows[0].Excluded != nil {
		t.Fatalf("invented missing metadata: %+v", detail)
	}
	for _, path := range []string{historyPath + "?status=failed", historyPath + "?sourceType=pdf", historyPath + "?year=2026", historyPath + "?month=13&year=2026", historyPath + "?teacherId=0", historyPath + "?offset=-1", historyPath + "?status=all&status=applied"} {
		if res, body := rawRequest(t, f.Client, "GET", f.Server.URL+path, nil); res.StatusCode != 400 {
			t.Fatalf("invalid filter %s: %d %s", path, res.StatusCode, body)
		}
	}
	if res, _ := rawRequest(t, f.Client, "GET", f.Server.URL+historyPath+"/unknown", nil); res.StatusCode != 404 {
		t.Fatal("missing import should return 404")
	}
	postJSON[backend.UserDTO](t, f.Client, f.Server.URL, "/api/users", map[string]any{"username": "history-staff", "password": "staff-pass-123", "role": "staff"})
	jar, _ := cookiejar.New(nil)
	staff := &http.Client{Jar: jar}
	postJSON[backend.SessionDTO](t, staff, f.Server.URL, "/api/auth/login", map[string]any{"username": "history-staff", "password": "staff-pass-123"})
	for _, path := range []string{historyPath, historyPath + "/legacy-missing"} {
		for _, test := range []struct {
			client *http.Client
			status int
		}{{staff, 403}, {http.DefaultClient, 401}} {
			if res, _ := rawRequest(t, test.client, "GET", f.Server.URL+path, nil); res.StatusCode != test.status {
				t.Fatalf("authorization %s got %d", path, res.StatusCode)
			}
		}
		if res, _ := rawRequest(t, f.Client, "DELETE", f.Server.URL+path, nil); res.StatusCode != 405 {
			t.Fatalf("unexpected mutation route status %d", res.StatusCode)
		}
	}
	// All administrators may inspect the record, regardless of who prepared it.
	postJSON[backend.UserDTO](t, f.Client, f.Server.URL, "/api/users", map[string]any{"username": "history-admin2", "password": "admin-pass-123", "role": "admin"})
	adminJar, _ := cookiejar.New(nil)
	admin := &http.Client{Jar: adminJar}
	postJSON[backend.SessionDTO](t, admin, f.Server.URL, "/api/auth/login", map[string]any{"username": "history-admin2", "password": "admin-pass-123"})
	getJSON[backend.JournalHistoryDetail](t, admin, f.Server.URL, historyPath+"/legacy-missing")
}

func TestJournalHistoryBoundedPages(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), false)
	ctx := context.Background()
	for i := 0; i < 31; i++ {
		id := fmt.Sprintf("synthetic-prepared-%02d", i)
		f.Runtime.DB.Ent.JournalImport.Create().SetImportID(id).SetTeacherID(f.teacher).SetYear(2026).SetMonth(9).SetSourceFilename("sample.xlsx").SetSourceSha256("sample").SetOutcomeHash(id).SetSnapshotHash(id).SetPlanJSON("{}").SetPreparedBy(1).SetCreatedAt(time.Date(2026, 9, 1, 0, i, 0, 0, time.UTC)).SaveX(ctx)
	}
	first := getJSON[backend.JournalHistoryList](t, f.Client, f.Server.URL, historyPath+"?status=prepared")
	if len(first.Items) != 30 || first.NextOffset == nil || *first.NextOffset != 30 || first.PreviousOffset != nil || first.Items[0].ImportID != "synthetic-prepared-30" {
		t.Fatalf("first page: %+v", first)
	}
	second := getJSON[backend.JournalHistoryList](t, f.Client, f.Server.URL, historyPath+"?status=prepared&offset=30")
	if len(second.Items) != 1 || second.NextOffset != nil || second.PreviousOffset == nil || *second.PreviousOffset != 0 || second.Items[0].ImportID != "synthetic-prepared-00" {
		t.Fatalf("second page: %+v", second)
	}
}
