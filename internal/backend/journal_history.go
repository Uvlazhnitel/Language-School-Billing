package backend

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"time"

	"langschool/ent"
	"langschool/internal/journalapply"
	"langschool/internal/journalimport"
	"langschool/internal/journalmatch"
	"langschool/internal/journalvision"
)

// History is a projection of durable journal records. In particular it never
// returns raw plans, recognition sessions, provider responses or source bytes.
type JournalHistoryFilter struct {
	Year, Month, TeacherID, Offset int
	SourceType, Status             string
}

type JournalHistoryTeacher struct {
	ID   int    `json:"id"`
	Name string `json:"name,omitempty"`
}

type JournalHistoryList struct {
	Items          []JournalHistoryRow     `json:"items"`
	Teachers       []JournalHistoryTeacher `json:"teachers"`
	NextOffset     *int                    `json:"nextOffset"`
	PreviousOffset *int                    `json:"previousOffset"`
}

type JournalHistoryRow struct {
	ImportID                string     `json:"importId"`
	TeacherID               int        `json:"teacherId"`
	TeacherName             string     `json:"teacherName,omitempty"`
	Year                    int        `json:"year"`
	Month                   int        `json:"month"`
	SourceType              string     `json:"sourceType"`
	SourceFilename          string     `json:"sourceFilename,omitempty"`
	SourceFingerprint       string     `json:"sourceFingerprint,omitempty"`
	PhotoCount              *int       `json:"photoCount"`
	Status                  string     `json:"status"`
	CreatedAt               time.Time  `json:"createdAt"`
	AppliedAt               *time.Time `json:"appliedAt,omitempty"`
	AdministratorID         *int       `json:"administratorId,omitempty"`
	Administrator           string     `json:"administrator,omitempty"`
	ProcessedStudents       *int       `json:"processedStudents"`
	StudentHours            *float64   `json:"studentHours"`
	ProvisionalTeacherHours *float64   `json:"provisionalTeacherHours"`
	TeacherHoursStatus      string     `json:"teacherHoursStatus,omitempty"`
}

type JournalHistoryDetail struct {
	JournalHistoryRow
	Blocks                []HistoryBlock   `json:"blocks"`
	Pairs                 []HistoryPair    `json:"pairs"`
	Invoices              []HistoryInvoice `json:"invoices"`
	Warnings              []HistoryWarning `json:"warnings"`
	Counts                map[string]int   `json:"counts"`
	SourceTeacherHours    *float64         `json:"sourceTeacherHours"`
	SourceGroupHours      *float64         `json:"sourceGroupHours"`
	SourceIndividualHours *float64         `json:"sourceIndividualHours"`
	SourceProvisional     *bool            `json:"sourceProvisional"`
	PriorImportID         string           `json:"priorImportId,omitempty"`
	Photos                *HistoryPhotos   `json:"photos,omitempty"`
}

type HistoryBlock struct {
	journalmatch.BlockKey
	SourceLabel   string                       `json:"sourceLabel,omitempty"`
	LessonType    journalimport.LessonType     `json:"lessonType"`
	LessonColumns []journalimport.LessonColumn `json:"lessonColumns"`
	Rows          []HistoryStudent             `json:"students"`
	TeacherHours  *float64                     `json:"teacherHours"`
	Provisional   *bool                        `json:"provisional"`
	CourseID      int                          `json:"courseId,omitempty"`
	CourseName    string                       `json:"courseName,omitempty"`
}

type HistoryStudent struct {
	RawName                string                          `json:"rawName"`
	SourceRow              int                             `json:"sourceRow"`
	AttendanceEntries      []journalimport.AttendanceEntry `json:"attendanceEntries"`
	TotalHours             *float64                        `json:"totalHours"`
	StudentID              int                             `json:"studentId,omitempty"`
	StudentName            string                          `json:"studentName,omitempty"`
	ExclusionReason        string                          `json:"exclusionReason,omitempty"`
	Excluded               *bool                           `json:"excluded"`
	BillingExcluded        *bool                           `json:"billingExcluded,omitempty"`
	BillingExclusionReason string                          `json:"billingExclusionReason,omitempty"`
}

type HistoryPair struct {
	journalapply.PairKey
	StudentName      string                   `json:"studentName"`
	CourseName       string                   `json:"courseName"`
	LessonType       journalimport.LessonType `json:"lessonType"`
	BillingMode      string                   `json:"billingMode"`
	ImportedHours    *float64                 `json:"importedHours"`
	ExistingQuantity *float64                 `json:"existingQuantity"`
	FinalQuantity    *float64                 `json:"finalQuantity"`
	Difference       *float64                 `json:"difference"`
	Status           string                   `json:"status"`
	InvoiceStatus    string                   `json:"invoiceStatus,omitempty"`
	Issues           []string                 `json:"issues"`
	Decision         *HistoryPairDecision     `json:"decision,omitempty"`
}

type HistoryPairDecision struct {
	Complete              *bool    `json:"complete"`
	OverlapConfirmed      *bool    `json:"overlapConfirmed"`
	ZeroConfirmed         *bool    `json:"zeroConfirmed"`
	SubscriptionQuantity  *float64 `json:"subscriptionQuantity"`
	SubscriptionConfirmed *bool    `json:"subscriptionConfirmed"`
	Excluded              *bool    `json:"excluded"`
	ExclusionReason       string   `json:"exclusionReason,omitempty"`
}

type HistoryInvoice struct {
	StudentID        int                  `json:"studentId"`
	StudentName      string               `json:"studentName"`
	InvoiceID        int                  `json:"invoiceId,omitempty"`
	Status           string               `json:"status,omitempty"`
	Action           string               `json:"action"`
	BeforeTotalCents *int64               `json:"beforeTotalCents"`
	AfterTotalCents  *int64               `json:"afterTotalCents"`
	BeforeLines      []HistoryInvoiceLine `json:"beforeLines"`
	AfterLines       []HistoryInvoiceLine `json:"afterLines"`
}

type HistoryInvoiceLine struct {
	Description    string   `json:"description"`
	Qty            *float64 `json:"qty"`
	UnitPriceCents *int64   `json:"unitPriceCents"`
	AmountCents    *int64   `json:"amountCents"`
}

type HistoryWarning struct {
	Code         string `json:"code"`
	SourceSheet  string `json:"sourceSheet,omitempty"`
	SourceRow    int    `json:"sourceRow,omitempty"`
	SourceColumn int    `json:"sourceColumn,omitempty"`
	State        string `json:"state"` // acknowledged, reviewed, unavailable
}

type HistoryPhotos struct {
	Images            []HistoryPhoto     `json:"images"`
	Usage             *HistoryAIUsage    `json:"usage"`
	Pages             []HistoryPhotoPage `json:"pages"`
	OverlapsConfirmed *bool              `json:"overlapsConfirmed"`
	OverlapCount      *int               `json:"overlapCount"`
}

type HistoryAIUsage struct {
	Model        string `json:"model,omitempty"`
	Requests     *int   `json:"requests"`
	InputTokens  *int64 `json:"inputTokens"`
	OutputTokens *int64 `json:"outputTokens"`
}

type HistoryPhoto struct {
	Filename        string `json:"filename"`
	Included        *bool  `json:"included"`
	ExclusionReason string `json:"exclusionReason,omitempty"`
}

type HistoryPhotoPage struct {
	Filename      string                  `json:"filename"`
	Status        string                  `json:"status"`
	Confirmed     *bool                   `json:"confirmed"`
	Excluded      *bool                   `json:"excluded"`
	Reason        string                  `json:"reason,omitempty"`
	ErrorCode     string                  `json:"errorCode,omitempty"`
	Incomplete    *bool                   `json:"incomplete"`
	ReviewChanged *bool                   `json:"reviewChanged"`
	Exclusions    []HistoryPhotoExclusion `json:"exclusions"`
}

type HistoryPhotoExclusion struct {
	Kind   string `json:"kind"`
	Block  int    `json:"block"`
	Row    int    `json:"row,omitempty"`
	Column int    `json:"column,omitempty"`
	Label  string `json:"label,omitempty"`
	Reason string `json:"reason,omitempty"`
}

// Separate decoding by section allows older incomplete records to retain the
// data they do have. Pointers distinguish recorded zero from a missing field.
type historyStoredPlan struct {
	Parsed      json.RawMessage `json:"parsed"`
	Request     json.RawMessage `json:"request"`
	Review      json.RawMessage `json:"review"`
	PhotoSource json.RawMessage `json:"photoSource"`
}

type historyParsed struct {
	journalimport.Metadata
	Blocks   []historyStoredBlock    `json:"blocks"`
	Warnings []journalimport.Warning `json:"warnings"`
	Summary  *struct {
		StudentHours *float64 `json:"studentHours"`
		TeacherHours *float64 `json:"teacherHours"`
		Provisional  *bool    `json:"provisional"`
	} `json:"summary"`
}

type historyStoredBlock struct {
	journalmatch.BlockKey
	SourceLabel   string                       `json:"sourceLabel,omitempty"`
	LessonType    journalimport.LessonType     `json:"lessonType"`
	LessonColumns []journalimport.LessonColumn `json:"lessonColumns"`
	Students      []historyStoredStudent       `json:"students"`
	TeacherHours  *float64                     `json:"teacherHours"`
	Provisional   *bool                        `json:"provisional"`
	Warnings      []journalimport.Warning      `json:"warnings"`
}

type historyStoredStudent struct {
	RawName           string                          `json:"rawName"`
	SourceRow         int                             `json:"sourceRow"`
	AttendanceEntries []journalimport.AttendanceEntry `json:"attendanceEntries"`
	TotalHours        *float64                        `json:"totalHours"`
	Warnings          []journalimport.Warning         `json:"warnings"`
}

type historyStoredReview struct {
	ImportID     string           `json:"importId"`
	Ready        bool             `json:"ready"`
	Pairs        []HistoryPair    `json:"pairs"`
	Invoices     []HistoryInvoice `json:"invoices"`
	Counts       map[string]int   `json:"summary"`
	TeacherHours *float64         `json:"provisionalTeacherHours"`
	Prior        *struct {
		ImportID string `json:"importId"`
	} `json:"prior"`
}

type historyStoredResult struct {
	ImportID     string         `json:"importId"`
	Year         int            `json:"year"`
	Month        int            `json:"month"`
	Counts       map[string]int `json:"summary"`
	TeacherHours *float64       `json:"provisionalTeacherHours"`
}

type historyStoredPhoto struct {
	Images   []HistoryPhoto  `json:"images"`
	Usage    *HistoryAIUsage `json:"usage"`
	Evidence json.RawMessage `json:"evidence"`
}

func historyDecode[T any](raw []byte) *T {
	var value *T
	if len(raw) == 0 || json.Unmarshal(raw, &value) != nil {
		return nil
	}
	return value
}

func historyShortFingerprint(value string) string {
	if len(value) > 12 {
		return value[:12]
	}
	return value
}

func historySheet(value string) string {
	if hash, ok := strings.CutPrefix(value, "photo:"); ok {
		return "photo:" + historyShortFingerprint(hash)
	}
	return value
}

func historyIdentityMatches(teacher, year, month int, record *ent.JournalImport) bool {
	return (teacher == 0 || teacher == record.TeacherID) && (year == 0 || year == record.Year) && (month == 0 || month == record.Month)
}

func historyCounts(values map[string]int) map[string]int {
	if values == nil {
		return nil
	}
	out := map[string]int{}
	for _, key := range []string{"created", "updated", "unchanged", "blocked", "excluded", "pending", "excludedSourceRows", "photoExcludedItems", "draftCreated", "draftUpdated", "draftRemoved", "draftUnchanged", "draftNoLines"} {
		if value, ok := values[key]; ok && value >= 0 {
			out[key] = value
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func historyProcessedStudents(pairs []HistoryPair) *int {
	if pairs == nil {
		return nil
	}
	students := map[int]bool{}
	for _, pair := range pairs {
		switch pair.Status {
		case "excluded":
			continue
		case "new", "replace", "unchanged":
			if pair.StudentID <= 0 {
				return nil
			}
			students[pair.StudentID] = true
		default:
			return nil
		}
	}
	count := len(students)
	return &count
}

func historyRecord(record *ent.JournalImport, detail bool) JournalHistoryDetail {
	row := JournalHistoryRow{ImportID: record.ImportID, TeacherID: record.TeacherID, Year: record.Year, Month: record.Month, SourceType: record.SourceType, SourceFilename: record.SourceFilename, SourceFingerprint: historyShortFingerprint(record.SourceSha256), Status: string(record.Status), CreatedAt: record.CreatedAt, AppliedAt: record.AppliedAt}
	if row.Status == "applied" {
		row.AdministratorID = record.AppliedBy
	} else {
		row.AdministratorID = &record.PreparedBy
	}
	out := JournalHistoryDetail{JournalHistoryRow: row}
	if row.Status == "applied" {
		if result := historyDecode[historyStoredResult]([]byte(record.ResultJSON)); result != nil && (result.ImportID == "" || result.ImportID == record.ImportID) && historyIdentityMatches(0, result.Year, result.Month, record) {
			out.Counts = historyCounts(result.Counts)
			out.ProvisionalTeacherHours = result.TeacherHours
		}
	}
	plan := historyDecode[historyStoredPlan]([]byte(record.PlanJSON))
	if plan != nil {
		parsed := historyDecode[historyParsed](plan.Parsed)
		if parsed != nil && !historyIdentityMatches(parsed.TeacherID, parsed.Year, parsed.Month, record) {
			return out
		}
		review := historyDecode[historyStoredReview](plan.Review)
		if review != nil && review.ImportID != "" && review.ImportID != record.ImportID {
			return out
		}
		if parsed != nil && parsed.Summary != nil {
			out.StudentHours = parsed.Summary.StudentHours
			out.SourceTeacherHours = parsed.Summary.TeacherHours
			out.SourceProvisional = parsed.Summary.Provisional
		}
		if review != nil {
			out.ProcessedStudents = historyProcessedStudents(review.Pairs)
			if row.Status == "prepared" {
				out.Counts = historyCounts(review.Counts)
				out.ProvisionalTeacherHours = review.TeacherHours
			}
			if detail {
				out.Pairs = review.Pairs
				out.Invoices = review.Invoices
				if review.Prior != nil {
					out.PriorImportID = review.Prior.ImportID
				}
			}
		}
		if photo := historyDecode[historyStoredPhoto](plan.PhotoSource); record.SourceType == journalimport.PhotoSourceType && photo != nil {
			if photo.Images != nil {
				count := len(photo.Images)
				out.PhotoCount = &count
			}
			if detail {
				out.Photos = historyPhotos(photo)
			}
		}
		if detail && parsed != nil {
			request := historyDecode[journalapply.PrepareRequest](plan.Request)
			out.Blocks, out.Warnings = historyBlocks(parsed, request, review)
			out.SourceGroupHours, out.SourceIndividualHours = historyBreakdown(out.Blocks)
		}
	}

	return out
}

func historyBlocks(parsed *historyParsed, request *journalapply.PrepareRequest, review *historyStoredReview) ([]HistoryBlock, []HistoryWarning) {
	if parsed.Blocks == nil && parsed.Warnings == nil {
		return nil, nil
	}
	var blocks []HistoryBlock
	if parsed.Blocks != nil {
		blocks = make([]HistoryBlock, 0, len(parsed.Blocks))
	}
	warnings := []HistoryWarning{}
	expected := map[journalmatch.BlockKey]journalapply.ExpectedBlock{}
	decisions := map[journalmatch.BlockKey]journalmatch.BlockDecision{}
	acknowledged := map[string]bool{}
	if request != nil {
		for _, block := range request.ExpectedMatches {
			expected[block.BlockKey] = block
		}
		for _, block := range request.Decisions.Blocks {
			decisions[block.BlockKey] = block
		}
		for _, id := range request.Decisions.AcknowledgedWarnings {
			acknowledged[id] = true
		}
	}
	pairs := map[journalapply.PairKey]HistoryPair{}
	courses := map[int]string{}
	if review != nil {
		for _, pair := range review.Pairs {
			pairs[pair.PairKey] = pair
			if pair.CourseName != "" {
				courses[pair.CourseID] = pair.CourseName
			}
		}
	}
	appendWarnings := func(source []journalimport.Warning, scope string) {
		for index, warning := range source {
			state := "unavailable"
			if acknowledged[journalmatch.ParsingWarningID(scope, index, warning)] {
				state = "acknowledged"
			} else if request != nil && review != nil && review.Ready {
				state = "reviewed"
			}
			warnings = append(warnings, HistoryWarning{Code: warning.Code, SourceSheet: historySheet(warning.SourceSheet), SourceRow: warning.SourceRow, SourceColumn: warning.SourceColumn, State: state})
		}
	}
	appendWarnings(parsed.Warnings, "journal")
	for index, block := range parsed.Blocks {
		key := block.BlockKey
		association := expected[key]
		item := HistoryBlock{BlockKey: journalmatch.BlockKey{SourceSheet: historySheet(key.SourceSheet), SourceStartRow: key.SourceStartRow}, SourceLabel: block.SourceLabel, LessonType: block.LessonType, LessonColumns: block.LessonColumns, TeacherHours: block.TeacherHours, Provisional: block.Provisional, CourseID: association.CourseID, CourseName: courses[association.CourseID]}
		if block.Students != nil {
			item.Rows = make([]HistoryStudent, 0, len(block.Students))
		}
		expectedRows := map[int]journalapply.ExpectedStudent{}
		rowDecisions := map[int]journalmatch.StudentDecision{}
		for _, row := range association.Students {
			expectedRows[row.SourceRow] = row
		}
		for _, row := range decisions[key].Students {
			rowDecisions[row.SourceRow] = row
		}
		scope := fmt.Sprintf("block/%d", index)
		appendWarnings(block.Warnings, scope)
		for _, student := range block.Students {
			matched, hasMatch := expectedRows[student.SourceRow]
			decision := rowDecisions[student.SourceRow]
			pair := pairs[journalapply.PairKey{StudentID: matched.StudentID, CourseID: association.CourseID}]
			row := HistoryStudent{RawName: student.RawName, SourceRow: student.SourceRow, AttendanceEntries: student.AttendanceEntries, TotalHours: student.TotalHours, StudentID: matched.StudentID, StudentName: pair.StudentName, ExclusionReason: decision.ExclusionReason}
			if hasMatch || decision.Excluded {
				excluded := matched.Excluded || decision.Excluded
				row.Excluded = &excluded
			}
			if row.Excluded != nil && !*row.Excluded && pair.Status != "" {
				excluded := pair.Status == "excluded"
				row.BillingExcluded = &excluded
				if pair.Decision != nil {
					row.BillingExclusionReason = pair.Decision.ExclusionReason
				}
			}
			item.Rows = append(item.Rows, row)
			appendWarnings(student.Warnings, fmt.Sprintf("%s/row/%d", scope, student.SourceRow))
		}
		blocks = append(blocks, item)
	}
	return blocks, warnings
}

func historyBreakdown(blocks []HistoryBlock) (*float64, *float64) {
	if len(blocks) == 0 {
		return nil, nil
	}
	group, individual := 0.0, 0.0
	for _, block := range blocks {
		if block.TeacherHours == nil {
			return nil, nil
		}
		switch block.LessonType {
		case journalimport.Group:
			group += *block.TeacherHours
		case journalimport.Individual:
			individual += *block.TeacherHours
		default:
			return nil, nil
		}
	}
	return &group, &individual
}

func historyPhotos(photo *historyStoredPhoto) *HistoryPhotos {
	out := &HistoryPhotos{Images: photo.Images, Usage: photo.Usage}
	// Read reviewed page structure only. Original recognition responses and raw
	// cells from excluded material do not belong in the historical API.
	var evidence struct {
		Pages []struct {
			HistoryPhotoPage
			Hash   string                `json:"hash"`
			Blocks []journalvision.Block `json:"blocks"`
		} `json:"pages"`
		Originals         map[string]journalvision.Extraction `json:"originals"`
		Overlaps          []journalvision.Overlap             `json:"overlaps"`
		OverlapsConfirmed *bool                               `json:"overlapsConfirmed"`
	}
	if json.Unmarshal(photo.Evidence, &evidence) != nil {
		return out
	}
	out.OverlapsConfirmed = evidence.OverlapsConfirmed
	if evidence.Overlaps != nil {
		count := len(evidence.Overlaps)
		out.OverlapCount = &count
	}
	if evidence.Pages != nil {
		out.Pages = make([]HistoryPhotoPage, 0, len(evidence.Pages))
	}
	for _, page := range evidence.Pages {
		item := page.HistoryPhotoPage
		if original, ok := evidence.Originals[page.Hash]; ok && page.Blocks != nil {
			changed := !reflect.DeepEqual(original.Blocks, page.Blocks)
			item.ReviewChanged = &changed
		}
		if page.Blocks != nil {
			item.Exclusions = []HistoryPhotoExclusion{}
		}
		for _, block := range page.Blocks {
			if block.Excluded {
				item.Exclusions = append(item.Exclusions, HistoryPhotoExclusion{Kind: "block", Block: block.ID, Reason: block.Reason})
			}
			for _, column := range block.Columns {
				if column.Excluded {
					item.Exclusions = append(item.Exclusions, HistoryPhotoExclusion{Kind: "column", Block: block.ID, Column: column.ID, Label: column.RawDate, Reason: column.Reason})
				}
			}
			for _, row := range block.Rows {
				if row.Excluded || row.Removed {
					kind := "row"
					if row.Removed {
						kind = "removedRow"
					}
					item.Exclusions = append(item.Exclusions, HistoryPhotoExclusion{Kind: kind, Block: block.ID, Row: row.ID, Label: row.RawName, Reason: row.Reason})
				}
			}
		}
		out.Pages = append(out.Pages, item)
	}
	return out
}
