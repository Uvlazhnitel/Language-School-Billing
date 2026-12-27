package journalmatch

import (
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/agext/levenshtein"
	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

type nameKey struct {
	written   string
	exact     string
	plain     string
	plainText string
	tokens    []string
}

func normalizeName(value string) nameKey {
	written := norm.NFC.String(cases.Fold().String(strings.Join(strings.Fields(value), " ")))
	plainText := norm.NFC.String(strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Mn, r) {
			return -1
		}
		return r
	}, norm.NFD.String(written)))
	return nameKey{
		written: written, exact: rotatedName(written), plain: rotatedName(plainText),
		plainText: plainText, tokens: strings.Fields(plainText),
	}
}

// First name and surname can each contain multiple words. Rotations preserve
// the token order within both parts instead of sorting arbitrary words.
func rotatedName(name string) string {
	tokens := strings.Fields(name)
	best := name
	if len(tokens) > 12 {
		return best
	}
	for i := 1; i < len(tokens); i++ {
		candidate := strings.Join(tokens[i:], " ") + " " + strings.Join(tokens[:i], " ")
		if candidate < best {
			best = candidate
		}
	}
	return best
}

const (
	noMatch = iota
	partialMatch
	similarMatch
	exactMatch
)

var nearOneEdit = levenshtein.NewParams().MaxCost(1)
var nearTwoEdits = levenshtein.NewParams().MaxCost(2)

func nameMatch(query, candidate nameKey) int {
	if query.exact == "" || candidate.exact == "" {
		return noMatch
	}
	if query.exact == candidate.exact {
		return exactMatch
	}
	if query.plain == candidate.plain && len(query.tokens) > 1 {
		return similarMatch
	}
	if len(query.tokens) >= 2 && len(candidate.tokens) >= 2 && len(query.tokens) == len(candidate.tokens) {
		length := utf8.RuneCountInString(query.plain)
		candidateLength := utf8.RuneCountInString(candidate.plain)
		if length >= 5 && length <= 128 && candidateLength <= 128 {
			threshold, params := 1, nearOneEdit
			if length >= 12 && candidateLength >= 12 {
				threshold, params = 2, nearTwoEdits
			}
			if candidateLength-length <= threshold && length-candidateLength <= threshold && levenshtein.Distance(query.plain, candidate.plain, params) <= threshold {
				return similarMatch
			}
		}
	}
	// Partial names provide suggestions but never block an otherwise clear full-name match.
	if len(query.tokens) == 1 {
		length := utf8.RuneCountInString(query.plain)
		for _, token := range candidate.tokens {
			if token == query.plain {
				return partialMatch
			}
			// A misspelled first name or surname is still only a suggestion.
			tokenLength := utf8.RuneCountInString(token)
			if length >= 4 && length <= 128 && tokenLength >= 4 && tokenLength-length <= 1 && length-tokenLength <= 1 && levenshtein.Distance(query.plain, token, nearOneEdit) <= 1 {
				return partialMatch
			}
		}
	} else if strings.Contains(candidate.plainText, query.plainText) || strings.Contains(query.plainText, candidate.plainText) {
		return partialMatch
	}
	return noMatch
}

type rankResult struct {
	items []rankedStudent
	total int
}

type rankedStudent struct {
	id       int
	quality  int
	priority int
	name     string
}

func (m *matcher) rankStudents(query string, search bool) []rankedStudent {
	key := normalizeName(query)
	idQuery, _ := strconv.Atoi(strings.TrimSpace(query))
	ranked := []rankedStudent{}
	for _, student := range m.facts.Students {
		candidateName := m.names[student.ID]
		quality := nameMatch(key, candidateName)
		if search && idQuery > 0 && student.ID == idQuery {
			quality = exactMatch
		} else if search && quality == noMatch && strings.Contains(candidateName.plainText, key.plainText) {
			quality = partialMatch
		}
		if quality == noMatch {
			continue
		}
		priority := 0
		for _, course := range m.teacherContexts[student.ID] {
			if priority == 0 {
				priority = 1
			}
			if course.CourseActive && course.EnrollmentActive {
				priority = 2
				break
			}
		}
		if student.Active {
			priority += 3
		}
		ranked = append(ranked, rankedStudent{id: student.ID, quality: quality, priority: priority, name: candidateName.written})
	}
	sort.Slice(ranked, func(i, j int) bool {
		a, b := ranked[i], ranked[j]
		if a.quality != b.quality {
			return a.quality > b.quality
		}
		if a.priority != b.priority {
			return a.priority > b.priority
		}
		if a.name != b.name {
			return a.name < b.name
		}
		return a.id < b.id
	})
	return ranked
}

func (m *matcher) studentCandidate(id int) StudentCandidate {
	student := m.students[id]
	contexts := m.teacherContexts[id]
	if contexts == nil {
		contexts = []CourseContext{}
	}
	return StudentCandidate{ID: id, DisplayName: student.DisplayName, Active: student.Active, TeacherCourses: contexts}
}

func (m *matcher) matchStudent(studentName string, row int, decision StudentDecision) StudentMatch {
	result := StudentMatch{SourceRow: row, RawName: studentName, Status: "not_found", Candidates: []StudentCandidate{}, Warnings: []Warning{}, Enrollment: EnrollmentMatch{Status: "unresolved"}}
	ranking, ok := m.rankCache[studentName]
	if !ok {
		all := m.rankStudents(studentName, false)
		ranking = rankResult{items: append([]rankedStudent(nil), all[:min(len(all), maxCandidates)]...), total: len(all)}
		m.rankCache[studentName] = ranking
	}
	ranked := ranking.items
	result.CandidateCount = ranking.total
	for _, candidate := range ranked {
		result.Candidates = append(result.Candidates, m.studentCandidate(candidate.id))
	}
	if len(ranked) > 0 {
		result.Status = "ambiguous"
		conflicting := len(ranked) > 1 && (ranked[1].quality >= similarMatch || len(strings.Fields(studentName)) == 1)
		if ranked[0].quality == exactMatch && m.students[ranked[0].id].Active && !conflicting {
			result.StudentID, result.Status = ranked[0].id, "matched"
		}
	}
	if decision.StudentID != nil {
		result.StudentID = *decision.StudentID
		switch {
		case result.StudentID == 0:
			result.Status = "not_found"
		case m.students[result.StudentID].ID == 0:
			result.Status = "not_found"
			result.Warnings = append(result.Warnings, Warning{Code: "studentNotFound"})
		default:
			result.Status = "matched"
			found := false
			for _, candidate := range result.Candidates {
				found = found || candidate.ID == result.StudentID
			}
			if !found {
				result.Candidates = append(result.Candidates, m.studentCandidate(result.StudentID))
			}
		}
	}
	if student, ok := m.students[result.StudentID]; ok {
		result.DisplayName = student.DisplayName
		if !student.Active {
			result.Warnings = append(result.Warnings, Warning{Code: "inactiveStudent"})
		}
	}
	if decision.Excluded {
		result.Excluded = true
		result.ExclusionReason = strings.TrimSpace(decision.ExclusionReason)
		result.Status = "excluded"
		result.Warnings = []Warning{}
		if result.ExclusionReason == "" {
			result.Warnings = append(result.Warnings, Warning{Code: "exclusionReasonRequired"})
		}
	}
	return result
}

func SearchStudents(facts Facts, teacherID int, query string, offset int) (StudentSearchResult, error) {
	query = strings.TrimSpace(query)
	if normalizeName(query).plainText == "" || utf8.RuneCountInString(query) > 128 || offset < 0 || offset > MaxDirectoryStudents {
		return StudentSearchResult{}, ErrInvalidReview
	}
	m := newMatcher(teacherID, facts)
	ranked := m.rankStudents(query, true)
	result := StudentSearchResult{Candidates: []StudentCandidate{}, Total: len(ranked)}
	if offset < len(ranked) {
		for _, item := range ranked[offset:min(len(ranked), offset+SearchPageSize)] {
			result.Candidates = append(result.Candidates, m.studentCandidate(item.id))
		}
	}
	return result, nil
}
