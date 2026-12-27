package journalimport

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/xml"
	"io"
	"path"
	"strconv"
	"strings"

	"github.com/xuri/excelize/v2"
)

const (
	maxExpandedBytes  = 64 << 20
	maxArchiveEntries = 1000
	maxSheets         = 50
	maxRows           = 10000
	maxColumns        = 256
	maxCells          = 200000
	maxCellText       = 4096
	maxWarnings       = 2000
	maxTextBytes      = 16 << 20
)

type cell struct {
	value      string
	formula    string
	hasFormula bool
	kind       string
}

func (c cell) isFormula() bool { return c.hasFormula || c.kind == "str" }
func (c cell) present() bool   { return strings.TrimSpace(c.value) != "" || c.isFormula() }
func (c cell) raw() string {
	if c.hasFormula {
		return "=" + strings.TrimPrefix(c.formula, "=")
	}
	return c.value
}

type row []cell

func (r row) at(column int) cell {
	if column < 1 || column > len(r) {
		return cell{}
	}
	return r[column-1]
}

// Parse reads an XLSX journal without evaluating formulas or persisting any data.
func Parse(ctx context.Context, input io.Reader, metadata Metadata) (*Preview, error) {
	if !ValidPeriod(metadata.Year, metadata.Month) {
		return nil, ErrInvalidPeriod
	}
	metadata.SourceFilename = path.Base(strings.ReplaceAll(metadata.SourceFilename, `\`, "/"))
	if !strings.EqualFold(path.Ext(metadata.SourceFilename), ".xlsx") {
		return nil, ErrInvalidFileType
	}
	data, err := io.ReadAll(io.LimitReader(input, MaxFileBytes+1))
	if err != nil {
		return nil, ErrInvalidWorkbook
	}
	if len(data) > MaxFileBytes {
		return nil, ErrLimitExceeded
	}
	layouts, err := checkArchive(ctx, data)
	if err != nil {
		return nil, err
	}
	file, err := excelize.OpenReader(bytes.NewReader(data), excelize.Options{
		RawCellValue: true, UnzipSizeLimit: maxExpandedBytes, UnzipXMLSizeLimit: 16 << 20,
	})
	if file != nil {
		defer file.Close()
	}
	if err != nil {
		return nil, ErrInvalidWorkbook
	}

	sheets := file.GetSheetList()
	if len(sheets) == 0 {
		return nil, ErrInvalidWorkbook
	}
	if len(sheets) > maxSheets {
		return nil, ErrLimitExceeded
	}
	preview := &Preview{Metadata: metadata, Blocks: []Block{}, Warnings: []Warning{}}
	textBytes, headerCount, warningCount := 0, 0, 0
	for _, sheet := range sheets {
		layout, ok := layouts[sheet]
		if !ok {
			return nil, ErrInvalidWorkbook
		}
		if !layout.worksheet {
			preview.Warnings = append(preview.Warnings, Warning{Code: "unsupportedSheet", SourceSheet: sheet})
			warningCount++
			continue
		}
		if err := readSheet(ctx, file, sheet, layout.rows, &textBytes); err != nil {
			return nil, err
		}
		blocks, warnings, headers := parseSheet(sheet, layout.rows, metadata.Year, metadata.Month)
		headerCount += headers
		preview.Blocks = append(preview.Blocks, blocks...)
		preview.Warnings = append(preview.Warnings, warnings...)
		warningCount += len(warnings)
		for _, block := range blocks {
			warningCount += len(block.Warnings)
			for _, student := range block.Students {
				warningCount += len(student.Warnings)
			}
		}
		if warningCount > maxWarnings {
			return nil, ErrLimitExceeded
		}
	}
	if headerCount == 0 {
		return nil, ErrUnsupportedStructure
	}
	preview.summarize()
	return preview, nil
}

type sheetLayout struct {
	worksheet bool
	rows      []row
}

type workbookSheets struct {
	Sheets []struct {
		Name string `xml:"name,attr"`
		ID   string `xml:"id,attr"`
	} `xml:"sheets>sheet"`
}

type workbookRelationships struct {
	Relationships []struct {
		ID     string `xml:"Id,attr"`
		Type   string `xml:"Type,attr"`
		Target string `xml:"Target,attr"`
		Mode   string `xml:"TargetMode,attr"`
	} `xml:"Relationship"`
}

// The archive preflight enforces actual worksheet coordinates before the XLSX
// library reads values. Retain the physical cell type and formula presence so
// even an empty/shared formula cannot be mistaken for its cached result.
func checkArchive(ctx context.Context, data []byte) (map[string]sheetLayout, error) {
	archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, ErrInvalidWorkbook
	}
	if len(archive.File) > maxArchiveEntries {
		return nil, ErrLimitExceeded
	}
	var expanded uint64
	entries := make(map[string]*zip.File, len(archive.File))
	for _, entry := range archive.File {
		if entry.UncompressedSize64 > maxExpandedBytes-expanded {
			return nil, ErrLimitExceeded
		}
		expanded += entry.UncompressedSize64
		name := strings.ToLower(entry.Name)
		if _, exists := entries[name]; exists {
			return nil, ErrInvalidWorkbook
		}
		if strings.Contains(name, "vbaproject") || strings.HasPrefix(name, "xl/macrosheet") {
			return nil, ErrInvalidFileType
		}
		entries[name] = entry
	}
	var contentTypes struct {
		Overrides []struct {
			ContentType string `xml:"ContentType,attr"`
		} `xml:"Override"`
	}
	if err := decodePart(entries["[content_types].xml"], &contentTypes); err != nil {
		return nil, err
	}
	for _, part := range contentTypes.Overrides {
		if strings.Contains(strings.ToLower(part.ContentType), "macroenabled") {
			return nil, ErrInvalidFileType
		}
	}
	var sheets workbookSheets
	var rels workbookRelationships
	if err := decodePart(entries["xl/workbook.xml"], &sheets); err != nil {
		return nil, err
	}
	if err := decodePart(entries["xl/_rels/workbook.xml.rels"], &rels); err != nil {
		return nil, err
	}
	if len(sheets.Sheets) == 0 {
		return nil, ErrInvalidWorkbook
	}
	if len(sheets.Sheets) > maxSheets {
		return nil, ErrLimitExceeded
	}
	sharedCount, err := sharedStringCount(entries["xl/sharedstrings.xml"])
	if err != nil {
		return nil, err
	}
	layouts := make(map[string]sheetLayout, len(sheets.Sheets))
	rowCount, cellCount := 0, 0
	for _, sheet := range sheets.Sheets {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if _, exists := layouts[sheet.Name]; exists || sheet.Name == "" {
			return nil, ErrInvalidWorkbook
		}
		found := false
		for _, rel := range rels.Relationships {
			if rel.ID != sheet.ID {
				continue
			}
			if found || rel.Mode == "External" {
				return nil, ErrInvalidWorkbook
			}
			found = true
			if !strings.HasSuffix(rel.Type, "/worksheet") {
				layouts[sheet.Name] = sheetLayout{}
				continue
			}
			target := path.Join("xl", rel.Target)
			if strings.HasPrefix(rel.Target, "/") {
				target = path.Clean(strings.TrimPrefix(rel.Target, "/"))
			}
			entry := entries[strings.ToLower(target)]
			if entry == nil {
				return nil, ErrInvalidWorkbook
			}
			rows, err := checkSheetXML(ctx, entry, sharedCount, &rowCount, &cellCount)
			if err != nil {
				return nil, err
			}
			layouts[sheet.Name] = sheetLayout{worksheet: true, rows: rows}
		}
		if !found {
			return nil, ErrInvalidWorkbook
		}
	}
	return layouts, nil
}

func decodePart(entry *zip.File, target any) error {
	if entry == nil {
		return ErrInvalidWorkbook
	}
	reader, err := entry.Open()
	if err != nil {
		return ErrInvalidWorkbook
	}
	defer reader.Close()
	if err := xml.NewDecoder(reader).Decode(target); err != nil {
		return ErrInvalidWorkbook
	}
	return nil
}

func sharedStringCount(entry *zip.File) (int, error) {
	if entry == nil {
		return 0, nil
	}
	reader, err := entry.Open()
	if err != nil {
		return 0, ErrInvalidWorkbook
	}
	defer reader.Close()
	decoder := xml.NewDecoder(reader)
	count := 0
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			return count, nil
		}
		if err != nil {
			return 0, ErrInvalidWorkbook
		}
		if start, ok := token.(xml.StartElement); ok && start.Name.Local == "si" {
			count++
			if count > maxCells {
				return 0, ErrLimitExceeded
			}
		}
	}
}

type xmlCell struct {
	Reference string  `xml:"r,attr"`
	Kind      string  `xml:"t,attr"`
	Formula   *string `xml:"f"`
	Value     string  `xml:"v"`
}

func checkSheetXML(ctx context.Context, entry *zip.File, sharedCount int, rowCount, cellCount *int) ([]row, error) {
	reader, err := entry.Open()
	if err != nil {
		return nil, ErrInvalidWorkbook
	}
	defer reader.Close()
	decoder := xml.NewDecoder(reader)
	rows := []row{}
	rowNum, colNum := 0, 0
	inSheetData, inRow := false, false
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			return rows, nil
		}
		if err != nil {
			return nil, ErrInvalidWorkbook
		}
		switch element := token.(type) {
		case xml.StartElement:
			switch element.Name.Local {
			case "sheetData":
				inSheetData = true
			case "row":
				if !inSheetData {
					continue
				}
				if err := ctx.Err(); err != nil {
					return nil, err
				}
				next := rowNum + 1
				for _, attr := range element.Attr {
					if attr.Name.Local == "r" {
						next, err = strconv.Atoi(attr.Value)
						if err != nil || next <= rowNum {
							return nil, ErrInvalidWorkbook
						}
					}
				}
				if next > maxRows || *rowCount > maxRows-(next-rowNum) {
					return nil, ErrLimitExceeded
				}
				*rowCount += next - rowNum
				rows = append(rows, make([]row, next-rowNum)...)
				rowNum, colNum, inRow = next, 0, true
			case "c":
				if !inRow {
					continue
				}
				var physical xmlCell
				if err := decoder.DecodeElement(&physical, &element); err != nil {
					return nil, ErrInvalidWorkbook
				}
				next := colNum + 1
				if physical.Reference != "" {
					var cellRow int
					next, cellRow, err = excelize.CellNameToCoordinates(physical.Reference)
					if err != nil || cellRow != rowNum || next <= colNum {
						return nil, ErrInvalidWorkbook
					}
				}
				if next > maxColumns || *cellCount > maxCells-(next-colNum) {
					return nil, ErrLimitExceeded
				}
				*cellCount += next - colNum
				if physical.Kind == "s" && physical.Value != "" {
					index, err := strconv.Atoi(physical.Value)
					if err != nil || index < 0 || index >= sharedCount {
						return nil, ErrInvalidWorkbook
					}
				}
				data := cell{kind: physical.Kind}
				if physical.Formula != nil {
					data.hasFormula = true
					data.formula = *physical.Formula
				}
				if len(data.formula) > maxCellText || len(physical.Value) > maxCellText {
					return nil, ErrLimitExceeded
				}
				rows[rowNum-1] = append(rows[rowNum-1], make(row, next-colNum)...)
				rows[rowNum-1][next-1] = data
				colNum = next
			}
		case xml.EndElement:
			if element.Name.Local == "row" {
				inRow = false
			} else if element.Name.Local == "sheetData" {
				inSheetData = false
			}
		}
	}
}

// The library resolves shared strings and reads each raw value. Overlay them
// on the checked physical layout, which preserves sparse coordinates, merged
// cell positions and formulas independently of cached values.
func readSheet(ctx context.Context, file *excelize.File, sheet string, rows []row, textBytes *int) error {
	iterator, err := file.Rows(sheet)
	if err != nil {
		return ErrInvalidWorkbook
	}
	defer iterator.Close()
	rowIndex := 0
	for iterator.Next() {
		if err := ctx.Err(); err != nil {
			return err
		}
		values, err := iterator.Columns()
		if err != nil || rowIndex >= len(rows) || len(values) > len(rows[rowIndex]) {
			return ErrInvalidWorkbook
		}
		cells := rows[rowIndex]
		for i, value := range values {
			*textBytes += len(value) + len(cells[i].formula)
			if len(value) > maxCellText || *textBytes > maxTextBytes {
				return ErrLimitExceeded
			}
			cells[i].value = value
		}
		rowIndex++
	}
	if iterator.Error() != nil || rowIndex != len(rows) {
		return ErrInvalidWorkbook
	}
	return nil
}

func coordinateWarning(code, sheet string, row, column int, data cell) Warning {
	return Warning{Code: code, SourceSheet: sheet, SourceRow: row, SourceColumn: column, RawValue: data.raw()}
}
