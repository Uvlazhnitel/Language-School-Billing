package journalvision

import (
	"fmt"
	"strings"

	"langschool/internal/journalimport"
)

func needsReason(excluded bool, reason string) bool {
	return excluded && strings.TrimSpace(reason) == ""
}
func sourceSheet(hash string) string { return "photo:" + hash }

func normalizeSession(session *Session) {
	preview := &journalimport.Preview{Metadata: session.Metadata, Blocks: []journalimport.Block{}, Warnings: []journalimport.Warning{}}
	allReady := true
	excludedData := false
	for i := range session.Pages {
		page := &session.Pages[i]
		page.Issues = []Issue{}
		page.Totals = []BlockTotal{}
		if page.Excluded {
			excludedData = true
			if needsReason(true, page.Reason) {
				page.Issues = append(page.Issues, Issue{Code: "exclusionReason"})
				allReady = false
			}
			continue
		}
		if page.Status != "recognized" {
			page.Issues = append(page.Issues, Issue{Code: "pageUnrecognized"})
			allReady = false
			continue
		}
		if len(page.Blocks) == 0 {
			page.Issues = append(page.Issues, Issue{Code: "noBlocks"})
		}
		for _, block := range page.Blocks {
			if block.Excluded {
				excludedData = true
				if needsReason(true, block.Reason) {
					page.Issues = append(page.Issues, Issue{Code: "exclusionReason", BlockID: block.ID})
				}
				continue
			}
			normalized, totals, issues, excluded := normalizeBlock(*page, block, session.Metadata)
			normalized.SourceLabel = fmt.Sprintf("%d. %s", i+1, page.Filename)
			excludedData = excludedData || excluded
			page.Totals = append(page.Totals, totals)
			page.Issues = append(page.Issues, issues...)
			if len(normalized.Students) > 0 {
				preview.Blocks = append(preview.Blocks, normalized)
			}
		}
		if !page.Confirmed {
			page.Issues = append(page.Issues, Issue{Code: "pageUnconfirmed"})
		}
		if len(page.Issues) > 0 {
			allReady = false
		}
	}
	overlaps, limited := findOverlaps(preview.Blocks)
	canonicalOverlapOrder(overlaps)
	session.Overlaps = overlaps
	if len(overlaps) > 0 && !session.OverlapsConfirmed {
		allReady = false
	}
	if limited {
		allReady = false
		for i := range session.Pages {
			if !session.Pages[i].Excluded {
				session.Pages[i].Issues = append(session.Pages[i].Issues, Issue{Code: "overlapLimit"})
				break
			}
		}
	}
	if len(preview.Blocks) == 0 {
		allReady = false
	}
	preview.RecalculateTotals()
	if excludedData {
		preview.Summary.Provisional = true
	}
	session.Ready = allReady
	if allReady {
		session.Preview = preview
	} else {
		session.Preview = nil
	}
}

func normalizeBlock(page Page, block Block, meta journalimport.Metadata) (journalimport.Block, BlockTotal, []Issue, bool) {
	result := journalimport.Block{SourceSheet: sourceSheet(page.Hash), SourceLabel: page.Filename, SourceStartRow: block.ID, LessonColumns: []journalimport.LessonColumn{}, Students: []journalimport.Student{}, Warnings: []journalimport.Warning{}, Provisional: block.Incomplete || page.Incomplete}
	total := BlockTotal{BlockID: block.ID, Rows: []RowTotal{}}
	issues := []Issue{}
	excluded := false
	addIssue := func(code string, row, col int) {
		issues = append(issues, Issue{Code: code, BlockID: block.ID, RowID: row, ColumnID: col})
	}
	for _, col := range block.Columns {
		if col.Excluded {
			excluded = true
			if needsReason(true, col.Reason) {
				addIssue("exclusionReason", 0, col.ID)
			}
			continue
		}
		date, ok := journalimport.ParsePhotoDate(col.RawDate, meta.Year, meta.Month)
		if col.Status != Readable || !ok {
			addIssue("invalidDate", 0, col.ID)
			continue
		}
		result.LessonColumns = append(result.LessonColumns, journalimport.LessonColumn{Date: date, SourceColumn: col.ID})
	}
	dates := map[int]string{}
	for _, col := range result.LessonColumns {
		dates[col.SourceColumn] = col.Date
	}
	if len(result.LessonColumns) == 0 {
		addIssue("noDates", 0, 0)
	}
	if len(block.Rows) == 0 {
		addIssue("noRows", 0, 0)
	}
	maxima := map[int]float64{}
	for _, row := range block.Rows {
		if !row.Removed {
			result.ListedStudentCount++
		}
		if row.Excluded || row.Removed {
			excluded = true
			if needsReason(true, row.Reason) {
				addIssue("exclusionReason", row.ID, 0)
			}
			continue
		}
		rowTotal := RowTotal{RowID: row.ID, Complete: true}
		student := journalimport.Student{RawName: strings.TrimSpace(row.RawName), SourceRow: row.ID, AttendanceEntries: []journalimport.AttendanceEntry{}, Warnings: []journalimport.Warning{}}
		if row.Status != Readable || student.RawName == "" {
			addIssue("invalidName", row.ID, 0)
			rowTotal.Complete = false
		}
		for _, cell := range row.Cells {
			date, ok := dates[cell.ColumnID]
			if !ok {
				continue
			}
			entry := journalimport.AttendanceEntry{Date: date, SourceColumn: cell.ColumnID}
			hours := 0.0
			valid := false
			switch cell.Status {
			case Blank:
				valid = strings.TrimSpace(cell.RawValue) == ""
			case Readable:
				hours, valid = journalimport.ParsePhotoHours(cell.RawValue)
			}
			if !valid {
				code := "unreadableCell"
				if cell.Status == Readable || cell.Status == Blank {
					code = "invalidHours"
				}
				addIssue(code, row.ID, cell.ColumnID)
				rowTotal.Complete = false
			} else {
				entry.Hours = &hours
				rowTotal.Hours += hours
				if hours > maxima[cell.ColumnID] {
					maxima[cell.ColumnID] = hours
				}
			}
			student.AttendanceEntries = append(student.AttendanceEntries, entry)
		}
		student.TotalHours = rowTotal.Hours
		total.Rows = append(total.Rows, rowTotal)
		result.Students = append(result.Students, student)
	}
	switch {
	case result.ListedStudentCount == 1:
		result.LessonType = journalimport.Individual
	case result.ListedStudentCount >= 2:
		result.LessonType = journalimport.Group
	default:
		result.LessonType = journalimport.Unknown
	}
	total.LessonType = result.LessonType
	for _, hours := range maxima {
		total.TeacherHours += hours
	}
	result.TeacherHours = total.TeacherHours
	result.Provisional = result.Provisional || excluded || len(issues) > 0
	return result, total, issues, excluded
}

// A potential overlap is two separate source blocks containing a common
// listed name and lesson date. It is advisory evidence requiring a decision,
// never a reason to automatically merge or delete source entries.
func findOverlaps(blocks []journalimport.Block) ([]Overlap, bool) {
	result := []Overlap{}
	type ref struct {
		sheet string
		id    int
	}
	byNameDate := map[string]map[ref]bool{}
	seen := map[string]bool{}
	for _, block := range blocks {
		current := ref{block.SourceSheet, block.SourceStartRow}
		for _, student := range block.Students {
			name := strings.ToLower(strings.Join(strings.Fields(student.RawName), " "))
			if name == "" {
				continue
			}
			for _, entry := range student.AttendanceEntries {
				key := name + "\x00" + entry.Date
				previous := byNameDate[key]
				if previous == nil {
					previous = map[ref]bool{}
					byNameDate[key] = previous
				}
				for other := range previous {
					if other == current {
						continue
					}
					unique := fmt.Sprintf("%s:%d|%s:%d", other.sheet, other.id, current.sheet, current.id)
					if seen[unique] {
						continue
					}
					seen[unique] = true
					if len(result) >= 1000 {
						return result, true
					}
					result = append(result, Overlap{FirstHash: strings.TrimPrefix(other.sheet, "photo:"), FirstBlock: other.id, SecondHash: strings.TrimPrefix(current.sheet, "photo:"), SecondBlock: current.id})
				}
				previous[current] = true
			}
		}
	}
	return result, false
}
