package teacherhours

import (
	"sort"
	"strconv"
	"strings"

	"langschool/internal/journalimport"
	"langschool/internal/money"
)

type evaluation struct {
	Review
	group, individual int64
	hasEvidence       bool
	decisions         map[string]EvidenceDecision
	exclusions        map[string]LessonExclusion
	acknowledged      map[string]bool
	resolved          map[string]bool
}

func calculate(sources []sourceEvidence, req Request) (evaluation, error) {
	e := evaluation{Review: Review{Ready: len(sources) > 0, Request: Request{SourceIDs: req.SourceIDs, UseCurrentRate: req.UseCurrentRate}, Issues: []Issue{}, Lessons: []Lesson{}, Overlaps: []Overlap{}, CourseTotals: []CourseTotal{}}, decisions: map[string]EvidenceDecision{}, exclusions: map[string]LessonExclusion{}, acknowledged: map[string]bool{}, resolved: map[string]bool{}}
	for _, d := range req.Decisions {
		d.Reason = strings.TrimSpace(d.Reason)
		if d.ID == "" || e.decisions[d.ID].ID != "" || (d.Action != "include" && d.Action != "exclude") || d.Reason == "" || len(d.Reason) > 1000 {
			return e, ErrInvalidDecision
		}
		e.decisions[d.ID] = d
	}
	for _, d := range req.LessonExclusions {
		d.Reason = strings.TrimSpace(d.Reason)
		if d.ID == "" || e.exclusions[d.ID].ID != "" || d.Reason == "" || len(d.Reason) > 1000 {
			return e, ErrInvalidDecision
		}
		e.exclusions[d.ID] = d
	}
	for _, id := range req.AcknowledgedOverlaps {
		if id == "" || e.acknowledged[id] {
			return e, ErrInvalidDecision
		}
		e.acknowledged[id] = true
	}
	for _, source := range sources {
		for _, issue := range source.issues {
			e.resolve(issue)
		}
		for _, block := range source.blocks {
			if err := e.addBlock(block); err != nil {
				return e, err
			}
		}
	}
	if len(e.Lessons) > 20000 {
		return e, ErrLimit
	}
	if err := e.findOverlaps(); err != nil {
		return e, err
	}
	if !e.hasEvidence {
		e.Ready = false
	} else {
		total := e.group + e.individual
		e.GroupHours, e.IndividualHours, e.TotalHours = hourValue(&e.group), hourValue(&e.individual), hourValue(&total)
	}
	// Only decisions applicable to the resulting evidence are persisted. A
	// decision on a now-excluded parent cannot approve another source or row.
	sort.Slice(e.Request.Decisions, func(i, j int) bool { return e.Request.Decisions[i].ID < e.Request.Decisions[j].ID })
	sort.Slice(e.Request.LessonExclusions, func(i, j int) bool { return e.Request.LessonExclusions[i].ID < e.Request.LessonExclusions[j].ID })
	sort.Strings(e.Request.AcknowledgedOverlaps)
	sort.Slice(e.CourseTotals, func(i, j int) bool {
		a, b := e.CourseTotals[i], e.CourseTotals[j]
		if a.CourseName != b.CourseName {
			return a.CourseName < b.CourseName
		}
		if a.CourseID != b.CourseID {
			return a.CourseID < b.CourseID
		}
		return a.Type < b.Type
	})
	return e, nil
}

// resolve records the evidence decision. A missing or invalid decision blocks
// confirmation and contributes no duration from that evidence.
func (e *evaluation) resolve(issue Issue) bool {
	if included, seen := e.resolved[issue.ID]; seen {
		return included
	}
	d, ok := e.decisions[issue.ID]
	if ok && (d.Action == "exclude" || issue.CanInclude) {
		issue.Decision = &d
		e.Request.Decisions = append(e.Request.Decisions, d)
	} else {
		e.Ready = false
	}
	e.Issues = append(e.Issues, issue)
	included := issue.Decision != nil && d.Action == "include"
	e.resolved[issue.ID] = included
	return included
}

func (e *evaluation) addBlock(block evidenceBlock) error {
	if block.issue != nil && !e.resolve(*block.issue) {
		return nil
	}
	if len(block.columns) == 0 || len(block.rows) == 0 {
		code := "noLessonDates"
		if len(block.rows) == 0 {
			code = "noStudentRows"
		}
		e.resolve(issueAt(block.location, code, false))
		return nil
	}
	rowIncluded := map[int]bool{}
	rowsReviewed := false
	for _, column := range block.columns {
		loc := block.location
		loc.Column = column.id
		lesson := Lesson{Location: loc, ID: lessonIdentity(loc), Date: column.date, CourseID: block.courseID, CourseName: block.courseName, Type: block.lessonType, Rows: []LessonRow{}, Complete: true}
		if exclusion, ok := e.exclusions[lesson.ID]; ok {
			e.Request.LessonExclusions = append(e.Request.LessonExclusions, exclusion)
			lesson.Excluded, lesson.ExclusionReason = true, exclusion.Reason
			for _, row := range block.rows {
				lesson.Rows = append(lesson.Rows, LessonRow{Row: row.id, Name: row.name, StudentID: row.studentID, Hours: hourValue(row.cells[column.id].quarters)})
			}
			e.Lessons = append(e.Lessons, lesson)
			continue
		}
		if column.issue != nil && !e.resolve(*column.issue) {
			lesson.Complete = false
			if d, ok := e.decisions[column.issue.ID]; ok && d.Action == "exclude" {
				lesson.Excluded, lesson.ExclusionReason, lesson.Complete = true, d.Reason, true
			}
			e.Lessons = append(e.Lessons, lesson)
			continue
		}
		if !rowsReviewed {
			for _, row := range block.rows {
				rowIncluded[row.id] = row.issue == nil || e.resolve(*row.issue)
			}
			rowsReviewed = true
		}
		maxHours, included := int64(0), 0
		for _, row := range block.rows {
			cell := row.cells[column.id]
			item := LessonRow{Row: row.id, Name: row.name, StudentID: row.studentID, Hours: hourValue(cell.quarters), Included: rowIncluded[row.id]}
			if item.Included && cell.quarters == nil {
				at := loc
				at.Row = row.id
				issue := issueAt(at, "invalidEntry", false)
				issue.StudentName = row.name
				issue.Values = []EvidenceValue{{Column: column.id, Date: column.date, RawValue: cell.raw}}
				e.resolve(issue)
				item.Included = false
				if d, ok := e.decisions[issue.ID]; !ok || d.Action != "exclude" {
					lesson.Complete = false
				}
			} else if !item.Included && row.issue != nil {
				if _, ok := e.decisions[row.issue.ID]; !ok {
					lesson.Complete = false
				}
			}
			if item.Included {
				included++
				maxHours = max(maxHours, *cell.quarters)
			}
			lesson.Rows = append(lesson.Rows, item)
		}
		if included == 0 || (block.lessonType == journalimport.Individual && included > 1) {
			code := "noLessonEvidence"
			if included > 1 {
				code = "ambiguousIndividual"
			}
			issue := issueAt(loc, code, false)
			e.resolve(issue)
			if d, ok := e.decisions[issue.ID]; ok && d.Action == "exclude" {
				lesson.Excluded, lesson.ExclusionReason, lesson.Complete = true, d.Reason, true
			} else {
				lesson.Complete = false
			}
			e.Lessons = append(e.Lessons, lesson)
			continue
		}
		lesson.Hours = hourValue(&maxHours)
		e.Lessons = append(e.Lessons, lesson)
		e.hasEvidence = true
		if maxHours > maxSafeInteger-e.group-e.individual {
			return ErrRange
		}
		if block.lessonType == journalimport.Group {
			e.group += maxHours
		} else {
			e.individual += maxHours
		}
		found := false
		for i := range e.CourseTotals {
			total := &e.CourseTotals[i]
			if total.CourseID == block.courseID && total.CourseName == block.courseName && total.Type == block.lessonType {
				total.Hours += *lesson.Hours
				found = true
				break
			}
		}
		if !found {
			e.CourseTotals = append(e.CourseTotals, CourseTotal{CourseID: block.courseID, CourseName: block.courseName, Type: block.lessonType, Hours: *lesson.Hours})
		}
	}
	return nil
}

func (e *evaluation) findOverlaps() error {
	index := map[string][]int{}
	seen := map[string]bool{}
	for i, lesson := range e.Lessons {
		if lesson.Excluded || lesson.Hours == nil {
			continue
		}
		keys := map[string]bool{}
		if strings.HasPrefix(lesson.SourceSheet, "photo:") {
			keys["photo-column:"+lesson.SourceSheet+":"+strconv.Itoa(lesson.Block)+":"+strconv.Itoa(lesson.Column)] = true
			keys["photo-date:"+lesson.SourceSheet+":"+lesson.Date] = true
		}
		if lesson.CourseID > 0 && *lesson.Hours > 0 {
			keys["course:"+strconv.Itoa(lesson.CourseID)+":"+lesson.Date] = true
		}
		for _, row := range lesson.Rows {
			if !row.Included || *lesson.Hours == 0 {
				continue
			}
			if row.StudentID > 0 {
				keys["student:"+strconv.Itoa(row.StudentID)+":"+lesson.Date] = true
			}
			if name := strings.ToLower(strings.Join(strings.Fields(row.Name), " ")); name != "" {
				keys["name:"+name+":"+lesson.Date] = true
			}
		}
		for key := range keys {
			for _, j := range index[key] {
				other := e.Lessons[j]
				if lesson.ImportID == other.ImportID {
					continue
				}
				id := identity(other.ID, lesson.ID)
				if seen[id] {
					continue
				}
				seen[id] = true
				exact := strings.HasPrefix(lesson.SourceSheet, "photo:") && lesson.SourceSheet == other.SourceSheet && lesson.Block == other.Block && lesson.Column == other.Column
				ack := !exact && e.acknowledged[id]
				if ack {
					e.Request.AcknowledgedOverlaps = append(e.Request.AcknowledgedOverlaps, id)
				} else {
					e.Ready = false
				}
				e.Overlaps = append(e.Overlaps, Overlap{ID: id, FirstLessonID: other.ID, SecondLessonID: lesson.ID, Exact: exact, Acknowledged: ack})
				if len(e.Overlaps) > 5000 {
					return ErrLimit
				}
			}
			index[key] = append(index[key], i)
		}
	}
	sort.Slice(e.Overlaps, func(i, j int) bool { return e.Overlaps[i].ID < e.Overlaps[j].ID })
	return nil
}

func compensation(q, rate int64) (int64, error) {
	if rate < 0 || rate > maxSafeInteger {
		return 0, ErrInvalidRate
	}
	if q < 0 || (rate > 0 && q > maxSafeInteger/rate) {
		return 0, ErrRange
	}
	return money.MulFloatToCents(float64(q)/4, rate), nil
}
