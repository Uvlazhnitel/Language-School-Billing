// Package journalvision recognizes and reviews photographed attendance journals.
package journalvision

import (
	"context"
	"errors"
	"time"

	"langschool/internal/journalimport"
)

const (
	MaxImages     = 10
	MaxImageBytes = 10 << 20
	MaxTotalBytes = 40 << 20
	MaxPixels     = 25_000_000
	MaxDimension  = 8000
	MaxBlocks     = 80
	MaxRows       = 300
	MaxCells      = 6000
	MaxID         = 10000
	SessionTTL    = 2 * time.Hour
	DefaultModel  = "gpt-5.4-mini"
)

var (
	ErrDisabled        = errors.New("journal photo recognition is unavailable")
	ErrImage           = errors.New("invalid JPEG or PNG journal image")
	ErrLimit           = errors.New("journal photo limit exceeded")
	ErrDuplicate       = errors.New("identical photos are included more than once")
	ErrInvalidResponse = errors.New("invalid recognition response")
	ErrProviderAuth    = errors.New("AI provider authentication failed")
	ErrProviderLimit   = errors.New("AI provider rate limit reached")
	ErrProviderTimeout = errors.New("AI recognition timed out")
	ErrProvider        = errors.New("AI recognition failed")
	ErrSession         = errors.New("photo review expired or does not exist")
	ErrRevision        = errors.New("photo review changed; refresh the current review")
	ErrBusy            = errors.New("photo recognition is already running")
	ErrCorrection      = errors.New("invalid photo correction")
	ErrIncomplete      = errors.New("photo extraction review is incomplete")
)

const (
	Readable   = "readable"
	Blank      = "blank"
	Unreadable = "unreadable"
	Ambiguous  = "ambiguous"
)

type Image struct {
	Hash      string
	Name      string
	MediaType string
	Data      []byte // sanitized image; lifetime is one recognition request
}

type Provider interface {
	Recognize(context.Context, Image) (Extraction, journalimport.AIUsage, error)
}

type Cell struct {
	ColumnID int    `json:"columnId"`
	RawValue string `json:"rawValue"`
	Status   string `json:"status"`
}

type Column struct {
	ID       int    `json:"id"`
	RawDate  string `json:"rawDate"`
	Status   string `json:"status"`
	Excluded bool   `json:"excluded,omitempty"`
	Reason   string `json:"reason,omitempty"`
}

type Row struct {
	ID       int    `json:"id"`
	RawName  string `json:"rawName"`
	Status   string `json:"status"`
	Cells    []Cell `json:"cells"`
	Excluded bool   `json:"excluded,omitempty"`
	Removed  bool   `json:"removed,omitempty"` // false detection, not a listed student
	Reason   string `json:"reason,omitempty"`
}

type Block struct {
	ID         int      `json:"id"`
	Label      string   `json:"label"`
	Incomplete bool     `json:"incomplete"`
	Columns    []Column `json:"columns"`
	Rows       []Row    `json:"rows"`
	Excluded   bool     `json:"excluded,omitempty"`
	Reason     string   `json:"reason,omitempty"`
}

type Extraction struct {
	Incomplete bool    `json:"incomplete"`
	Blocks     []Block `json:"blocks"`
}

type PageEdit struct {
	Hash      string  `json:"hash"`
	Confirmed bool    `json:"confirmed"`
	Excluded  bool    `json:"excluded"`
	Reason    string  `json:"reason,omitempty"`
	Blocks    []Block `json:"blocks"`
}

type Issue struct {
	Code     string `json:"code"`
	BlockID  int    `json:"blockId,omitempty"`
	RowID    int    `json:"rowId,omitempty"`
	ColumnID int    `json:"columnId,omitempty"`
}

type RowTotal struct {
	RowID    int     `json:"rowId"`
	Hours    float64 `json:"hours"`
	Complete bool    `json:"complete"`
}

type BlockTotal struct {
	BlockID      int                      `json:"blockId"`
	LessonType   journalimport.LessonType `json:"lessonType"`
	TeacherHours float64                  `json:"teacherHours"`
	Rows         []RowTotal               `json:"rows"`
}

type Page struct {
	PageEdit
	Filename   string                `json:"filename"`
	Status     string                `json:"status"` // pending, recognized, failed
	ErrorCode  string                `json:"errorCode,omitempty"`
	Incomplete bool                  `json:"incomplete"`
	Issues     []Issue               `json:"issues"`
	Totals     []BlockTotal          `json:"totals"`
	Usage      journalimport.AIUsage `json:"usage"`
}

type Overlap struct {
	FirstHash   string `json:"firstHash"`
	FirstBlock  int    `json:"firstBlock"`
	SecondHash  string `json:"secondHash"`
	SecondBlock int    `json:"secondBlock"`
}

type Session struct {
	ID                string                 `json:"id"`
	Revision          int                    `json:"revision"`
	Metadata          journalimport.Metadata `json:"metadata"`
	SourceFingerprint string                 `json:"sourceFingerprint"`
	ExpiresAt         time.Time              `json:"expiresAt"`
	Pages             []Page                 `json:"pages"`
	Overlaps          []Overlap              `json:"overlaps"`
	OverlapsConfirmed bool                   `json:"overlapsConfirmed"`
	Ready             bool                   `json:"ready"`
	Preview           *journalimport.Preview `json:"preview,omitempty"`
	Usage             journalimport.AIUsage  `json:"usage"`
}

type ReviewRequest struct {
	Revision        int        `json:"revision"`
	Pages           []PageEdit `json:"pages"`
	ConfirmOverlaps bool       `json:"confirmOverlaps"`
}

func ErrorCode(err error) string {
	switch {
	case errors.Is(err, ErrDisabled):
		return "photoDisabled"
	case errors.Is(err, ErrImage):
		return "invalidImage"
	case errors.Is(err, ErrLimit):
		return "photoLimit"
	case errors.Is(err, ErrDuplicate):
		return "duplicateImage"
	case errors.Is(err, ErrProviderAuth):
		return "providerAuth"
	case errors.Is(err, ErrProviderLimit):
		return "providerLimit"
	case errors.Is(err, ErrProviderTimeout), errors.Is(err, context.DeadlineExceeded), errors.Is(err, context.Canceled):
		return "providerTimeout"
	case errors.Is(err, ErrInvalidResponse):
		return "invalidRecognition"
	case errors.Is(err, ErrSession):
		return "photoExpired"
	case errors.Is(err, ErrRevision):
		return "photoRevision"
	case errors.Is(err, ErrBusy):
		return "photoBusy"
	case errors.Is(err, ErrCorrection):
		return "invalidCorrection"
	case errors.Is(err, ErrIncomplete):
		return "photoIncomplete"
	default:
		return "providerFailed"
	}
}
