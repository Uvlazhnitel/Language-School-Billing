package backend

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"html"
	"io"
	"strings"
	"unicode/utf8"

	"langschool/ent"
	"langschool/ent/course"
	"langschool/ent/enrollment"
	"langschool/ent/student"
	"langschool/ent/teacher"
	"langschool/internal/journalimport"
	"langschool/internal/journalmatch"
)

func (s *Service) validateJournalTeacher(ctx context.Context, teacherID int) error {
	if teacherID <= 0 {
		return journalimport.ErrInvalidTeacher
	}
	exists, err := s.rt.DB.Ent.Teacher.Query().Where(teacher.IDEQ(teacherID), teacher.IsActiveEQ(true)).Exist(ctx)
	if err != nil {
		return err
	}
	if !exists {
		return journalimport.ErrInvalidTeacher
	}
	return nil
}

// JournalImportPreview combines the independent parser output with identity
// suggestions evaluated against current school records.
func (s *Service) JournalImportPreview(ctx context.Context, input io.Reader, metadata journalimport.Metadata) (*journalmatch.Preview, error) {
	if _, err := journalAdmin(ctx); err != nil {
		return nil, err
	}
	if !journalimport.ValidPeriod(metadata.Year, metadata.Month) {
		return nil, journalimport.ErrInvalidPeriod
	}
	if err := s.validateJournalTeacher(ctx, metadata.TeacherID); err != nil {
		return nil, err
	}
	hash := sha256.New()
	parsed, err := journalimport.Parse(ctx, io.TeeReader(input, hash), metadata)
	if err != nil {
		return nil, err
	}
	matching, err := s.journalMatching(ctx, journalmatch.Request{Preview: *parsed})
	if err != nil {
		return nil, err
	}
	return &journalmatch.Preview{Preview: parsed, Matching: matching, SourceFingerprint: hex.EncodeToString(hash.Sum(nil))}, nil
}

func (s *Service) JournalImportRematch(ctx context.Context, request journalmatch.Request) (*journalmatch.Result, error) {
	if _, err := journalAdmin(ctx); err != nil {
		return nil, err
	}
	if request.Preview.SourceType == journalimport.PhotoSourceType {
		return nil, journalmatch.ErrInvalidReview
	}
	if err := journalmatch.Validate(request); err != nil {
		return nil, err
	}
	if err := s.validateJournalTeacher(ctx, request.Preview.TeacherID); err != nil {
		return nil, err
	}
	matching, err := s.journalMatching(ctx, request)
	if err != nil {
		return nil, err
	}
	return &matching, nil
}

func (s *Service) JournalImportStudentSearch(ctx context.Context, teacherID int, query string, offset int) (*journalmatch.StudentSearchResult, error) {
	if _, err := journalAdmin(ctx); err != nil {
		return nil, err
	}
	if strings.TrimSpace(query) == "" || utf8.RuneCountInString(query) > 128 || offset < 0 || offset > journalmatch.MaxDirectoryStudents {
		return nil, journalmatch.ErrInvalidReview
	}
	if err := s.validateJournalTeacher(ctx, teacherID); err != nil {
		return nil, err
	}
	facts, err := s.journalFacts(ctx, teacherID, nil)
	if err != nil {
		return nil, err
	}
	result, err := journalmatch.SearchStudents(facts, teacherID, query, offset)
	if err != nil {
		return nil, err
	}
	return &result, nil
}

func (s *Service) journalMatching(ctx context.Context, request journalmatch.Request) (journalmatch.Result, error) {
	return journalMatchingInStore(ctx, s.rt.DB.Ent, request)
}

func journalMatchingInStore(ctx context.Context, client *ent.Client, request journalmatch.Request) (journalmatch.Result, error) {
	courseIDs := []int{}
	seen := map[int]bool{}
	for _, decision := range request.Decisions.Blocks {
		if decision.CourseID != nil && *decision.CourseID > 0 && !seen[*decision.CourseID] {
			courseIDs = append(courseIDs, *decision.CourseID)
			seen[*decision.CourseID] = true
		}
	}
	facts, err := journalFactsInStore(ctx, client, request.Preview.TeacherID, courseIDs)
	if err != nil {
		return journalmatch.Result{}, err
	}
	return journalmatch.Match(ctx, request.Preview, request.Decisions, facts)
}

// Use small projections instead of the general student or enrollment DTOs,
// which also carry contact, payer, pricing and other unrelated information.
func (s *Service) journalFacts(ctx context.Context, teacherID int, selectedCourseIDs []int) (journalmatch.Facts, error) {
	return journalFactsInStore(ctx, s.rt.DB.Ent, teacherID, selectedCourseIDs)
}

func journalFactsInStore(ctx context.Context, client *ent.Client, teacherID int, selectedCourseIDs []int) (journalmatch.Facts, error) {
	var facts journalmatch.Facts
	students, err := client.Student.Query().Limit(journalmatch.MaxDirectoryStudents+1).
		Select(student.FieldID, student.FieldFullName, student.FieldIsActive).All(ctx)
	if err != nil {
		return facts, err
	}
	if len(students) > journalmatch.MaxDirectoryStudents {
		return facts, journalimport.ErrLimitExceeded
	}
	for _, item := range students {
		facts.Students = append(facts.Students, journalmatch.StudentFact{ID: item.ID, DisplayName: html.UnescapeString(item.FullName), Active: item.IsActive})
	}
	// Selected IDs are included even when incompatible, so a stale or invalid
	// manual selection is explicitly reported instead of silently replaced.
	courses, err := client.Course.Query().Where(course.Or(course.TeacherIDEQ(teacherID), course.IDIn(selectedCourseIDs...))).
		Limit(journalmatch.MaxDirectoryCourses+1).Select(course.FieldID, course.FieldName, course.FieldTeacherID, course.FieldType, course.FieldIsActive).All(ctx)
	if err != nil {
		return facts, err
	}
	if len(courses) > journalmatch.MaxDirectoryCourses {
		return facts, journalimport.ErrLimitExceeded
	}
	courseIDs := make([]int, 0, len(courses))
	for _, item := range courses {
		id := 0
		if item.TeacherID != nil {
			id = *item.TeacherID
		}
		facts.Courses = append(facts.Courses, journalmatch.CourseFact{ID: item.ID, Name: html.UnescapeString(item.Name), TeacherID: id, Type: journalimport.LessonType(item.Type), Active: item.IsActive})
		courseIDs = append(courseIDs, item.ID)
	}
	if len(courseIDs) == 0 {
		return facts, nil
	}
	enrollments, err := client.Enrollment.Query().Where(enrollment.CourseIDIn(courseIDs...)).Limit(journalmatch.MaxEnrollments+1).
		Select(enrollment.FieldID, enrollment.FieldStudentID, enrollment.FieldCourseID, enrollment.FieldIsActive, enrollment.FieldBillingMode).All(ctx)
	if err != nil {
		return facts, err
	}
	if len(enrollments) > journalmatch.MaxEnrollments {
		return facts, journalimport.ErrLimitExceeded
	}
	for _, item := range enrollments {
		facts.Enrollments = append(facts.Enrollments, journalmatch.EnrollmentFact{ID: item.ID, StudentID: item.StudentID, CourseID: item.CourseID, Active: item.IsActive, BillingMode: string(item.BillingMode)})
	}
	return facts, nil
}
