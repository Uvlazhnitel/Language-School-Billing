// Package journalmatch evaluates journal identities against read-only school facts.
package journalmatch

import (
	"errors"

	"langschool/internal/journalimport"
)

var ErrInvalidReview = errors.New("invalid journal review")

const (
	MaxDirectoryStudents = 20000
	MaxDirectoryCourses  = 2000
	MaxEnrollments       = 50000
	MaxMatchingPairs     = 3000000
	SearchPageSize       = 25
	maxCandidates        = 15
	maxResultCandidates  = 100000
	maxRows              = 10000
	maxWarnings          = 2000
	maxReasonLength      = 1000
)

// Facts intentionally contain only the fields needed for identity matching.
type StudentFact struct {
	ID          int
	DisplayName string
	Active      bool
}

type CourseFact struct {
	ID        int
	Name      string
	TeacherID int
	Type      journalimport.LessonType
	Active    bool
}

type EnrollmentFact struct {
	ID          int
	StudentID   int
	CourseID    int
	Active      bool
	BillingMode string
}

type Facts struct {
	Students    []StudentFact
	Courses     []CourseFact
	Enrollments []EnrollmentFact
}

type BlockKey struct {
	SourceSheet    string `json:"sourceSheet"`
	SourceStartRow int    `json:"sourceStartRow"`
}

// A nil selection is automatic; an explicit zero clears the selection.
type StudentDecision struct {
	SourceRow       int    `json:"sourceRow"`
	StudentID       *int   `json:"studentId,omitempty"`
	Excluded        bool   `json:"excluded,omitempty"`
	ExclusionReason string `json:"exclusionReason,omitempty"`
}

type BlockDecision struct {
	BlockKey
	CourseID *int              `json:"courseId,omitempty"`
	Students []StudentDecision `json:"students,omitempty"`
}

type Decisions struct {
	Blocks               []BlockDecision `json:"blocks,omitempty"`
	AcknowledgedWarnings []string        `json:"acknowledgedWarnings,omitempty"`
}

type Request struct {
	Preview   journalimport.Preview `json:"preview"`
	Decisions Decisions             `json:"decisions"`
}

type Preview struct {
	*journalimport.Preview
	Matching          Result `json:"matching"`
	SourceFingerprint string `json:"sourceFingerprint"`
}

type CourseContext struct {
	CourseID         int    `json:"courseId"`
	Name             string `json:"name"`
	CourseActive     bool   `json:"courseActive"`
	EnrollmentActive bool   `json:"enrollmentActive"`
}

type StudentCandidate struct {
	ID             int             `json:"id"`
	DisplayName    string          `json:"displayName"`
	Active         bool            `json:"isActive"`
	TeacherCourses []CourseContext `json:"teacherCourses"`
}

type StudentSearchResult struct {
	Candidates []StudentCandidate `json:"candidates"`
	Total      int                `json:"total"`
}

type CourseCandidate struct {
	ID               int                      `json:"id"`
	Name             string                   `json:"name"`
	Type             journalimport.LessonType `json:"type"`
	Active           bool                     `json:"isActive"`
	ValidEnrollments int                      `json:"validEnrollments"`
	BelongsToTeacher bool                     `json:"belongsToTeacher"`
}

type EnrollmentMatch struct {
	Status       string `json:"status"` // valid, missing, inactive, incompatible, unresolved
	EnrollmentID int    `json:"enrollmentId,omitempty"`
	BillingMode  string `json:"billingMode,omitempty"`
}

type Warning struct {
	Code          string     `json:"code"`
	RelatedBlocks []BlockKey `json:"relatedBlocks,omitempty"`
}

type ParsingReview struct {
	ID             string                `json:"id"`
	Warning        journalimport.Warning `json:"warning"`
	Blocking       bool                  `json:"blocking"`
	Resolved       bool                  `json:"resolved"`
	CanAcknowledge bool                  `json:"canAcknowledge"`
	Acknowledged   bool                  `json:"acknowledged"`
}

type StudentMatch struct {
	SourceRow       int                `json:"sourceRow"`
	RawName         string             `json:"rawName"`
	StudentID       int                `json:"studentId,omitempty"`
	DisplayName     string             `json:"displayName,omitempty"`
	Status          string             `json:"status"` // matched, ambiguous, not_found, excluded
	Candidates      []StudentCandidate `json:"candidates"`
	CandidateCount  int                `json:"candidateCount"`
	Excluded        bool               `json:"excluded"`
	ExclusionReason string             `json:"exclusionReason,omitempty"`
	Enrollment      EnrollmentMatch    `json:"enrollment"`
	Warnings        []Warning          `json:"warnings"`
}

type BlockMatch struct {
	BlockKey
	SourceLabel     string                   `json:"sourceLabel,omitempty"`
	LessonType      journalimport.LessonType `json:"lessonType"`
	CourseID        int                      `json:"courseId,omitempty"`
	CourseStatus    string                   `json:"courseStatus"` // matched, ambiguous, no_compatible_course, excluded
	Candidates      []CourseCandidate        `json:"candidates"`
	Students        []StudentMatch           `json:"students"`
	Warnings        []Warning                `json:"warnings"`
	ParsingWarnings []ParsingReview          `json:"parsingWarnings"`
	Ready           bool                     `json:"ready"`
	Excluded        bool                     `json:"excluded"`
}

type Summary struct {
	MatchedStudents                int  `json:"matchedStudents"`
	StudentsRequiringReview        int  `json:"studentsRequiringReview"`
	MatchedBlocks                  int  `json:"matchedBlocks"`
	BlocksRequiringCourseSelection int  `json:"blocksRequiringCourseSelection"`
	EnrollmentIssues               int  `json:"enrollmentIssues"`
	ParsingWarningsRequiringReview int  `json:"parsingWarningsRequiringReview"`
	ExcludedStudents               int  `json:"excludedStudents"`
	IncludedStudents               int  `json:"includedStudents"`
	Ready                          bool `json:"ready"`
}

type Result struct {
	Blocks          []BlockMatch    `json:"blocks"`
	ParsingWarnings []ParsingReview `json:"parsingWarnings"`
	Summary         Summary         `json:"summary"`
}
