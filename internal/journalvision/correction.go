package journalvision

import (
	"reflect"
	"strings"
	"unicode/utf8"

	"langschool/internal/journalimport"
)

func validStatus(status string) bool {
	return status == Readable || status == Blank || status == Unreadable || status == Ambiguous
}
func validText(value string, max int) bool {
	return utf8.ValidString(value) && utf8.RuneCountInString(value) <= max
}
func validReason(reason string) bool { return validText(reason, 1000) }
func validateExtraction(extraction Extraction) (Extraction, error) {
	if extraction.Blocks == nil || len(extraction.Blocks) > MaxBlocks {
		return Extraction{}, ErrInvalidResponse
	}
	seen := map[int]bool{}
	rows, cells := 0, 0
	for i := range extraction.Blocks {
		block := &extraction.Blocks[i]
		if block.ID <= 0 || block.ID > MaxID || seen[block.ID] || block.Excluded || block.Reason != "" || !validText(block.Label, 256) || block.Columns == nil || block.Rows == nil || len(block.Columns) > journalimport.MaxPhotoLessonColumns {
			return Extraction{}, ErrInvalidResponse
		}
		seen[block.ID] = true
		rows += len(block.Rows)
		cells += len(block.Rows) * len(block.Columns)
		if rows > MaxRows || cells > MaxCells {
			return Extraction{}, ErrInvalidResponse
		}
		if err := validateBlockValues(block, true); err != nil {
			return Extraction{}, ErrInvalidResponse
		}
	}
	return extraction, nil
}

func validateBlockValues(block *Block, provider bool) error {
	columns := map[int]bool{}
	for _, col := range block.Columns {
		if col.ID <= 0 || col.ID > MaxID || columns[col.ID] || !validStatus(col.Status) || !validText(col.RawDate, 64) || !validReason(col.Reason) || (provider && (col.Excluded || col.Reason != "")) {
			return ErrCorrection
		}
		columns[col.ID] = true
	}
	rows := map[int]bool{}
	for i := range block.Rows {
		row := &block.Rows[i]
		if row.ID <= 0 || row.ID > MaxID || rows[row.ID] || !validStatus(row.Status) || !validText(row.RawName, 512) || !validReason(row.Reason) || (provider && (row.Excluded || row.Removed || row.Reason != "")) {
			return ErrCorrection
		}
		if row.Cells == nil && provider {
			return ErrCorrection
		}
		rows[row.ID] = true
		values := map[int]Cell{}
		for _, cell := range row.Cells {
			if !columns[cell.ColumnID] || values[cell.ColumnID].ColumnID != 0 || !validStatus(cell.Status) || !validText(cell.RawValue, 64) {
				return ErrCorrection
			}
			values[cell.ColumnID] = cell
		}
		row.Cells = make([]Cell, 0, len(block.Columns))
		for _, col := range block.Columns {
			value, ok := values[col.ID]
			if !ok {
				value = Cell{ColumnID: col.ID, Status: Unreadable}
			}
			row.Cells = append(row.Cells, value)
		}
	}
	return nil
}

// reconcileIDs retains every known id, in its original relative order. Negative
// ids are temporary client additions and become unique server-owned ids.
func reconcileIDs(oldIDs, newIDs []int) (map[int]int, error) {
	expected := 0
	maximum := 0
	changes := map[int]int{}
	for _, id := range oldIDs {
		if id > maximum {
			maximum = id
		}
	}
	for _, id := range newIDs {
		if id == 0 || changes[id] != 0 {
			return nil, ErrCorrection
		}
		if id > 0 {
			if expected >= len(oldIDs) || id != oldIDs[expected] {
				return nil, ErrCorrection
			}
			changes[id] = id
			expected++
			continue
		}
		maximum++
		if maximum > MaxID {
			return nil, ErrCorrection
		}
		changes[id] = maximum
	}
	if expected != len(oldIDs) {
		return nil, ErrCorrection
	}
	return changes, nil
}

func blockIDs(items []Block) []int {
	ids := make([]int, 0, len(items))
	for _, item := range items {
		ids = append(ids, item.ID)
	}
	return ids
}
func columnIDs(items []Column) []int {
	ids := make([]int, 0, len(items))
	for _, item := range items {
		ids = append(ids, item.ID)
	}
	return ids
}
func rowIDs(items []Row) []int {
	ids := make([]int, 0, len(items))
	for _, item := range items {
		ids = append(ids, item.ID)
	}
	return ids
}

func reconcileBlocks(old, new []Block) ([]Block, error) {
	if new == nil || len(new) > MaxBlocks {
		return nil, ErrCorrection
	}
	ids, err := reconcileIDs(blockIDs(old), blockIDs(new))
	if err != nil {
		return nil, err
	}
	existing := map[int]Block{}
	for _, block := range old {
		existing[block.ID] = block
	}
	rows, cells := 0, 0
	for i := range new {
		block := &new[i]
		previous := existing[block.ID]
		block.ID = ids[block.ID]
		// Incompleteness reported by the provider remains part of the evidence.
		block.Incomplete = previous.Incomplete
		if !validText(block.Label, 256) || !validReason(block.Reason) || block.Columns == nil || block.Rows == nil || len(block.Columns) > journalimport.MaxPhotoLessonColumns {
			return nil, ErrCorrection
		}
		rows += len(block.Rows)
		cells += len(block.Rows) * len(block.Columns)
		if rows > MaxRows || cells > MaxCells {
			return nil, ErrCorrection
		}
		colIDs, err := reconcileIDs(columnIDs(previous.Columns), columnIDs(block.Columns))
		if err != nil {
			return nil, err
		}
		rowMap, err := reconcileIDs(rowIDs(previous.Rows), rowIDs(block.Rows))
		if err != nil {
			return nil, err
		}
		for j := range block.Columns {
			block.Columns[j].ID = colIDs[block.Columns[j].ID]
		}
		for j := range block.Rows {
			row := &block.Rows[j]
			row.ID = rowMap[row.ID]
			for k := range row.Cells {
				id, ok := colIDs[row.Cells[k].ColumnID]
				if !ok {
					return nil, ErrCorrection
				}
				row.Cells[k].ColumnID = id
			}
		}
		if err := validateBlockValues(block, false); err != nil {
			return nil, err
		}
	}
	return new, nil
}

func reconcilePage(old Page, edit PageEdit) (Page, bool, error) {
	if edit.Hash != old.Hash || !validReason(edit.Reason) {
		return old, false, ErrCorrection
	}
	if old.Status != "recognized" && len(edit.Blocks) > 0 {
		return old, false, ErrCorrection
	}
	blocks, err := reconcileBlocks(old.Blocks, edit.Blocks)
	if err != nil {
		return old, false, err
	}
	edit.Blocks = blocks
	edit.Reason = strings.TrimSpace(edit.Reason)
	changed := !reflect.DeepEqual(old.Blocks, edit.Blocks) || old.Excluded != edit.Excluded || old.Reason != edit.Reason
	if changed {
		edit.Confirmed = false
	}
	old.PageEdit = edit
	return old, changed, nil
}
