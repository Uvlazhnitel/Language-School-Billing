// Package teacherhours calculates and confirms compensation from immutable,
// applied journal evidence independently of student billing.
package teacherhours

import (
	"errors"
	"time"

	"langschool/internal/journalimport"
)

const DefaultRateCents int64 = 1250
const MaxSources = 30
const maxSafeInteger int64 = 1<<53 - 1

var (
	ErrInvalidPeriod    = errors.New("invalid teacher hours reporting period")
	ErrTeacherNotFound  = errors.New("teacher not found")
	ErrInvalidRate      = errors.New("invalid hourly compensation rate")
	ErrInvalidSelection = errors.New("invalid journal source selection")
	ErrDuplicateSource  = errors.New("identical journal sources cannot be combined")
	ErrInvalidDecision  = errors.New("invalid teaching evidence decision")
	ErrIncomplete       = errors.New("teacher hours review is incomplete")
	ErrStale            = errors.New("teacher hours review changed; refresh the calculation")
	ErrConfirmed        = errors.New("teacher month is already confirmed; reopen it first")
	ErrNotConfirmed     = errors.New("teacher month is not confirmed")
	ErrConfirmation     = errors.New("explicit confirmation is required")
	ErrRange            = errors.New("teacher hours or compensation exceeds the supported range")
	ErrLimit            = errors.New("too many journal sources or teaching overlaps")
)

type EvidenceDecision struct {
	ID     string `json:"id"`
	Action string `json:"action"` // include or exclude
	Reason string `json:"reason"`
}
type LessonExclusion struct {
	ID     string `json:"id"`
	Reason string `json:"reason"`
}
type Request struct {
	SourceIDs            []string           `json:"sourceIds"`
	Decisions            []EvidenceDecision `json:"decisions,omitempty"`
	LessonExclusions     []LessonExclusion  `json:"lessonExclusions,omitempty"`
	AcknowledgedOverlaps []string           `json:"acknowledgedOverlaps,omitempty"`
	UseCurrentRate       bool               `json:"useCurrentRate,omitempty"`
}
type ConfirmRequest struct {
	Review        Request `json:"review"`
	SnapshotToken string  `json:"snapshotToken"`
	Confirmed     bool    `json:"confirmed"`
}
type ReopenRequest struct {
	Version   int  `json:"version"`
	Confirmed bool `json:"confirmed"`
}

type Location struct {
	ImportID    string `json:"importId"`
	SourceSheet string `json:"sourceSheet,omitempty"`
	SourceLabel string `json:"sourceLabel,omitempty"`
	Block       int    `json:"block,omitempty"`
	Row         int    `json:"row,omitempty"`
	Column      int    `json:"column,omitempty"`
}

type EvidenceValue struct {
	Column   int      `json:"column"`
	Date     string   `json:"date,omitempty"`
	Hours    *float64 `json:"hours"`
	RawValue string   `json:"rawValue,omitempty"`
}

type Issue struct {
	Location
	ID             string            `json:"id"`
	Code           string            `json:"code"`
	StudentName    string            `json:"studentName,omitempty"`
	OriginalReason string            `json:"originalReason,omitempty"`
	InvoiceStatus  string            `json:"invoiceStatus,omitempty"`
	Values         []EvidenceValue   `json:"values,omitempty"`
	CanInclude     bool              `json:"canInclude"`
	Decision       *EvidenceDecision `json:"decision,omitempty"`
}

type LessonRow struct {
	Row       int      `json:"row"`
	Name      string   `json:"name"`
	StudentID int      `json:"studentId,omitempty"`
	Hours     *float64 `json:"hours"`
	Included  bool     `json:"included"`
}
type Lesson struct {
	Location
	ID              string                   `json:"id"`
	Date            string                   `json:"date"`
	CourseID        int                      `json:"courseId,omitempty"`
	CourseName      string                   `json:"courseName,omitempty"`
	Type            journalimport.LessonType `json:"type"`
	Hours           *float64                 `json:"hours"`
	Complete        bool                     `json:"complete"`
	Excluded        bool                     `json:"excluded"`
	ExclusionReason string                   `json:"exclusionReason,omitempty"`
	Rows            []LessonRow              `json:"rows"`
}
type Overlap struct {
	ID             string `json:"id"`
	FirstLessonID  string `json:"firstLessonId"`
	SecondLessonID string `json:"secondLessonId"`
	Exact          bool   `json:"exact"`
	Acknowledged   bool   `json:"acknowledged"`
}
type CourseTotal struct {
	CourseID   int                      `json:"courseId,omitempty"`
	CourseName string                   `json:"courseName,omitempty"`
	Type       journalimport.LessonType `json:"type"`
	Hours      float64                  `json:"hours"`
}
type Source struct {
	ImportID          string     `json:"importId"`
	Filename          string     `json:"filename"`
	SourceType        string     `json:"sourceType"`
	Fingerprint       string     `json:"fingerprint"`
	AppliedAt         *time.Time `json:"appliedAt,omitempty"`
	Status            string     `json:"status"` // available, review_required, unavailable
	GroupHours        *float64   `json:"groupHours"`
	IndividualHours   *float64   `json:"individualHours"`
	TotalHours        *float64   `json:"totalHours"`
	UnavailableReason string     `json:"unavailableReason,omitempty"`
}

type MonthlyTeacher struct {
	TeacherID         int        `json:"teacherId"`
	TeacherName       string     `json:"teacherName"`
	IsActive          bool       `json:"isActive"`
	Status            string     `json:"status"` // no_journal, journal_available, review_required, confirmed, reopened
	CurrentRateCents  int64      `json:"currentRateCents"`
	RateCents         int64      `json:"rateCents"`
	SavedRateCents    *int64     `json:"savedRateCents,omitempty"`
	GroupHours        *float64   `json:"groupHours"`
	IndividualHours   *float64   `json:"individualHours"`
	TotalHours        *float64   `json:"totalHours"`
	CompensationCents *int64     `json:"compensationCents"`
	SourceCount       int        `json:"sourceCount"`
	SuggestedSourceID string     `json:"suggestedSourceId,omitempty"`
	SelectedSourceIDs []string   `json:"selectedSourceIds"`
	NewSources        bool       `json:"newSources"`
	Version           int        `json:"version"`
	ConfirmedAt       *time.Time `json:"confirmedAt,omitempty"`
	ConfirmedBy       *int       `json:"confirmedBy,omitempty"`
}
type MonthlyList struct {
	Teachers        []MonthlyTeacher `json:"teachers"`
	ConfirmedCents  int64            `json:"confirmedCents"`
	ReviewableCents int64            `json:"reviewableCents"`
}
type Review struct {
	Teacher           MonthlyTeacher `json:"teacher"`
	Sources           []Source       `json:"sources"`
	Request           Request        `json:"request"`
	Issues            []Issue        `json:"issues"`
	Lessons           []Lesson       `json:"lessons"`
	Overlaps          []Overlap      `json:"overlaps"`
	CourseTotals      []CourseTotal  `json:"courseTotals"`
	GroupHours        *float64       `json:"groupHours"`
	IndividualHours   *float64       `json:"individualHours"`
	TotalHours        *float64       `json:"totalHours"`
	RateCents         int64          `json:"rateCents"`
	CompensationCents *int64         `json:"compensationCents"`
	Ready             bool           `json:"ready"`
	SnapshotToken     string         `json:"snapshotToken,omitempty"`
}
