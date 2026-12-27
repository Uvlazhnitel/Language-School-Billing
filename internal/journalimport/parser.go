package journalimport

import (
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"

	"langschool/internal/validation"
)

const (
	firstLessonColumn = 2  // B
	lastLessonColumn  = 11 // K
	totalColumn       = 12 // L
)

func label(c cell) string {
	if c.isFormula() {
		return ""
	}
	return strings.TrimSpace(strings.TrimSuffix(strings.ToLower(strings.TrimSpace(c.value)), ":"))
}

func isHeader(r row) bool {
	return label(r.at(1)) == "grupa" || label(r.at(1)) == "vārds"
}

func footerColumn(r row) int {
	for col := 1; col <= lastLessonColumn; col++ {
		if label(r.at(col)) == "skolotāja stundas" {
			return col
		}
	}
	return 0
}

var worksheetTotalFormula = regexp.MustCompile(`(?i)^=?\s*(?:SUM\(\s*\$?L\$?\d+(?:\s*[:,;]\s*\$?L\$?\d+)*\s*\)|\$?L\$?\d+(?:\s*\+\s*\$?L\$?\d+)*)\s*$`)

// The journal worksheet totals are labeled formulas referencing column L.
// Recognize those pairs without evaluating formulas or trusting their caches.
func isSheetSummaryCell(r row, col int) bool {
	isSummaryLabel := func(c cell) bool {
		return label(c) == "kopā" || label(c) == "kopā skolotāja stundas"
	}
	isSummaryFormula := func(c cell) bool {
		return c.isFormula() && worksheetTotalFormula.MatchString(c.formula)
	}
	return (col > totalColumn && isSummaryLabel(r.at(col)) && isSummaryFormula(r.at(col+1))) ||
		(col > totalColumn+1 && isSummaryFormula(r.at(col)) && isSummaryLabel(r.at(col-1)))
}

func parseSheet(sheet string, rows []row, year, month int) ([]Block, []Warning, int) {
	blocks, warnings := []Block{}, []Warning{}
	headers := 0
	for start := 0; start < len(rows); {
		if !isHeader(rows[start]) {
			warnings = append(warnings, unexpectedCells(sheet, start+1, rows[start], 1)...)
			start++
			continue
		}
		end := start + 1
		for end < len(rows) && !isHeader(rows[end]) {
			end++
		}
		if block, keep := parseBlock(sheet, start, rows[start:end], year, month); keep {
			headers++
			blocks = append(blocks, block)
		} else if label(rows[start].at(totalColumn)) == "kopā" {
			headers++
		}
		start = end
	}
	if headers == 0 {
		// A summary-like formula on an unrecognized worksheet might refer to
		// attendance that the parser does not understand. Surface all its data.
		warnings = []Warning{}
		for i, r := range rows {
			for j, data := range r {
				if data.present() {
					warnings = append(warnings, coordinateWarning("unexpectedCell", sheet, i+1, j+1, data))
				}
			}
		}
	}
	return blocks, warnings, headers
}

// Block boundaries are based on headers and the group footer, not a row count.
func parseBlock(sheet string, start int, rows []row, year, month int) (Block, bool) {
	block := Block{
		SourceSheet: sheet, SourceStartRow: start + 1, LessonType: Unknown,
		LessonColumns: []LessonColumn{}, Students: []Student{}, Warnings: []Warning{},
	}
	header := rows[0]
	groupTemplate := label(header.at(1)) == "grupa"
	if label(header.at(totalColumn)) != "kopā" {
		block.Warnings = append(block.Warnings, coordinateWarning("missingTotalHeader", sheet, start+1, totalColumn, header.at(totalColumn)))
	}
	for col := firstLessonColumn; col <= lastLessonColumn; col++ {
		data := header.at(col)
		if !data.present() {
			continue
		}
		date, ok := lessonDate(data, year, month)
		if !ok {
			block.Warnings = append(block.Warnings, coordinateWarning("invalidDate", sheet, start+1, col, data))
			continue
		}
		block.LessonColumns = append(block.LessonColumns, LessonColumn{Date: date, SourceColumn: col})
	}
	headerIssues := unexpectedCells(sheet, start+1, header, totalColumn+1)
	block.Warnings = append(block.Warnings, headerIssues...)
	// Template-only structural warnings are discarded with truly empty blocks.
	hasData := len(headerIssues) > 0
	seen := map[string]bool{}
	footerIndex, footerCol := -1, 0
	for i := 1; i < len(rows); i++ {
		r := rows[i]
		rowNum := start + i + 1
		if footerIndex >= 0 {
			issues := unexpectedCells(sheet, rowNum, r, 1)
			block.Warnings = append(block.Warnings, issues...)
			hasData = hasData || len(issues) > 0
			continue
		}
		if groupTemplate {
			if col := footerColumn(r); col != 0 {
				footerIndex, footerCol = i, col
				continue
			}
		}
		issues := unexpectedCells(sheet, rowNum, r, totalColumn+1)
		block.Warnings = append(block.Warnings, issues...)
		hasData = hasData || len(issues) > 0
		name := r.at(1)
		if !validStudentName(name) {
			issues := unnamedRowWarnings(sheet, rowNum, r, block.LessonColumns)
			block.Warnings = append(block.Warnings, issues...)
			hasData = hasData || len(issues) > 0
			continue
		}
		hasData = true
		student := parseStudent(sheet, rowNum, r, block.LessonColumns)
		key := strings.ToLower(strings.Join(strings.Fields(student.RawName), " "))
		if seen[key] {
			student.Warnings = append(student.Warnings, coordinateWarning("duplicateName", sheet, rowNum, 1, name))
		}
		seen[key] = true
		block.Students = append(block.Students, student)
	}
	block.TeacherHours = teacherHours(block.Students, len(block.LessonColumns))
	if footerIndex >= 0 {
		footer := rows[footerIndex]
		rowNum := start + footerIndex + 1
		for col := 1; col <= len(footer); col++ {
			data := footer.at(col)
			if col == footerCol || isSheetSummaryCell(footer, col) || !data.present() {
				continue
			}
			if col == totalColumn {
				issues := totalWarnings(sheet, rowNum, data, block.TeacherHours)
				block.Warnings = append(block.Warnings, issues...)
				hasData = hasData || len(issues) > 0
			} else {
				block.Warnings = append(block.Warnings, coordinateWarning("unexpectedCell", sheet, rowNum, col, data))
				hasData = true
			}
		}
	}
	if !hasData {
		return Block{}, false
	}

	switch len(seen) {
	case 0:
		block.Warnings = append(block.Warnings, coordinateWarning("noStudents", sheet, start+1, 1, cell{}))
	case 1:
		block.LessonType = Individual
	default:
		block.LessonType = Group
	}
	if len(block.LessonColumns) == 0 {
		block.Warnings = append(block.Warnings, coordinateWarning("noLessonDates", sheet, start+1, 0, cell{}))
	}
	if groupTemplate && footerIndex < 0 {
		block.Warnings = append(block.Warnings, coordinateWarning("missingFooter", sheet, start+1, 0, cell{}))
	}
	if !groupTemplate && (len(block.Students) > 1 || (len(block.Students) == 1 && block.Students[0].SourceRow != start+2)) {
		block.Warnings = append(block.Warnings, coordinateWarning("unexpectedIndividualRows", sheet, start+1, 0, cell{}))
	}
	block.Provisional = len(block.Warnings) > 0
	for _, student := range block.Students {
		if len(student.Warnings) > 0 {
			block.Provisional = true
		}
	}
	return block, true
}

func lessonDate(data cell, year, month int) (string, bool) {
	day, ok := numericValue(data)
	if !ok || day < 1 || day > 31 || math.Trunc(day) != day {
		return "", false
	}
	date := time.Date(year, time.Month(month), int(day), 0, 0, 0, 0, time.UTC)
	if int(date.Month()) != month {
		return "", false
	}
	return date.Format("2006-01-02"), true
}

func validStudentName(data cell) bool {
	if !data.present() || data.isFormula() {
		return false
	}
	switch data.kind {
	case "s", "inlineStr":
		return true
	case "":
		// Some writers omit the type on text cells. A raw numeric value
		// still cannot identify a student.
		_, err := strconv.ParseFloat(strings.TrimSpace(data.value), 64)
		return err != nil
	default:
		return false
	}
}

func numericValue(data cell) (float64, bool) {
	if data.isFormula() {
		return 0, false
	}
	switch data.kind {
	case "", "n", "s", "inlineStr":
	default:
		return 0, false
	}
	raw := strings.TrimSpace(data.value)
	if strings.ContainsAny(raw, "xXpP_") {
		return 0, false
	}
	value, err := strconv.ParseFloat(raw, 64)
	return value, err == nil && !math.IsNaN(value) && !math.IsInf(value, 0)
}

func attendanceHours(data cell) (float64, bool) {
	if !data.present() {
		return 0, true
	}
	hours, ok := numericValue(data)
	return hours, ok && validation.ValidateQuarterHours(hours) == nil
}

func parseStudent(sheet string, rowNum int, r row, lessons []LessonColumn) Student {
	student := Student{RawName: r.at(1).value, SourceRow: rowNum, AttendanceEntries: []AttendanceEntry{}, Warnings: []Warning{}}
	for _, lesson := range lessons {
		data := r.at(lesson.SourceColumn)
		entry := AttendanceEntry{Date: lesson.Date, SourceColumn: lesson.SourceColumn}
		if hours, ok := attendanceHours(data); ok {
			entry.Hours = &hours
			student.TotalHours += hours
		} else {
			student.Warnings = append(student.Warnings, coordinateWarning("invalidAttendance", sheet, rowNum, lesson.SourceColumn, data))
		}
		student.AttendanceEntries = append(student.AttendanceEntries, entry)
	}
	student.Warnings = append(student.Warnings, orphanDateWarnings(sheet, rowNum, r, lessons)...)
	student.Warnings = append(student.Warnings, totalWarnings(sheet, rowNum, r.at(totalColumn), student.TotalHours)...)
	return student
}

func orphanDateWarnings(sheet string, rowNum int, r row, lessons []LessonColumn) []Warning {
	var warnings []Warning
	valid := [lastLessonColumn + 1]bool{}
	for _, lesson := range lessons {
		valid[lesson.SourceColumn] = true
	}
	for col := firstLessonColumn; col <= lastLessonColumn; col++ {
		data := r.at(col)
		if !valid[col] && data.present() {
			warnings = append(warnings, coordinateWarning("attendanceWithoutDate", sheet, rowNum, col, data))
			if _, ok := attendanceHours(data); !ok {
				warnings = append(warnings, coordinateWarning("invalidAttendance", sheet, rowNum, col, data))
			}
		}
	}
	return warnings
}

func unnamedRowWarnings(sheet string, rowNum int, r row, lessons []LessonColumn) []Warning {
	var warnings []Warning
	if r.at(1).present() {
		warnings = append(warnings, coordinateWarning("invalidName", sheet, rowNum, 1, r.at(1)))
	}
	for col := firstLessonColumn; col <= lastLessonColumn; col++ {
		if data := r.at(col); data.present() {
			warnings = append(warnings, coordinateWarning("missingName", sheet, rowNum, col, data))
			if _, ok := attendanceHours(data); !ok {
				warnings = append(warnings, coordinateWarning("invalidAttendance", sheet, rowNum, col, data))
			}
		}
	}
	// A manually-entered total with no students or underlying attendance is
	// potentially billable data. Formula totals in empty templates are expected.
	warnings = append(warnings, totalWarnings(sheet, rowNum, r.at(totalColumn), 0)...)
	for _, issue := range orphanDateWarnings(sheet, rowNum, r, lessons) {
		if issue.Code == "attendanceWithoutDate" {
			warnings = append(warnings, issue)
		}
	}
	return warnings
}

func totalWarnings(sheet string, rowNum int, data cell, total float64) []Warning {
	if !data.present() || data.isFormula() {
		return nil
	}
	if value, ok := attendanceHours(data); ok && value == total {
		return nil
	}
	return []Warning{coordinateWarning("inconsistentTotal", sheet, rowNum, totalColumn, data)}
}

func unexpectedCells(sheet string, rowNum int, r row, first int) []Warning {
	var warnings []Warning
	for col := first; col <= len(r); col++ {
		data := r.at(col)
		if data.present() && !isSheetSummaryCell(r, col) {
			warnings = append(warnings, coordinateWarning("unexpectedCell", sheet, rowNum, col, data))
		}
	}
	return warnings
}

func teacherHours(students []Student, lessons int) float64 {
	maxima := make([]float64, lessons)
	for _, student := range students {
		for i, entry := range student.AttendanceEntries {
			if entry.Hours != nil && *entry.Hours > maxima[i] {
				maxima[i] = *entry.Hours
			}
		}
	}
	var total float64
	for _, maximum := range maxima {
		total += maximum
	}
	return total
}

func (p *Preview) summarize() {
	p.Summary.BlockCount = len(p.Blocks)
	p.Summary.Provisional = len(p.Warnings) > 0
	for _, block := range p.Blocks {
		switch block.LessonType {
		case Group:
			p.Summary.GroupBlocks++
		case Individual:
			p.Summary.IndividualBlocks++
		}
		p.Summary.StudentRows += len(block.Students)
		p.Summary.TeacherHours += block.TeacherHours
		p.Summary.Provisional = p.Summary.Provisional || block.Provisional
		for _, student := range block.Students {
			p.Summary.StudentHours += student.TotalHours
		}
	}
}
