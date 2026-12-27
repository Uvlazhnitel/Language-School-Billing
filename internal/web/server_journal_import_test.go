package web

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"strconv"
	"testing"
	"time"

	"github.com/xuri/excelize/v2"
	"langschool/ent"
	"langschool/internal/backend"
	"langschool/internal/journalimport"
)

func journalWorkbook(t *testing.T, invalid bool) []byte {
	t.Helper()
	file := excelize.NewFile()
	defer file.Close()
	cells := map[string]any{"A1": "Grupa", "B1": 1, "C1": 2, "L1": "Kopā", "A2": "Synthetic Student", "B2": 1.5, "A3": "Synthetic Classmate", "B3": .75, "C3": .5, "K4": "Skolotāja stundas:"}
	if invalid {
		cells["C2"] = .23
	}
	for address, value := range cells {
		if err := file.SetCellValue("Sheet1", address, value); err != nil {
			t.Fatal(err)
		}
	}
	if err := file.SetCellFormula("Sheet1", "L4", "=999"); err != nil {
		t.Fatal(err)
	}
	data, err := file.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	return data.Bytes()
}

func postJournal(t *testing.T, client *http.Client, url, filename string, data []byte, teacherID, year, month int) (*http.Response, []byte) {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	for key, value := range map[string]int{"teacherId": teacherID, "year": year, "month": month} {
		if err := writer.WriteField(key, strconv.Itoa(value)); err != nil {
			t.Fatal(err)
		}
	}
	part, err := writer.CreateFormFile("file", filename)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	response, err := client.Post(url+"/api/attendance/import/preview", writer.FormDataContentType(), &body)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	result, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	return response, result
}

func journalDatabaseSnapshot(t *testing.T, client *ent.Client) []byte {
	t.Helper()
	ctx := context.Background()
	attendance, err := client.AttendanceMonth.Query().All(ctx)
	if err != nil {
		t.Fatal(err)
	}
	invoices, err := client.Invoice.Query().All(ctx)
	if err != nil {
		t.Fatal(err)
	}
	lines, err := client.InvoiceLine.Query().All(ctx)
	if err != nil {
		t.Fatal(err)
	}
	enrollments, err := client.Enrollment.Query().All(ctx)
	if err != nil {
		t.Fatal(err)
	}
	courses, err := client.Course.Query().All(ctx)
	if err != nil {
		t.Fatal(err)
	}
	students, err := client.Student.Query().All(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(attendance) == 0 || len(invoices) == 0 || len(lines) == 0 {
		t.Fatal("test must seed attendance, invoices and invoice lines")
	}
	return mustJSON(t, []any{attendance, invoices, lines, enrollments, courses, students})
}

func TestJournalImportPreviewReadOnly(t *testing.T) {
	env := newTestServer(t)
	defer env.Close()
	teacher := postJSON[backend.TeacherDTO](t, env.Client, env.Server.URL, "/api/teachers", map[string]any{"fullName": "Synthetic Teacher"})
	student := postJSON[backend.StudentDTO](t, env.Client, env.Server.URL, "/api/students", map[string]any{"fullName": "Synthetic Student"})
	course := postJSON[backend.CourseDTO](t, env.Client, env.Server.URL, "/api/courses", map[string]any{
		"name": "Synthetic Course", "teacherId": teacher.ID, "type": "group", "lessonPrice": 20, "subscriptionPrice": 80,
	})
	postJSON[backend.EnrollmentDTO](t, env.Client, env.Server.URL, "/api/enrollments", map[string]any{
		"studentId": student.ID, "courseId": course.ID, "billingMode": "per_lesson", "chargeMaterials": true,
	})
	now := time.Now()
	year, month := now.Year(), int(now.Month())
	putJSON[map[string]bool](t, env.Client, env.Server.URL, "/api/attendance", map[string]any{
		"studentId": student.ID, "courseId": course.ID, "year": year, "month": month, "hours": 3.25,
	})
	postJSON[map[string]any](t, env.Client, env.Server.URL, "/api/invoices/generate-drafts", map[string]any{"year": year, "month": month})
	before := journalDatabaseSnapshot(t, env.Runtime.DB.Ent)

	for _, invalid := range []bool{false, true} {
		response, data := postJournal(t, env.Client, env.Server.URL, "journal.xlsx", journalWorkbook(t, invalid), teacher.ID, year, month)
		if response.StatusCode != http.StatusOK || response.Header.Get("Cache-Control") != "no-store" {
			t.Fatalf("preview status %d, body %s", response.StatusCode, data)
		}
		var preview journalimport.Preview
		if err := json.Unmarshal(data, &preview); err != nil {
			t.Fatal(err)
		}
		if preview.TeacherID != teacher.ID || preview.Year != year || preview.Month != month || preview.SourceFilename != "journal.xlsx" || preview.Summary.BlockCount != 1 || preview.Summary.StudentHours != 2.75 || preview.Summary.TeacherHours != 2 || preview.Summary.Provisional != invalid {
			t.Fatalf("unexpected preview: %+v", preview)
		}
		if after := journalDatabaseSnapshot(t, env.Runtime.DB.Ent); !bytes.Equal(before, after) {
			t.Fatal("journal preview changed attendance, invoices, invoice lines, courses, enrollments or students")
		}
	}
}

func TestJournalImportPreviewAuthorizationAndValidation(t *testing.T) {
	env := newTestServer(t)
	defer env.Close()
	teacher := postJSON[backend.TeacherDTO](t, env.Client, env.Server.URL, "/api/teachers", map[string]any{"fullName": "Synthetic Teacher"})
	inactive, err := env.Runtime.DB.Ent.Teacher.Create().SetFullName("Inactive Teacher").SetIsActive(false).Save(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	admin := getJSON[backend.SessionDTO](t, env.Client, env.Server.URL, "/api/auth/session")
	if !admin.Capabilities[backend.CapabilityPreviewJournalImport] {
		t.Fatal("admin should have journal preview capability")
	}
	postJSON[backend.UserDTO](t, env.Client, env.Server.URL, "/api/users", map[string]any{
		"username": "journal-staff", "password": "staff-pass-123", "role": "staff",
	})
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	staff := &http.Client{Jar: jar}
	login := postJSON[backend.SessionDTO](t, staff, env.Server.URL, "/api/auth/login", map[string]any{"username": "journal-staff", "password": "staff-pass-123"})
	if login.Capabilities[backend.CapabilityPreviewJournalImport] {
		t.Fatal("staff must not have journal preview capability")
	}
	valid := journalWorkbook(t, false)
	for _, tc := range []struct {
		name                           string
		client                         *http.Client
		filename                       string
		data                           []byte
		teacherID, year, month, status int
		code                           string
	}{
		{"anonymous", http.DefaultClient, "journal.xlsx", valid, teacher.ID, 2026, 9, http.StatusUnauthorized, ""},
		{"staff", staff, "journal.xlsx", valid, teacher.ID, 2026, 9, http.StatusForbidden, ""},
		{"unknown teacher", env.Client, "journal.xlsx", valid, 9999, 2026, 9, http.StatusBadRequest, "invalidTeacher"},
		{"inactive teacher", env.Client, "journal.xlsx", valid, inactive.ID, 2026, 9, http.StatusBadRequest, "invalidTeacher"},
		{"invalid month", env.Client, "journal.xlsx", valid, teacher.ID, 2026, 13, http.StatusBadRequest, "invalidPeriod"},
		{"invalid year", env.Client, "journal.xlsx", valid, teacher.ID, 0, 9, http.StatusBadRequest, "invalidPeriod"},
		{"invalid extension", env.Client, "journal.xls", valid, teacher.ID, 2026, 9, http.StatusBadRequest, "invalidFileType"},
		{"invalid workbook", env.Client, "journal.xlsx", []byte("not XLSX"), teacher.ID, 2026, 9, http.StatusBadRequest, "invalidWorkbook"},
		{"too large", env.Client, "journal.xlsx", make([]byte, journalimport.MaxFileBytes+(128<<10)), teacher.ID, 2026, 9, http.StatusRequestEntityTooLarge, "limitExceeded"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			response, data := postJournal(t, tc.client, env.Server.URL, tc.filename, tc.data, tc.teacherID, tc.year, tc.month)
			if response.StatusCode != tc.status {
				t.Fatalf("status=%d, want %d, body=%s", response.StatusCode, tc.status, data)
			}
			var result map[string]string
			if err := json.Unmarshal(data, &result); err != nil {
				t.Fatal(err)
			}
			if result["error"] == "" || result["code"] != tc.code {
				t.Fatalf("unexpected error: %s", data)
			}
		})
	}
	blank := excelize.NewFile()
	defer blank.Close()
	data, err := blank.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	response, result := postJournal(t, env.Client, env.Server.URL, "unsupported.xlsx", data.Bytes(), teacher.ID, 2026, 9)
	if response.StatusCode != http.StatusBadRequest || !bytes.Contains(result, []byte("unsupportedStructure")) {
		t.Fatalf("unsupported workbook: %d %s", response.StatusCode, result)
	}
	response, err = env.Client.Post(env.Server.URL+"/api/attendance/import/preview", "application/json", bytes.NewReader([]byte("{}")))
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid multipart status = %d", response.StatusCode)
	}
}
