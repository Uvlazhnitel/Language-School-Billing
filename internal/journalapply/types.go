// Package journalapply defines confirmed import reviews and immutable plans.
package journalapply

import (
	"errors"

	"langschool/internal/app/invoice"
	"langschool/internal/journalimport"
	"langschool/internal/journalmatch"
)

var (
	ErrInvalidReview        = errors.New("invalid journal import confirmation")
	ErrSourceChanged        = errors.New("journal source changed; upload and review it again")
	ErrMatchingChanged      = errors.New("journal matches changed; review them again")
	ErrUnreviewed           = errors.New("journal matching is incomplete")
	ErrStaleReview          = errors.New("journal review is stale; refresh before applying")
	ErrConfirmationRequired = errors.New("explicit import confirmation is required")
	ErrPlanNotFound         = errors.New("journal import plan not found")
)

type PairKey struct {
	StudentID int `json:"studentId"`
	CourseID  int `json:"courseId"`
}

type ExpectedStudent struct {
	SourceRow int  `json:"sourceRow"`
	StudentID int  `json:"studentId"`
	Excluded  bool `json:"excluded"`
}

type ExpectedBlock struct {
	journalmatch.BlockKey
	CourseID int               `json:"courseId"`
	Students []ExpectedStudent `json:"students"`
}

type PairDecision struct {
	PairKey
	SourceKey             string   `json:"sourceKey"`
	Complete              bool     `json:"complete"`
	OverlapConfirmed      bool     `json:"overlapConfirmed"`
	ZeroConfirmed         bool     `json:"zeroConfirmed"`
	SubscriptionQuantity  *float64 `json:"subscriptionQuantity,omitempty"`
	SubscriptionConfirmed bool     `json:"subscriptionConfirmed"`
	Excluded              bool     `json:"excluded"`
	ExclusionReason       string   `json:"exclusionReason,omitempty"`
}

type PrepareRequest struct {
	SourceFingerprint string                 `json:"sourceFingerprint"`
	Decisions         journalmatch.Decisions `json:"decisions"`
	ExpectedMatches   []ExpectedBlock        `json:"expectedMatches"`
	Pairs             []PairDecision         `json:"pairs,omitempty"`
	ReviewedSnapshot  string                 `json:"reviewedSnapshot,omitempty"`
	PriorConfirmedID  string                 `json:"priorConfirmedId,omitempty"`
}

type SourceRow struct {
	journalmatch.BlockKey
	SourceRow   int                             `json:"sourceRow"`
	SourceLabel string                          `json:"sourceLabel,omitempty"`
	RawName     string                          `json:"rawName"`
	LessonType  journalimport.LessonType        `json:"lessonType"`
	Entries     []journalimport.AttendanceEntry `json:"entries"`
}

type PairReview struct {
	PairKey
	SourceKey        string                   `json:"sourceKey"`
	StudentName      string                   `json:"studentName"`
	CourseName       string                   `json:"courseName"`
	LessonType       journalimport.LessonType `json:"lessonType"`
	EnrollmentID     int                      `json:"enrollmentId"`
	BillingMode      string                   `json:"billingMode"`
	Sources          []SourceRow              `json:"sources"`
	ImportedHours    float64                  `json:"importedHours"`
	ExistingQuantity *float64                 `json:"existingQuantity"`
	FinalQuantity    *float64                 `json:"finalQuantity"`
	Difference       *float64                 `json:"difference"`
	Status           string                   `json:"status"` // new, replace, unchanged, blocked, excluded, pending
	InvoiceStatus    string                   `json:"invoiceStatus,omitempty"`
	Issues           []string                 `json:"issues"`
	Decision         PairDecision             `json:"decision"`
}

type InvoiceReview struct {
	StudentID        int                 `json:"studentId"`
	StudentName      string              `json:"studentName"`
	InvoiceID        int                 `json:"invoiceId,omitempty"`
	Status           string              `json:"status,omitempty"`
	Action           string              `json:"action"` // create, update, remove, unchanged, no_lines, pending, blocked
	BeforeTotalCents *int64              `json:"beforeTotalCents"`
	AfterTotalCents  *int64              `json:"afterTotalCents"`
	BeforeLines      []invoice.DraftLine `json:"beforeLines"`
	AfterLines       []invoice.DraftLine `json:"afterLines"`
}

type PriorPair struct {
	PairKey
	StudentName     string   `json:"studentName"`
	CourseName      string   `json:"courseName"`
	AppliedQuantity float64  `json:"appliedQuantity"`
	CurrentQuantity *float64 `json:"currentQuantity"`
	Remains         bool     `json:"remains"`
}

type PriorImport struct {
	ImportID     string      `json:"importId"`
	AppliedAt    string      `json:"appliedAt,omitempty"`
	Pairs        []PriorPair `json:"pairs"`
	SharedPhotos []string    `json:"sharedPhotos,omitempty"`
}

type Counts struct {
	Created            int `json:"created"`
	Updated            int `json:"updated"`
	Unchanged          int `json:"unchanged"`
	Blocked            int `json:"blocked"`
	Excluded           int `json:"excluded"`
	Pending            int `json:"pending"`
	ExcludedSourceRows int `json:"excludedSourceRows"`
	PhotoExcludedItems int `json:"photoExcludedItems,omitempty"`
	DraftCreated       int `json:"draftCreated"`
	DraftUpdated       int `json:"draftUpdated"`
	DraftRemoved       int `json:"draftRemoved"`
	DraftUnchanged     int `json:"draftUnchanged"`
	DraftNoLines       int `json:"draftNoLines"`
}

type Result struct {
	ImportID                string  `json:"importId"`
	Year                    int     `json:"year"`
	Month                   int     `json:"month"`
	Summary                 Counts  `json:"summary"`
	ProvisionalTeacherHours float64 `json:"provisionalTeacherHours"`
	AlreadyApplied          bool    `json:"alreadyApplied"`
}

type Review struct {
	ImportID                string          `json:"importId,omitempty"`
	SnapshotToken           string          `json:"snapshotToken"`
	Ready                   bool            `json:"ready"`
	Stale                   bool            `json:"stale"`
	Pairs                   []PairReview    `json:"pairs"`
	Invoices                []InvoiceReview `json:"invoices"`
	Summary                 Counts          `json:"summary"`
	ProvisionalTeacherHours float64         `json:"provisionalTeacherHours"`
	Prior                   *PriorImport    `json:"prior,omitempty"`
	PriorRequired           bool            `json:"priorRequired"`
	AlreadyApplied          *Result         `json:"alreadyApplied,omitempty"`
}

// Plan stores the parsed source, source-specific review and exact final changes
// for a durable confirmation, without retaining the original workbook bytes.
type Plan struct {
	Parsed      journalimport.Preview      `json:"parsed"`
	Request     PrepareRequest             `json:"request"`
	Review      Review                     `json:"review"`
	PhotoSource *journalimport.PhotoSource `json:"photoSource,omitempty"`
}
