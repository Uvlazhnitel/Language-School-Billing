package web

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"testing"
	"time"

	"langschool/internal/backend"
	"langschool/internal/journalmatch"
)

const (
	journalRematchPath = "/api/attendance/import/rematch"
	journalSearchPath  = "/api/attendance/import/students/search"
)

func journalReviewJSON[T any](t *testing.T, client *http.Client, url string, payload any) (T, []byte) {
	t.Helper()
	response, data := rawRequest(t, client, http.MethodPost, url, bytes.NewReader(mustJSON(t, payload)))
	if response.StatusCode != http.StatusOK || response.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("journal review status %d, body %s", response.StatusCode, data)
	}
	var result T
	if err := json.Unmarshal(data, &result); err != nil {
		t.Fatal(err)
	}
	return result, data
}

func assertJournalPrivateFieldsAbsent(t *testing.T, data []byte) {
	t.Helper()
	for _, forbidden := range []string{`"personalCode"`, `"personal_code"`, `"phone"`, `"email"`, `"payerName"`, `"payer_name"`, `"payerRole"`, `"lessonPrice"`, `"lessonPriceOverride"`, `"subscriptionPrice"`, `"note"`, "synthetic-private-code", "synthetic-private@invalid.test", "synthetic-private-phone"} {
		if bytes.Contains(data, []byte(forbidden)) {
			t.Fatalf("matching response exposed a private field: %s", forbidden)
		}
	}
}

func TestJournalMatchingInitialAndManualReviewsAreReadOnly(t *testing.T) {
	env := newTestServer(t)
	defer env.Close()
	teacher := postJSON[backend.TeacherDTO](t, env.Client, env.Server.URL, "/api/teachers", map[string]any{"fullName": "Synthetic Teacher"})
	otherTeacher := postJSON[backend.TeacherDTO](t, env.Client, env.Server.URL, "/api/teachers", map[string]any{"fullName": "Other Teacher"})
	first := postJSON[backend.StudentDTO](t, env.Client, env.Server.URL, "/api/students", map[string]any{"fullName": "Synthetic Student"})
	second := postJSON[backend.StudentDTO](t, env.Client, env.Server.URL, "/api/students", map[string]any{"fullName": "Synthetic Classmate"})
	if _, err := env.Runtime.DB.Ent.Student.UpdateOneID(first.ID).SetPersonalCode("synthetic-private-code").SetPhone("synthetic-private-phone").SetEmail("synthetic-private@invalid.test").Save(context.Background()); err != nil {
		t.Fatal(err)
	}
	makeCourse := func(name string, teacherID int, courseType string) backend.CourseDTO {
		return postJSON[backend.CourseDTO](t, env.Client, env.Server.URL, "/api/courses", map[string]any{"name": name, "teacherId": teacherID, "type": courseType, "lessonPrice": 20, "subscriptionPrice": 80})
	}
	common := makeCourse("Synthetic English", teacher.ID, "group")
	partial := makeCourse("Synthetic Latvian", teacher.ID, "group")
	wrongTeacher := makeCourse("Other language", otherTeacher.ID, "group")
	wrongType := makeCourse("Individual language", teacher.ID, "individual")
	historical := makeCourse("Historical language", teacher.ID, "group")
	makeEnrollment := func(studentID, courseID int) backend.EnrollmentDTO {
		return postJSON[backend.EnrollmentDTO](t, env.Client, env.Server.URL, "/api/enrollments", map[string]any{"studentId": studentID, "courseId": courseID, "billingMode": "per_lesson", "chargeMaterials": true})
	}
	firstEnrollment := makeEnrollment(first.ID, common.ID)
	makeEnrollment(second.ID, common.ID)
	makeEnrollment(first.ID, partial.ID)
	makeEnrollment(first.ID, historical.ID)
	makeEnrollment(second.ID, historical.ID)
	if _, err := env.Runtime.DB.Ent.Course.UpdateOneID(historical.ID).SetIsActive(false).Save(context.Background()); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	year, month := now.Year(), int(now.Month())
	putJSON[map[string]bool](t, env.Client, env.Server.URL, "/api/attendance", map[string]any{
		"studentId": first.ID, "courseId": common.ID, "year": year, "month": month, "hours": 3.25,
	})
	postJSON[map[string]any](t, env.Client, env.Server.URL, "/api/invoices/generate-drafts", map[string]any{"year": year, "month": month})
	before := journalDatabaseSnapshot(t, env.Runtime.DB.Ent)

	response, data := postJournal(t, env.Client, env.Server.URL, "journal.xlsx", journalWorkbook(t, false), teacher.ID, year, month)
	if response.StatusCode != http.StatusOK || response.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("initial upload: %d %s", response.StatusCode, data)
	}
	assertJournalPrivateFieldsAbsent(t, data)
	var preview journalmatch.Preview
	if err := json.Unmarshal(data, &preview); err != nil {
		t.Fatal(err)
	}
	if preview.Preview == nil || !preview.Matching.Summary.Ready || preview.Summary.StudentHours != 2.75 || preview.Matching.Blocks[0].CourseID != common.ID || preview.Matching.Blocks[0].Students[0].Enrollment.EnrollmentID != firstEnrollment.ID {
		t.Fatalf("initial matching: %+v", preview)
	}
	block := preview.Matching.Blocks[0]
	if block.Students[0].StudentID != first.ID || block.Students[1].StudentID != second.ID {
		t.Fatalf("incorrect students: %+v", block.Students)
	}
	for _, tc := range []struct {
		course int
		status string
		ready  bool
	}{
		{partial.ID, "missing", false}, {wrongTeacher.ID, "incompatible", false}, {wrongType.ID, "incompatible", false}, {historical.ID, "inactive", false}, {common.ID, "valid", true},
	} {
		id := tc.course
		request := journalmatch.Request{Preview: *preview.Preview, Decisions: journalmatch.Decisions{Blocks: []journalmatch.BlockDecision{{BlockKey: block.BlockKey, CourseID: &id}}}}
		matching, body := journalReviewJSON[journalmatch.Result](t, env.Client, env.Server.URL+journalRematchPath, request)
		assertJournalPrivateFieldsAbsent(t, body)
		if matching.Summary.Ready != tc.ready || matching.Blocks[0].CourseID != id || matching.Blocks[0].Students[1].Enrollment.Status != tc.status {
			t.Fatalf("manual choice %d: %+v", id, matching)
		}
	}
	search, searchJSON := journalReviewJSON[journalmatch.StudentSearchResult](t, env.Client, env.Server.URL+journalSearchPath, map[string]any{"teacherId": teacher.ID, "query": "Synthetic Student", "offset": 0})
	assertJournalPrivateFieldsAbsent(t, searchJSON)
	if search.Total < 1 || search.Candidates[0].ID != first.ID || len(search.Candidates[0].TeacherCourses) == 0 {
		t.Fatalf("search: %+v", search)
	}
	if after := journalDatabaseSnapshot(t, env.Runtime.DB.Ent); !bytes.Equal(before, after) {
		t.Fatal("matching requests changed database records")
	}

	// A warning-producing upload can be reviewed and excluded explicitly without
	// converting the original invalid cell into zero or changing the database.
	response, data = postJournal(t, env.Client, env.Server.URL, "journal.xlsx", journalWorkbook(t, true), teacher.ID, year, month)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("invalid attendance preview: %d %s", response.StatusCode, data)
	}
	if err := json.Unmarshal(data, &preview); err != nil {
		t.Fatal(err)
	}
	if preview.Matching.Summary.Ready || preview.Blocks[0].Students[0].AttendanceEntries[1].Hours != nil {
		t.Fatal("invalid attendance was confirmed")
	}
	request := journalmatch.Request{Preview: *preview.Preview, Decisions: journalmatch.Decisions{Blocks: []journalmatch.BlockDecision{{BlockKey: block.BlockKey, Students: []journalmatch.StudentDecision{{SourceRow: 2, Excluded: true, ExclusionReason: "Irrelevant row"}}}}}}
	matching, _ := journalReviewJSON[journalmatch.Result](t, env.Client, env.Server.URL+journalRematchPath, request)
	if !matching.Summary.Ready || matching.Summary.ExcludedStudents != 1 || matching.Blocks[0].LessonType != preview.Blocks[0].LessonType {
		t.Fatalf("explicit exclusion: %+v", matching)
	}
	if after := journalDatabaseSnapshot(t, env.Runtime.DB.Ent); !bytes.Equal(before, after) {
		t.Fatal("warning review changed database records")
	}
}

func TestJournalMatchingEndpointsAuthorizationAndValidation(t *testing.T) {
	env := newTestServer(t)
	defer env.Close()
	teacher := postJSON[backend.TeacherDTO](t, env.Client, env.Server.URL, "/api/teachers", map[string]any{"fullName": "Synthetic Teacher"})
	postJSON[backend.UserDTO](t, env.Client, env.Server.URL, "/api/users", map[string]any{"username": "matching-staff", "password": "staff-pass-123", "role": "staff"})
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	staff := &http.Client{Jar: jar}
	postJSON[backend.SessionDTO](t, staff, env.Server.URL, "/api/auth/login", map[string]any{"username": "matching-staff", "password": "staff-pass-123"})
	for _, path := range []string{journalRematchPath, journalSearchPath} {
		for _, tc := range []struct {
			client *http.Client
			status int
		}{{http.DefaultClient, http.StatusUnauthorized}, {staff, http.StatusForbidden}, {env.Client, http.StatusBadRequest}} {
			response, data := rawRequest(t, tc.client, http.MethodPost, env.Server.URL+path, bytes.NewBufferString("{}"))
			if response.StatusCode != tc.status {
				t.Fatalf("%s: %d, want %d, body=%s", path, response.StatusCode, tc.status, data)
			}
		}
	}
	response, data := postJournal(t, env.Client, env.Server.URL, "journal.xlsx", journalWorkbook(t, false), teacher.ID, 2026, 9)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("upload: %d %s", response.StatusCode, data)
	}
	var preview journalmatch.Preview
	if err := json.Unmarshal(data, &preview); err != nil {
		t.Fatal(err)
	}
	request := journalmatch.Request{Preview: *preview.Preview, Decisions: journalmatch.Decisions{Blocks: []journalmatch.BlockDecision{{BlockKey: journalmatch.BlockKey{SourceSheet: "not present", SourceStartRow: 1}}}}}
	response, data = rawRequest(t, env.Client, http.MethodPost, env.Server.URL+journalRematchPath, bytes.NewReader(mustJSON(t, request)))
	if response.StatusCode != http.StatusBadRequest || !bytes.Contains(data, []byte("invalidReview")) {
		t.Fatalf("invalid block reference: %d %s", response.StatusCode, data)
	}
	response, data = rawRequest(t, env.Client, http.MethodPost, env.Server.URL+journalSearchPath, bytes.NewReader(mustJSON(t, map[string]any{"teacherId": 9999, "query": "Student", "offset": 0})))
	if response.StatusCode != http.StatusBadRequest || !bytes.Contains(data, []byte("invalidTeacher")) {
		t.Fatalf("invalid teacher search: %d %s", response.StatusCode, data)
	}
}
