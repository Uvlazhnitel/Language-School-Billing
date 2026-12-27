// Package journalimport describes and parses read-only attendance journal previews.
package journalimport

import "errors"

const MaxFileBytes = 10 << 20

var (
	ErrInvalidWorkbook      = errors.New("invalid XLSX workbook")
	ErrUnsupportedStructure = errors.New("unsupported journal structure: no attendance block headers found")
	ErrLimitExceeded        = errors.New("journal exceeds the processing limits")
	ErrInvalidFileType      = errors.New("file must be an XLSX workbook")
	ErrInvalidPeriod        = errors.New("invalid reporting year or month")
	ErrInvalidTeacher       = errors.New("an active teacher is required")
)

type Metadata struct {
	TeacherID      int    `json:"teacherId"`
	Year           int    `json:"year"`
	Month          int    `json:"month"`
	SourceFilename string `json:"sourceFilename"`
	SourceType     string `json:"sourceType,omitempty"`
}

type Preview struct {
	Metadata
	Blocks   []Block   `json:"blocks"`
	Warnings []Warning `json:"warnings"`
	Summary  Summary   `json:"summary"`
}

type Summary struct {
	BlockCount       int     `json:"blockCount"`
	GroupBlocks      int     `json:"groupBlocks"`
	IndividualBlocks int     `json:"individualBlocks"`
	StudentRows      int     `json:"studentRows"`
	StudentHours     float64 `json:"studentHours"`
	TeacherHours     float64 `json:"teacherHours"`
	Provisional      bool    `json:"provisional"`
}

type LessonType string

const (
	Group      LessonType = "group"
	Individual LessonType = "individual"
	Unknown    LessonType = "unknown"
)

type Block struct {
	SourceSheet        string         `json:"sourceSheet"`
	SourceStartRow     int            `json:"sourceStartRow"`
	SourceLabel        string         `json:"sourceLabel,omitempty"`
	ListedStudentCount int            `json:"listedStudentCount,omitempty"`
	LessonType         LessonType     `json:"lessonType"`
	LessonColumns      []LessonColumn `json:"lessonColumns"`
	Students           []Student      `json:"students"`
	TeacherHours       float64        `json:"teacherHours"`
	Provisional        bool           `json:"provisional"`
	Warnings           []Warning      `json:"warnings"`
}

type LessonColumn struct {
	Date         string `json:"date"`
	SourceColumn int    `json:"sourceColumn"` // one-based Excel column index
}

type Student struct {
	RawName           string            `json:"rawName"`
	SourceRow         int               `json:"sourceRow"`
	AttendanceEntries []AttendanceEntry `json:"attendanceEntries"`
	TotalHours        float64           `json:"totalHours"`
	Warnings          []Warning         `json:"warnings"`
}

type AttendanceEntry struct {
	Date         string   `json:"date"`
	SourceColumn int      `json:"sourceColumn"`
	Hours        *float64 `json:"hours"` // nil represents an invalid value; an empty attendance cell is zero
}

type Warning struct {
	Code         string `json:"code"`
	SourceSheet  string `json:"sourceSheet"`
	SourceRow    int    `json:"sourceRow,omitempty"`
	SourceColumn int    `json:"sourceColumn,omitempty"`
	RawValue     string `json:"rawValue,omitempty"`
}

func ValidPeriod(year, month int) bool {
	return year >= 1 && year <= 9999 && month >= 1 && month <= 12
}
