package teacherhours

import (
	"encoding/json"
	"strings"

	"langschool/internal/journalapply"
	"langschool/internal/journalimport"
	"langschool/internal/journalvision"
)

// Only the previously reviewed recognition is used. Retained raw cells can
// explain billing exclusions without making another recognition request.
func supplementPhoto(result *sourceEvidence, plan journalapply.Plan, year, month int) {
	var evidence struct {
		Pages []journalvision.Page `json:"pages"`
	}
	root := Location{ImportID: result.source.ImportID}
	if plan.PhotoSource == nil || json.Unmarshal(plan.PhotoSource.Evidence, &evidence) != nil || len(evidence.Pages) == 0 {
		result.issues = append(result.issues, issueAt(root, "photoEvidenceUnavailable", false))
		return
	}
	for _, page := range evidence.Pages {
		loc := Location{ImportID: root.ImportID, SourceSheet: "photo:" + page.Hash, SourceLabel: page.Filename}
		if page.Excluded || page.Status != "recognized" || !page.Confirmed {
			issue := issueAt(loc, "photoExcludedPage", false)
			issue.OriginalReason = strings.TrimSpace(page.Reason + " " + page.ErrorCode)
			result.issues = append(result.issues, issue)
			continue
		}
		if page.Incomplete {
			result.issues = append(result.issues, issueAt(loc, "photoIncomplete", false))
		}
		for _, raw := range page.Blocks {
			blockLoc := loc
			blockLoc.Block = raw.ID
			var block *evidenceBlock
			for i := range result.blocks {
				candidate := &result.blocks[i]
				if candidate.location.SourceSheet == loc.SourceSheet && candidate.location.Block == raw.ID {
					block = candidate
					break
				}
			}
			if block == nil {
				listed := 0
				for _, row := range raw.Rows {
					if !row.Removed {
						listed++
					}
				}
				typ := journalimport.Unknown
				if listed == 1 {
					typ = journalimport.Individual
				} else if listed > 1 {
					typ = journalimport.Group
				}
				issue := issueAt(blockLoc, "photoExcludedBlock", typ != journalimport.Unknown)
				issue.OriginalReason = raw.Reason
				result.blocks = append(result.blocks, evidenceBlock{location: blockLoc, lessonType: typ, issue: &issue})
				block = &result.blocks[len(result.blocks)-1]
			}
			if raw.Incomplete && !page.Incomplete {
				result.issues = append(result.issues, issueAt(blockLoc, "photoIncomplete", false))
			}
			addPhotoCells(block, raw, year, month)
		}
	}
}

func addPhotoCells(block *evidenceBlock, raw journalvision.Block, year, month int) {
	for _, col := range raw.Columns {
		found := false
		for _, known := range block.columns {
			if known.id == col.ID {
				found = true
				break
			}
		}
		if found {
			continue
		}
		date, ok := journalimport.ParsePhotoDate(col.RawDate, year, month)
		loc := block.location
		loc.Column = col.ID
		item := evidenceColumn{id: col.ID, date: date}
		if !ok || col.Status != journalvision.Readable || col.Excluded {
			issue := issueAt(loc, "photoExcludedColumn", ok && col.Status == journalvision.Readable)
			issue.OriginalReason = strings.TrimSpace(col.RawDate + " " + col.Reason)
			item.issue = &issue
		}
		block.columns = append(block.columns, item)
	}
	for _, rawRow := range raw.Rows {
		var row *evidenceRow
		for i := range block.rows {
			if block.rows[i].id == rawRow.ID {
				row = &block.rows[i]
				break
			}
		}
		if row == nil {
			loc := block.location
			loc.Row = rawRow.ID
			item := evidenceRow{id: rawRow.ID, name: strings.TrimSpace(rawRow.RawName), cells: map[int]evidenceCell{}}
			if rawRow.Excluded || rawRow.Removed || rawRow.Status != journalvision.Readable || item.name == "" {
				issue := issueAt(loc, "photoExcludedRow", !rawRow.Removed && rawRow.Status == journalvision.Readable && item.name != "")
				issue.StudentName, issue.OriginalReason = item.name, rawRow.Reason
				item.issue = &issue
			}
			block.rows = append(block.rows, item)
			row = &block.rows[len(block.rows)-1]
		}
		for _, cell := range rawRow.Cells {
			if _, present := row.cells[cell.ColumnID]; present {
				continue
			}
			value := evidenceCell{raw: cell.RawValue}
			switch cell.Status {
			case journalvision.Blank:
				if strings.TrimSpace(cell.RawValue) == "" {
					zero := int64(0)
					value.quarters = &zero
				}
			case journalvision.Readable:
				if hours, ok := journalimport.ParsePhotoHours(cell.RawValue); ok {
					value.quarters = quarters(&hours)
				}
			}
			row.cells[cell.ColumnID] = value
		}
		if row.issue != nil {
			row.issue.Values = rowValues(block.columns, *row)
		}
	}
}
