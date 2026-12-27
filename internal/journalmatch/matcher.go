package journalmatch

import (
	"context"
	"sort"

	"langschool/internal/journalimport"
)

type studentCourse struct{ student, course int }

type matcher struct {
	teacherID       int
	facts           Facts
	students        map[int]StudentFact
	courses         map[int]CourseFact
	enrollments     map[studentCourse]EnrollmentFact
	names           map[int]nameKey
	teacherContexts map[int][]CourseContext
	rankCache       map[string]rankResult
}

func newMatcher(teacherID int, facts Facts) *matcher {
	m := &matcher{
		teacherID: teacherID, facts: facts, students: map[int]StudentFact{}, courses: map[int]CourseFact{},
		enrollments: map[studentCourse]EnrollmentFact{}, names: map[int]nameKey{}, teacherContexts: map[int][]CourseContext{}, rankCache: map[string]rankResult{},
	}
	for _, student := range facts.Students {
		m.students[student.ID] = student
		m.names[student.ID] = normalizeName(student.DisplayName)
	}
	for _, course := range facts.Courses {
		m.courses[course.ID] = course
	}
	for _, enrollment := range facts.Enrollments {
		m.enrollments[studentCourse{enrollment.StudentID, enrollment.CourseID}] = enrollment
		if course, ok := m.courses[enrollment.CourseID]; ok && course.TeacherID == teacherID {
			m.teacherContexts[enrollment.StudentID] = append(m.teacherContexts[enrollment.StudentID], CourseContext{
				CourseID: course.ID, Name: course.Name, CourseActive: course.Active, EnrollmentActive: enrollment.Active,
			})
		}
	}
	for _, contexts := range m.teacherContexts {
		sort.Slice(contexts, func(i, j int) bool {
			if contexts[i].Name != contexts[j].Name {
				return contexts[i].Name < contexts[j].Name
			}
			return contexts[i].CourseID < contexts[j].CourseID
		})
	}
	return m
}

// Match produces a fresh, stateless review without modifying the parsed data
// or database facts. Callers must revalidate the original source before writes.
func Match(ctx context.Context, preview journalimport.Preview, decisions Decisions, facts Facts) (Result, error) {
	choices, err := validateRequest(preview, decisions)
	if err != nil {
		return Result{}, err
	}
	if len(facts.Students) > MaxDirectoryStudents || len(facts.Courses) > MaxDirectoryCourses || len(facts.Enrollments) > MaxEnrollments {
		return Result{}, journalimport.ErrLimitExceeded
	}
	uniqueNames := map[string]bool{}
	rowCount := 0
	for _, block := range preview.Blocks {
		rowCount += len(block.Students)
		for _, student := range block.Students {
			uniqueNames[student.RawName] = true
		}
	}
	if len(uniqueNames)*len(facts.Students)+(rowCount+len(preview.Blocks))*len(facts.Courses) > MaxMatchingPairs {
		return Result{}, journalimport.ErrLimitExceeded
	}
	m := newMatcher(preview.TeacherID, facts)
	result := Result{Blocks: make([]BlockMatch, 0, len(preview.Blocks)), ParsingWarnings: []ParsingReview{}}
	candidateCount := 0
	for _, block := range preview.Blocks {
		if err := ctx.Err(); err != nil {
			return Result{}, err
		}
		key := BlockKey{block.SourceSheet, block.SourceStartRow}
		matched, err := m.matchBlock(ctx, block, choices[key])
		if err != nil {
			return Result{}, err
		}
		candidateCount += len(matched.Candidates)
		for _, student := range matched.Students {
			candidateCount += len(student.Candidates)
		}
		if candidateCount > maxResultCandidates {
			return Result{}, journalimport.ErrLimitExceeded
		}
		result.Blocks = append(result.Blocks, matched)
	}
	flagOverlaps(&result)
	if err := reviewParsing(preview, decisions, &result); err != nil {
		return Result{}, err
	}
	summarize(&result)
	return result, nil
}

func (m *matcher) matchBlock(ctx context.Context, block journalimport.Block, decision BlockDecision) (BlockMatch, error) {
	result := BlockMatch{
		BlockKey: BlockKey{block.SourceSheet, block.SourceStartRow}, SourceLabel: block.SourceLabel, LessonType: block.LessonType,
		Students: []StudentMatch{}, Candidates: []CourseCandidate{}, Warnings: []Warning{}, ParsingWarnings: []ParsingReview{},
	}
	studentChoices := map[int]StudentDecision{}
	for _, choice := range decision.Students {
		studentChoices[choice.SourceRow] = choice
	}
	for _, student := range block.Students {
		if err := ctx.Err(); err != nil {
			return BlockMatch{}, err
		}
		result.Students = append(result.Students, m.matchStudent(student.RawName, student.SourceRow, studentChoices[student.SourceRow]))
	}
	included := []int{}
	allStudentsResolved := true
	for i, student := range result.Students {
		if !student.Excluded {
			included = append(included, i)
			if student.Status != "matched" || !m.students[student.StudentID].Active {
				allStudentsResolved = false
			}
		}
	}
	result.Excluded = len(result.Students) > 0 && len(included) == 0
	if result.Excluded {
		result.CourseStatus = "excluded"
		return result, nil
	}

	matchedCount := 0
	for _, i := range included {
		if result.Students[i].Status == "matched" && m.students[result.Students[i].StudentID].Active {
			matchedCount++
		}
	}
	eligible := []int{}
	for _, course := range m.facts.Courses {
		if course.TeacherID != m.teacherID || course.Type != block.LessonType {
			continue
		}
		candidate := m.courseCandidate(course, block.LessonType, result.Students, included)
		result.Candidates = append(result.Candidates, candidate)
		if course.Active && candidate.ValidEnrollments == matchedCount {
			eligible = append(eligible, course.ID)
		}
	}
	if decision.CourseID != nil {
		result.CourseID = *decision.CourseID
		if course, ok := m.courses[result.CourseID]; ok && (course.TeacherID != m.teacherID || course.Type != block.LessonType) {
			result.Candidates = append(result.Candidates, m.courseCandidate(course, block.LessonType, result.Students, included))
		}
	} else if len(included) > 0 && allStudentsResolved && len(eligible) == 1 {
		result.CourseID = eligible[0]
	}
	sort.Slice(result.Candidates, func(i, j int) bool {
		a, b := result.Candidates[i], result.Candidates[j]
		if a.Active != b.Active {
			return a.Active
		}
		if a.ValidEnrollments != b.ValidEnrollments {
			return a.ValidEnrollments > b.ValidEnrollments
		}
		if a.Name != b.Name {
			return a.Name < b.Name
		}
		return a.ID < b.ID
	})

	course, found := m.courses[result.CourseID]
	switch {
	case result.CourseID == 0 && len(eligible) > 0:
		result.CourseStatus = "ambiguous"
		result.Warnings = append(result.Warnings, Warning{Code: "courseSelectionRequired"})
	case result.CourseID == 0:
		result.CourseStatus = "no_compatible_course"
		result.Warnings = append(result.Warnings, Warning{Code: "noCompatibleCourse"})
	case !found:
		result.CourseStatus = "no_compatible_course"
		result.Warnings = append(result.Warnings, Warning{Code: "courseNotFound"})
	default:
		result.CourseStatus = "matched"
		if course.TeacherID != m.teacherID {
			result.Warnings = append(result.Warnings, Warning{Code: "wrongTeacher"})
		}
		if course.Type != block.LessonType {
			result.Warnings = append(result.Warnings, Warning{Code: "wrongLessonType"})
		}
		if !course.Active {
			result.Warnings = append(result.Warnings, Warning{Code: "inactiveCourse"})
		}
		if len(result.Warnings) > 0 {
			result.CourseStatus = "no_compatible_course"
		}
	}

	byStudent := map[int][]int{}
	for _, i := range included {
		student := &result.Students[i]
		student.Enrollment = m.enrollmentMatch(*student, course, block.LessonType)
		if student.Status == "matched" && student.StudentID > 0 {
			byStudent[student.StudentID] = append(byStudent[student.StudentID], i)
		}
	}
	for _, indexes := range byStudent {
		if len(indexes) < 2 {
			continue
		}
		for _, i := range indexes {
			result.Students[i].Warnings = append(result.Students[i].Warnings, Warning{Code: "duplicateStudent"})
		}
	}
	if block.LessonType == journalimport.Individual && len(byStudent) > 1 {
		result.Warnings = append(result.Warnings, Warning{Code: "individualMultipleStudents"})
	}
	return result, nil
}

func (m *matcher) courseCandidate(course CourseFact, lessonType journalimport.LessonType, students []StudentMatch, included []int) CourseCandidate {
	valid := 0
	for _, i := range included {
		if m.enrollmentMatch(students[i], course, lessonType).Status == "valid" {
			valid++
		}
	}
	return CourseCandidate{ID: course.ID, Name: course.Name, Type: course.Type, Active: course.Active, ValidEnrollments: valid, BelongsToTeacher: course.TeacherID == m.teacherID}
}

func (m *matcher) enrollmentMatch(student StudentMatch, course CourseFact, lessonType journalimport.LessonType) EnrollmentMatch {
	result := EnrollmentMatch{Status: "unresolved"}
	if student.Status != "matched" || course.ID == 0 {
		return result
	}
	if course.TeacherID != m.teacherID || course.Type != lessonType {
		result.Status = "incompatible"
		return result
	}
	enrollment, ok := m.enrollments[studentCourse{student.StudentID, course.ID}]
	if !ok {
		result.Status = "missing"
		return result
	}
	result.EnrollmentID, result.BillingMode = enrollment.ID, enrollment.BillingMode
	if !m.students[student.StudentID].Active || !course.Active || !enrollment.Active {
		result.Status = "inactive"
	} else if enrollment.BillingMode != "per_lesson" && enrollment.BillingMode != "subscription" {
		result.Status = "incompatible"
	} else {
		result.Status = "valid"
	}
	return result
}

// Attendance is stored monthly per student/course. Distinct blocks for the
// same pair are potentially overlapping even when their lesson dates differ.
func flagOverlaps(result *Result) {
	type location struct{ block, student int }
	pairs := map[studentCourse][]location{}
	for b, block := range result.Blocks {
		if block.CourseID <= 0 {
			continue
		}
		for i, student := range block.Students {
			if !student.Excluded && student.Status == "matched" && student.StudentID > 0 {
				key := studentCourse{student.StudentID, block.CourseID}
				pairs[key] = append(pairs[key], location{b, i})
			}
		}
	}
	for _, locations := range pairs {
		blocks := []int{}
		for _, position := range locations {
			if len(blocks) == 0 || blocks[len(blocks)-1] != position.block {
				blocks = append(blocks, position.block)
			}
		}
		if len(blocks) < 2 {
			continue
		}
		for _, position := range locations {
			warning := Warning{Code: "overlappingBlocks"}
			for _, index := range blocks {
				if index != position.block {
					warning.RelatedBlocks = append(warning.RelatedBlocks, result.Blocks[index].BlockKey)
					if len(warning.RelatedBlocks) == 5 {
						break
					}
				}
			}
			student := &result.Blocks[position.block].Students[position.student]
			student.Warnings = append(student.Warnings, warning)
		}
	}
}
