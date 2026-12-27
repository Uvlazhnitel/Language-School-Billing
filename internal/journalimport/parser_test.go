package journalimport

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"io"
	"regexp"
	"strings"
	"testing"

	"github.com/xuri/excelize/v2"
)

func workbook(t *testing.T, sheets map[string]map[string]any) *excelize.File {
	t.Helper()
	file := excelize.NewFile()
	t.Cleanup(func() { _ = file.Close() })
	for sheet, cells := range sheets {
		if sheet != "Sheet1" {
			if _, err := file.NewSheet(sheet); err != nil {
				t.Fatal(err)
			}
		}
		for address, value := range cells {
			var err error
			if formula, ok := value.(string); ok && strings.HasPrefix(formula, "=") {
				err = file.SetCellFormula(sheet, address, formula)
			} else {
				err = file.SetCellValue(sheet, address, value)
			}
			if err != nil {
				t.Fatal(err)
			}
		}
	}
	return file
}

func workbookBytes(t *testing.T, file *excelize.File) []byte {
	t.Helper()
	buffer, err := file.WriteToBuffer()
	if err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}

func previewWorkbook(t *testing.T, sheets map[string]map[string]any, year, month int) *Preview {
	t.Helper()
	data := workbookBytes(t, workbook(t, sheets))
	p, err := Parse(context.Background(), bytes.NewReader(data), Metadata{TeacherID: 7, Year: year, Month: month, SourceFilename: "test.xlsx"})
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestGroupAndIndividualJournals(t *testing.T) {
	p := previewWorkbook(t, map[string]map[string]any{
		"Sheet1": {
			"A2": "Grupa", "B2": 3.0, "D2": 6, "E2": 6, "G2": 10, "L2": "Kopā",
			"A3": "Sample One", "B3": 1.5, "D3": .25, "E3": .5, "G3": .75, "L3": "=999",
			"A4": "Sample Two", "B4": .75, "E4": 1.5, "L4": "=999",
			"K6": "Skolotāja stundas:", "L6": "=999", "O3": "Kopā skolotāja stundas:", "P3": "=L6+L13",
			"A9": "Grupa", "B9": 21, "L9": "Kopā",
			"A11": "Sample Three", "B11": .5, "L11": "=SUM(B11:K11)",
			"K13": "Skolotāja stundas:", "L13": "=L11",
		},
		"Other subject": {
			"A1": "Vārds:", "B1": 1, "C1": 30, "L1": "Kopā",
			"A2": "Sample Four", "B2": 1.5, "C2": .25, "L2": "=999", "N2": "Kopā ", "O2": "=L2",
			"A4": "Vārds:", "B4": 4, "L4": "Kopā", "A5": "Sample Five", "L5": "=SUM(B5:K5)",
		},
	}, 2026, 9)
	if p.TeacherID != 7 || p.Year != 2026 || p.Month != 9 || p.SourceFilename != "test.xlsx" {
		t.Fatalf("metadata = %+v", p.Metadata)
	}
	want := Summary{BlockCount: 4, GroupBlocks: 1, IndividualBlocks: 3, StudentRows: 5, StudentHours: 7.5, TeacherHours: 6.25}
	if p.Summary != want {
		t.Fatalf("summary = %+v, want %+v", p.Summary, want)
	}
	group := p.Blocks[0]
	if group.SourceSheet != "Sheet1" || group.SourceStartRow != 2 || group.LessonType != Group || len(group.Students) != 2 || group.TeacherHours != 4 {
		t.Fatalf("unexpected group: %+v", group)
	}
	if group.Students[0].TotalHours != 3 || group.Students[1].TotalHours != 2.25 {
		t.Fatalf("student totals = %+v", group.Students)
	}
	if len(group.LessonColumns) != 4 || group.LessonColumns[1] != (LessonColumn{Date: "2026-09-06", SourceColumn: 4}) || group.LessonColumns[2] != (LessonColumn{Date: "2026-09-06", SourceColumn: 5}) {
		t.Fatalf("lesson column coordinates = %+v", group.LessonColumns)
	}
	second := group.Students[1].AttendanceEntries
	if second[1].Hours == nil || *second[1].Hours != 0 || second[3].Hours == nil || *second[3].Hours != 0 {
		t.Fatalf("empty cells should be zero: %+v", second)
	}
	if p.Blocks[1].LessonType != Individual || p.Blocks[1].TeacherHours != .5 || p.Blocks[1].SourceStartRow != 9 {
		t.Fatalf("single-student group template should be individual: %+v", p.Blocks[1])
	}
	if p.Blocks[2].SourceSheet != "Other subject" || p.Blocks[2].LessonType != Individual || p.Blocks[2].TeacherHours != 1.75 {
		t.Fatalf("individual block = %+v", p.Blocks[2])
	}
	zero := p.Blocks[3]
	if zero.Students[0].TotalHours != 0 || zero.TeacherHours != 0 || zero.Provisional {
		t.Fatalf("named zero-attendance student = %+v", zero)
	}
}

func TestEmptyTemplatesAndNamedStudentWithoutDates(t *testing.T) {
	p := previewWorkbook(t, map[string]map[string]any{"Sheet1": {
		"A1": "Grupa", "L1": "Kopā", "L2": "=SUM(B2:K2)", "L3": "=SUM(B3:K3)", "K4": "Skolotāja stundas:", "L4": "=SUM(L2:L3)",
		"A6": "Vārds:", "L6": "Kopā", "L7": "=SUM(B7:K7)",
		"A9": "Vārds:", "L9": "Kopā", "A10": "No Attendance", "L10": "=SUM(B10:K10)",
	}}, 2026, 9)
	if len(p.Blocks) != 1 || p.Summary.StudentRows != 1 || p.Summary.StudentHours != 0 || p.Summary.TeacherHours != 0 || !p.Summary.Provisional {
		t.Fatalf("unexpected preview: %+v", p)
	}
	if !hasWarning(p.Blocks[0].Warnings, "noLessonDates", 9, 0) {
		t.Fatalf("expected warning for named block with no dates: %+v", p.Blocks[0].Warnings)
	}
	empty := previewWorkbook(t, map[string]map[string]any{"Sheet1": {"A1": "Grupa", "L1": "Kopā", "K4": "Skolotāja stundas:", "L4": "=SUM(L2:L3)"}}, 2026, 9)
	if len(empty.Blocks) != 0 || empty.Summary.Provisional {
		t.Fatalf("empty templates should return an empty preview: %+v", empty)
	}
}

func hasWarning(warnings []Warning, code string, row, col int) bool {
	for _, warning := range warnings {
		if warning.Code == code && warning.SourceRow == row && warning.SourceColumn == col {
			return true
		}
	}
	return false
}

func TestInvalidDatesAttendanceAndAmbiguousRows(t *testing.T) {
	p := previewWorkbook(t, map[string]map[string]any{
		"Sheet1": {
			"A1": "Grupa", "B1": 29, "C1": 28, "D1": "invalid", "E1": 2.5, "G1": 1, "H1": 2, "I1": 3, "J1": 4, "L1": "Kopā",
			"A2": "Sample Name", "B2": 1, "C2": .3, "D2": 2, "E2": -1, "F2": 1, "G2": 1.5, "H2": -1, "I2": "=1+1", "J2": true, "L2": "=999",
			"A3": " sample  name ", "C3": .75, "G3": .25, "L3": 15,
			"C4": .5, "F4": 2, "L4": "=SUM(B4:K4)", "M4": "other attendance?",
			"K5": "Skolotāja stundas:", "L5": "=999",
		},
		"Unrecognized": {"C2": "unidentified data", "N3": "Kopā", "O3": "=L2"},
	}, 2025, 2)
	block := p.Blocks[0]
	if block.LessonType != Individual || len(block.Students) != 2 || !block.Provisional || !p.Summary.Provisional {
		t.Fatalf("ambiguous block not preserved: %+v", block)
	}
	if p.Summary.TeacherHours != 2.25 || p.Summary.StudentHours != 2.5 {
		t.Fatalf("invalid values contributed to totals: %+v", p.Summary)
	}
	for _, col := range []int{2, 4, 5} {
		if !hasWarning(block.Warnings, "invalidDate", 1, col) {
			t.Errorf("missing invalid date at column %d", col)
		}
	}
	for _, col := range []int{3, 5, 8, 9, 10} {
		if !hasWarning(block.Students[0].Warnings, "invalidAttendance", 2, col) {
			t.Errorf("missing invalid attendance at column %d", col)
		}
	}
	for _, col := range []int{2, 4, 5, 6} {
		if !hasWarning(block.Students[0].Warnings, "attendanceWithoutDate", 2, col) {
			t.Errorf("missing attendance without date at column %d", col)
		}
	}
	if block.Students[0].AttendanceEntries[0].Hours != nil || !hasWarning(block.Students[1].Warnings, "duplicateName", 3, 1) || !hasWarning(block.Students[1].Warnings, "inconsistentTotal", 3, 12) {
		t.Fatalf("invalid or duplicate data was not flagged: %+v", block.Students)
	}
	if !hasWarning(block.Warnings, "missingName", 4, 3) || !hasWarning(block.Warnings, "attendanceWithoutDate", 4, 6) || !hasWarning(block.Warnings, "unexpectedCell", 4, 13) {
		t.Fatalf("orphaned data was not flagged: %+v", block.Warnings)
	}
	if !hasWarning(p.Warnings, "unexpectedCell", 2, 3) || !hasWarning(p.Warnings, "unexpectedCell", 3, 15) {
		t.Fatalf("unsupported sheet data was not flagged: %+v", p.Warnings)
	}
}

func TestOrphanOnlyBlockAndManualFooter(t *testing.T) {
	p := previewWorkbook(t, map[string]map[string]any{"Sheet1": {
		"A1": "Grupa", "B1": 3, "L1": "Kopā", "B2": 1.5, "K3": "Skolotāja stundas:", "L3": "=L2",
		"A6": "Grupa", "L6": "Kopā", "B6": 7, "A7": 123, "B7": .75, "K8": "Skolotāja stundas:", "L8": 4,
	}}, 2026, 9)
	if p.Summary.BlockCount != 2 || p.Summary.StudentRows != 0 || p.Summary.TeacherHours != 0 || !p.Summary.Provisional {
		t.Fatalf("orphaned blocks should remain visible: %+v", p)
	}
	if p.Blocks[0].LessonType != Unknown || !hasWarning(p.Blocks[0].Warnings, "missingName", 2, 2) || !hasWarning(p.Blocks[1].Warnings, "inconsistentTotal", 8, 12) || !hasWarning(p.Blocks[1].Warnings, "invalidName", 7, 1) || !hasWarning(p.Blocks[1].Warnings, "missingName", 7, 2) {
		t.Fatalf("expected orphan warnings: %+v", p.Blocks)
	}
}

func TestValidLeapDay(t *testing.T) {
	p := previewWorkbook(t, map[string]map[string]any{"Sheet1": {"A1": "Vārds:", "B1": 29.0, "L1": "Kopā", "A2": "Sample Student", "B2": .25}}, 2024, 2)
	if p.Summary.Provisional || p.Blocks[0].LessonColumns[0].Date != "2024-02-29" {
		t.Fatalf("leap day not parsed: %+v", p)
	}
}

func TestInvalidWorkbookAndLimits(t *testing.T) {
	unsupported := workbookBytes(t, workbook(t, map[string]map[string]any{"Sheet1": {"A1": "Unrelated"}}))
	tooWide := workbookBytes(t, workbook(t, map[string]map[string]any{"Sheet1": {"JW1": 1}}))
	tooTall := workbookBytes(t, workbook(t, map[string]map[string]any{"Sheet1": {"A10001": 1}}))
	for _, tc := range []struct {
		name, filename string
		data           []byte
		want           error
	}{
		{"corrupt", "test.xlsx", []byte("not a workbook"), ErrInvalidWorkbook},
		{"unsupported", "test.xlsx", unsupported, ErrUnsupportedStructure},
		{"invalid type", "test.xlsm", unsupported, ErrInvalidFileType},
		{"too large", "test.xlsx", make([]byte, MaxFileBytes+1), ErrLimitExceeded},
		{"too wide", "test.xlsx", tooWide, ErrLimitExceeded},
		{"too tall", "test.xlsx", tooTall, ErrLimitExceeded},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := Parse(context.Background(), bytes.NewReader(tc.data), Metadata{Year: 2026, Month: 9, SourceFilename: tc.filename})
			if !errors.Is(err, tc.want) {
				t.Fatalf("error = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestFormulaWithCachedAttendanceIsExcluded(t *testing.T) {
	original := workbookBytes(t, workbook(t, map[string]map[string]any{"Sheet1": {
		"A1": "Vārds:", "B1": 1, "L1": "Kopā", "A2": "Synthetic Student", "B2": 1,
	}}))
	archive, err := zip.NewReader(bytes.NewReader(original), int64(len(original)))
	if err != nil {
		t.Fatal(err)
	}
	var modified bytes.Buffer
	writer := zip.NewWriter(&modified)
	for _, entry := range archive.File {
		reader, err := entry.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(reader)
		reader.Close()
		if err != nil {
			t.Fatal(err)
		}
		if entry.Name == "xl/worksheets/sheet1.xml" {
			pattern := regexp.MustCompile(`<c r="B2"[^>]*>.*?</c>`)
			if !pattern.Match(data) {
				t.Fatal("fixture cell not found")
			}
			data = pattern.ReplaceAllLiteral(data, []byte(`<c r="B2"><f t="dataTable" ref="B2"/><v>4</v></c>`))
		}
		part, err := writer.Create(entry.Name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := part.Write(data); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	preview, err := Parse(context.Background(), &modified, Metadata{Year: 2026, Month: 9, SourceFilename: "test.xlsx"})
	if err != nil {
		t.Fatal(err)
	}
	student := preview.Blocks[0].Students[0]
	if student.AttendanceEntries[0].Hours != nil || preview.Summary.StudentHours != 0 || !hasWarning(student.Warnings, "invalidAttendance", 2, 2) {
		t.Fatalf("cached formula result was treated as attendance: %+v", student)
	}
}
