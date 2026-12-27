package journalimport

import (
	"strconv"
	"strings"
	"time"
)

// ParsePhotoDate accepts day-only headers or visible day/month[/year] dates.
// Dates must belong to the selected reporting period.
func ParsePhotoDate(raw string, year, month int) (string, bool) {
	if !ValidPeriod(year, month) {
		return "", false
	}
	raw = strings.TrimSpace(raw)
	if date, err := time.Parse("2006-01-02", raw); err == nil {
		if date.Year() == year && int(date.Month()) == month {
			return date.Format("2006-01-02"), true
		}
		return "", false
	}
	parts := strings.Split(strings.TrimSuffix(strings.ReplaceAll(raw, "/", "."), "."), ".")
	if len(parts) < 1 || len(parts) > 3 {
		return "", false
	}
	day, err := strconv.Atoi(strings.TrimSpace(parts[0]))
	if err != nil {
		return "", false
	}
	if len(parts) > 1 {
		m, err := strconv.Atoi(strings.TrimSpace(parts[1]))
		if err != nil || m != month {
			return "", false
		}
	}
	if len(parts) == 3 {
		y, err := strconv.Atoi(strings.TrimSpace(parts[2]))
		if err != nil {
			return "", false
		}
		if len(strings.TrimSpace(parts[2])) == 2 {
			if y != year%100 {
				return "", false
			}
		} else if y != year {
			return "", false
		}
	}
	return lessonDate(cell{value: strconv.Itoa(day)}, year, month)
}

// ParsePhotoHours normalizes decimal commas and uses the workbook's quarter-hour
// rules. The caller must distinguish actual blanks from unknown readings.
func ParsePhotoHours(raw string) (float64, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, false
	}
	return attendanceHours(cell{value: strings.ReplaceAll(raw, ",", ".")})
}

// RecalculateTotals derives financial evidence from entries, never source
// totals. Unknown entries remain unknown and mark the block provisional.
func (p *Preview) RecalculateTotals() {
	for i := range p.Blocks {
		block := &p.Blocks[i]
		for j := range block.Students {
			student := &block.Students[j]
			student.TotalHours = 0
			for _, entry := range student.AttendanceEntries {
				if entry.Hours == nil {
					block.Provisional = true
					continue
				}
				student.TotalHours += *entry.Hours
			}
		}
		block.TeacherHours = teacherHours(block.Students, len(block.LessonColumns))
	}
	p.Summary = Summary{}
	p.summarize()
}
