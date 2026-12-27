package web

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"

	"langschool/internal/backend"
	"langschool/internal/journalapply"
	"langschool/internal/journalimport"
	"langschool/internal/journalmatch"
	"langschool/internal/journalvision"
)

type journalPhotoProvider struct{ calls atomic.Int32 }

func (p *journalPhotoProvider) Recognize(_ context.Context, image journalvision.Image) (journalvision.Extraction, journalimport.AIUsage, error) {
	number := p.calls.Add(1)
	usage := journalimport.AIUsage{Model: "synthetic-vision", Requests: 1, InputTokens: 100, OutputTokens: 30}
	if image.Name == "second.png" && number == 2 {
		return journalvision.Extraction{}, usage, journalvision.ErrProviderTimeout
	}
	first := journalvision.Cell{ColumnID: 1, RawValue: "1,5", Status: journalvision.Readable}
	second := journalvision.Cell{ColumnID: 2, Status: journalvision.Unreadable}
	date := "3"
	if image.Name == "third.png" {
		date = "20"
		first.RawValue = "1"
		second.Status = journalvision.Blank
	}
	block := journalvision.Block{ID: 1, Label: "Grupa", Columns: []journalvision.Column{{ID: 1, RawDate: date, Status: journalvision.Readable}, {ID: 2, RawDate: map[bool]string{true: "21", false: "10"}[image.Name == "third.png"], Status: journalvision.Readable}}, Rows: []journalvision.Row{
		{ID: 1, RawName: "Synthetic Student", Status: journalvision.Readable, Cells: []journalvision.Cell{first, second}},
		{ID: 2, RawName: "Synthetic Classmate", Status: journalvision.Readable, Cells: []journalvision.Cell{{ColumnID: 1, RawValue: map[bool]string{true: "0", false: "0,75"}[image.Name == "third.png"], Status: journalvision.Readable}, {ColumnID: 2, Status: journalvision.Blank}}},
	}}
	return journalvision.Extraction{Blocks: []journalvision.Block{block}}, usage, nil
}

type photoFile struct {
	name string
	data []byte
}

func journalTestImage(t *testing.T, name string, red uint8) photoFile {
	t.Helper()
	pic := image.NewRGBA(image.Rect(0, 0, 200, 100))
	pic.Set(0, 0, color.RGBA{R: red, A: 255})
	var buffer bytes.Buffer
	if err := png.Encode(&buffer, pic); err != nil {
		t.Fatal(err)
	}
	return photoFile{name: name, data: buffer.Bytes()}
}
func postJournalPhotos(t *testing.T, client *http.Client, base, path string, fields map[string]string, files []photoFile, want int) journalvision.Session {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	for key, value := range fields {
		if err := writer.WriteField(key, value); err != nil {
			t.Fatal(err)
		}
	}
	for _, file := range files {
		part, err := writer.CreateFormFile("images", file.name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = part.Write(file.data); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	response, err := client.Post(base+path, writer.FormDataContentType(), &body)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	data, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != want {
		t.Fatalf("%s status %d want %d: %s", path, response.StatusCode, want, data)
	}
	var result journalvision.Session
	if want == 200 {
		if err = json.Unmarshal(data, &result); err != nil {
			t.Fatal(err)
		}
	}
	return result
}
func photoFields(teacherID int) map[string]string {
	return map[string]string{"teacherId": strconv.Itoa(teacherID), "year": strconv.Itoa(journalYear), "month": strconv.Itoa(journalMonth)}
}
func photoReviewRequest(session journalvision.Session) journalvision.ReviewRequest {
	result := journalvision.ReviewRequest{Revision: session.Revision, ConfirmOverlaps: session.OverlapsConfirmed}
	for _, page := range session.Pages {
		result.Pages = append(result.Pages, page.PageEdit)
	}
	// The request is a separate client value, as it is across the HTTP boundary.
	data, _ := json.Marshal(result)
	var copy journalvision.ReviewRequest
	_ = json.Unmarshal(data, &copy)
	return copy
}
func photoPath(id, suffix string) string { return "/api/attendance/import/photos/" + id + suffix }
func photoReviewAPI(t *testing.T, f journalApplyFixture, session journalvision.Session, request journalvision.ReviewRequest) journalvision.Session {
	t.Helper()
	value, _ := journalReviewJSON[journalvision.Session](t, f.Client, f.Server.URL+photoPath(session.ID, "/review"), request)
	return value
}
func preparePhotoAPI(t *testing.T, f journalApplyFixture, session journalvision.Session, request journalapply.PrepareRequest) journalapply.Review {
	t.Helper()
	result, _ := journalReviewJSON[journalapply.Review](t, f.Client, f.Server.URL+photoPath(session.ID, "/prepare"), map[string]any{"revision": session.Revision, "review": request})
	return result
}
func photoMatchingRequest(t *testing.T, f journalApplyFixture, session journalvision.Session) journalapply.PrepareRequest {
	t.Helper()
	matches, _ := journalReviewJSON[journalmatch.Result](t, f.Client, f.Server.URL+photoPath(session.ID, "/rematch"), map[string]any{"revision": session.Revision, "decisions": journalmatch.Decisions{}})
	request := journalapply.PrepareRequest{SourceFingerprint: session.SourceFingerprint}
	for _, block := range matches.Blocks {
		expected := journalapply.ExpectedBlock{BlockKey: block.BlockKey, CourseID: block.CourseID}
		for _, row := range block.Students {
			expected.Students = append(expected.Students, journalapply.ExpectedStudent{SourceRow: row.SourceRow, StudentID: row.StudentID, Excluded: row.Excluded})
		}
		request.ExpectedMatches = append(request.ExpectedMatches, expected)
	}
	return request
}

func TestJournalPhotosConfirmedImportAndPriorOverlap(t *testing.T) {
	f := newJournalApplyFixture(t, journalWorkbook(t, false), false)
	ctx := context.Background()
	db := f.Runtime.DB.Ent
	f.setHours(t, f.first, f.course, 3.25)
	before := journalDatabaseSnapshot(t, db)
	provider := &journalPhotoProvider{}
	f.Server.Close()
	f.Server = httptest.NewServer(NewHandler(backend.NewWithJournalVision(f.Runtime, nil, provider), HandlerOptions{}))
	f.login(t)
	// Configuring AI must leave the workbook path intact.
	previewResponse, previewData := postJournal(t, f.Client, f.Server.URL, "journal.xlsx", f.workbook, f.teacher, journalYear, journalMonth)
	if previewResponse.StatusCode != 200 || provider.calls.Load() != 0 {
		t.Fatalf("Excel with photo recognition enabled: %d %s", previewResponse.StatusCode, previewData)
	}
	first, second, third := journalTestImage(t, "first.png", 1), journalTestImage(t, "second.png", 2), journalTestImage(t, "third.png", 3)
	path := "/api/attendance/import/recognize"
	postJournalPhotos(t, f.Client, f.Server.URL, path, photoFields(f.teacher), []photoFile{first, first}, 400)
	if provider.calls.Load() != 0 {
		t.Fatal("duplicate photos reached the provider")
	}
	session := postJournalPhotos(t, f.Client, f.Server.URL, path, photoFields(f.teacher), []photoFile{first, second}, 200)
	if session.Pages[0].Status != "recognized" || session.Pages[1].Status != "failed" || provider.calls.Load() != 2 || session.Ready {
		t.Fatalf("partial results: %+v", session)
	}
	retry := postJournalPhotos(t, f.Client, f.Server.URL, photoPath(session.ID, "/retry"), map[string]string{"revision": strconv.Itoa(session.Revision)}, []photoFile{second}, 200)
	if provider.calls.Load() != 3 || len(retry.Overlaps) != 1 {
		t.Fatal("retry or overlap detection failed")
	}
	session = retry
	req := photoReviewRequest(session)
	req.Pages[0].Blocks[0].Rows[0].ID = 999
	resp, body := rawRequest(t, f.Client, http.MethodPost, f.Server.URL+photoPath(session.ID, "/review"), bytes.NewReader(mustJSON(t, req)))
	if resp.StatusCode != 400 {
		t.Fatalf("forged coordinate: %d %s", resp.StatusCode, body)
	}
	resp, body = rawRequest(t, f.Client, http.MethodPost, f.Server.URL+photoPath(session.ID, "/rematch"), bytes.NewReader(mustJSON(t, map[string]any{"revision": session.Revision, "decisions": journalmatch.Decisions{}})))
	if resp.StatusCode != 400 {
		t.Fatalf("unreviewed matching: %d %s", resp.StatusCode, body)
	}
	req = photoReviewRequest(session)
	req.Pages[0].Blocks[0].Rows[0].Cells[1] = journalvision.Cell{ColumnID: 2, RawValue: "0,5", Status: journalvision.Readable}
	req.Pages[1].Excluded = true
	req.Pages[1].Reason = "Duplicate area photographed again"
	session = photoReviewAPI(t, f, session, req)
	if session.Ready || session.Pages[0].Confirmed {
		t.Fatal("corrections were silently confirmed")
	}
	req = photoReviewRequest(session)
	req.Pages[0].Confirmed = true
	session = photoReviewAPI(t, f, session, req)
	if !session.Ready || session.Preview.Summary.StudentHours != 2.75 || session.Preview.Summary.TeacherHours != 2 {
		t.Fatalf("corrected preview: %+v", session.Preview)
	}
	// Photo data cannot use the stateless workbook matching route.
	resp, body = rawRequest(t, f.Client, http.MethodPost, f.Server.URL+journalRematchPath, bytes.NewReader(mustJSON(t, journalmatch.Request{Preview: *session.Preview})))
	if resp.StatusCode != 400 {
		t.Fatalf("photo generic rematch accepted: %d %s", resp.StatusCode, body)
	}
	request := photoMatchingRequest(t, f, session)
	initial := preparePhotoAPI(t, f, session, request)
	confirmJournal(&request, initial)
	ready := preparePhotoAPI(t, f, session, request)
	if !ready.Ready || ready.Summary.Updated != 1 || ready.Summary.Created != 1 || ready.Summary.ExcludedSourceRows != 2 || ready.Summary.PhotoExcludedItems != 1 {
		t.Fatalf("photo preparation: %+v", ready)
	}
	if !bytes.Equal(before, journalDatabaseSnapshot(t, db)) {
		t.Fatal("recognition, correction or preparation wrote financial records")
	}
	result := f.apply(t, ready.ImportID, true, 200)
	if result.AlreadyApplied || f.hours(t, f.first, f.course) != 2 || f.hours(t, f.second, f.course) != .75 || f.draft(t, f.first).TotalAmountCents != 4000 || f.draft(t, f.second).TotalAmountCents != 1500 {
		t.Fatal("photo import did not update draft invoices")
	}
	if provider.calls.Load() != 3 {
		t.Fatal("review, match, prepare or apply repeated AI")
	}
	replay := preparePhotoAPI(t, f, session, request)
	if replay.AlreadyApplied == nil || !replay.AlreadyApplied.AlreadyApplied {
		t.Fatal("identical photo outcome not detected")
	}
	record := db.JournalImport.Query().OnlyX(ctx)
	var plan journalapply.Plan
	if err := json.Unmarshal([]byte(record.PlanJSON), &plan); err != nil {
		t.Fatal(err)
	}
	if record.SourceType != "photo" || plan.PhotoSource == nil || len(plan.PhotoSource.Images) != 2 || !plan.PhotoSource.Images[0].Included || plan.PhotoSource.Images[1].Included || plan.PhotoSource.Usage.Requests != 3 {
		t.Fatalf("photo provenance not retained: %+v", plan.PhotoSource)
	}

	next := postJournalPhotos(t, f.Client, f.Server.URL, path, photoFields(f.teacher), []photoFile{first, third}, 200)
	req = photoReviewRequest(next)
	req.Pages[0].Blocks[0].Rows[0].Cells[1] = journalvision.Cell{ColumnID: 2, RawValue: "0.5", Status: journalvision.Readable}
	next = photoReviewAPI(t, f, next, req)
	req = photoReviewRequest(next)
	for i := range req.Pages {
		req.Pages[i].Confirmed = true
	}
	next = photoReviewAPI(t, f, next, req)
	if !next.Ready {
		t.Fatalf("changed photo set not ready: %+v", next.Pages)
	}
	revised := photoMatchingRequest(t, f, next)
	initial = preparePhotoAPI(t, f, next, revised)
	confirmJournal(&revised, initial)
	pending := preparePhotoAPI(t, f, next, revised)
	if pending.Ready || !pending.PriorRequired || pending.Prior == nil || len(pending.Prior.SharedPhotos) != 1 || pending.Prior.SharedPhotos[0] != "first.png" {
		t.Fatalf("shared prior photo missing: %+v", pending.Prior)
	}
	revised.PriorConfirmedID = pending.Prior.ImportID
	newer := preparePhotoAPI(t, f, next, revised)
	if !newer.Ready {
		t.Fatalf("reviewed shared photo not ready: %+v", newer)
	}
	// A prepared plan remains usable after temporary recognition data is
	// discarded; applying and retrying it must not need the provider.
	cancelResponse, _ := rawRequest(t, f.Client, http.MethodPost, f.Server.URL+photoPath(next.ID, "/cancel"), bytes.NewBufferString("{}"))
	if cancelResponse.StatusCode != 200 {
		t.Fatal("cancel failed")
	}
	f.apply(t, newer.ImportID, true, 200)
	if replay := f.apply(t, newer.ImportID, true, 200); !replay.AlreadyApplied {
		t.Fatal("durable photo plan did not replay")
	}
	if f.hours(t, f.first, f.course) != 3 || f.hours(t, f.second, f.course) != .75 || provider.calls.Load() != 5 {
		t.Fatal("revised photo import did not use replacement semantics")
	}
}

func TestJournalPhotosAuthorizationAndDisabled(t *testing.T) {
	env := newTestServer(t)
	defer env.Close()
	teacher := postJSON[backend.TeacherDTO](t, env.Client, env.Server.URL, "/api/teachers", map[string]any{"fullName": "Synthetic Teacher"})
	file := journalTestImage(t, "test.png", 1)
	postJournalPhotos(t, env.Client, env.Server.URL, "/api/attendance/import/recognize", photoFields(teacher.ID), []photoFile{file}, 503)
	postJSON[backend.UserDTO](t, env.Client, env.Server.URL, "/api/users", map[string]any{"username": "photo-staff", "password": "staff-pass-123", "role": "staff"})
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	staff := &http.Client{Jar: jar}
	postJSON[backend.SessionDTO](t, staff, env.Server.URL, "/api/auth/login", map[string]any{"username": "photo-staff", "password": "staff-pass-123"})
	for _, tc := range []struct {
		client *http.Client
		status int
	}{{staff, 403}, {http.DefaultClient, 401}} {
		for _, path := range []string{"/api/attendance/import/recognize", photoPath("fake", "/retry"), photoPath("fake", "/review"), photoPath("fake", "/rematch"), photoPath("fake", "/prepare"), photoPath("fake", "/cancel")} {
			response, data := rawRequest(t, tc.client, http.MethodPost, env.Server.URL+path, bytes.NewBufferString("{}"))
			if response.StatusCode != tc.status {
				t.Fatalf("%s status %d: %s", path, response.StatusCode, data)
			}
		}
	}
}
