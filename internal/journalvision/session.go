package journalvision

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"langschool/internal/journalimport"
)

const maxSessions = 24
const maxAttempts = 40

type sessionRecord struct {
	state     Session
	owner     int
	originals map[string]Extraction
	timer     *time.Timer
	cancel    context.CancelFunc
	busy      bool
}

// Store owns short-lived extraction state. It retains structured values only,
// while a prepared financial import remains durable in the existing database.
type Store struct {
	mu       sync.Mutex
	provider Provider
	sessions map[string]*sessionRecord
	jobs     chan struct{}
	ttl      time.Duration
}

func NewStore(provider Provider) *Store {
	return &Store{provider: provider, sessions: map[string]*sessionRecord{}, jobs: make(chan struct{}, 2), ttl: SessionTTL}
}
func (s *Store) Enabled() bool { return s != nil && s.provider != nil }

func copySession(state Session) (*Session, error) {
	data, err := json.Marshal(state)
	if err != nil {
		return nil, err
	}
	var result Session
	if err = json.Unmarshal(data, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

func (s *Store) findLocked(owner int, id string) (*sessionRecord, error) {
	record := s.sessions[id]
	if record == nil || record.owner != owner || !time.Now().Before(record.state.ExpiresAt) {
		return nil, ErrSession
	}
	return record, nil
}
func (s *Store) expire(id string, expected *sessionRecord) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.sessions[id] == expected {
		if expected.cancel != nil {
			expected.cancel()
		}
		delete(s.sessions, id)
	}
}

func (s *Store) reserve(ctx context.Context) error {
	select {
	case s.jobs <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	default:
		return ErrBusy
	}
}
func (s *Store) release() { <-s.jobs }

func (s *Store) Recognize(ctx context.Context, owner int, meta journalimport.Metadata, images []Image) (*Session, journalimport.AIUsage, error) {
	if !s.Enabled() {
		return nil, journalimport.AIUsage{}, ErrDisabled
	}
	fingerprint, err := Fingerprint(images)
	if err != nil {
		return nil, journalimport.AIUsage{}, err
	}
	if err = s.reserve(ctx); err != nil {
		return nil, journalimport.AIUsage{}, err
	}
	defer s.release()
	s.mu.Lock()
	for _, record := range s.sessions {
		existing := record.state.Metadata
		if record.owner != owner || existing.TeacherID != meta.TeacherID || existing.Year != meta.Year || existing.Month != meta.Month || record.state.SourceFingerprint != fingerprint || !time.Now().Before(record.state.ExpiresAt) {
			continue
		}
		if record.busy {
			s.mu.Unlock()
			return nil, journalimport.AIUsage{}, ErrBusy
		}
		// The repeated request may have reordered the selected photos. Keep
		// extraction identities and map the returned pages to the new input order.
		pages := make([]Page, 0, len(images))
		for _, img := range images {
			for _, page := range record.state.Pages {
				if page.Hash == img.Hash {
					pages = append(pages, page)
					break
				}
			}
		}
		if !reflect.DeepEqual(pages, record.state.Pages) {
			record.state.Pages = pages
			record.state.Revision++
			normalizeSession(&record.state)
		}
		result, err := copySession(record.state)
		s.mu.Unlock()
		return result, journalimport.AIUsage{}, err
	}
	if len(s.sessions) >= maxSessions {
		s.mu.Unlock()
		return nil, journalimport.AIUsage{}, ErrBusy
	}
	meta.SourceType = journalimport.PhotoSourceType
	meta.SourceFilename = images[0].Name
	pages := make([]Page, 0, len(images))
	for _, img := range images {
		pages = append(pages, Page{PageEdit: PageEdit{Hash: img.Hash, Blocks: []Block{}}, Filename: img.Name, Status: "pending", Issues: []Issue{}, Totals: []BlockTotal{}})
	}
	jobCtx, cancel := context.WithTimeout(ctx, 6*time.Minute)
	record := &sessionRecord{state: Session{ID: uuid.NewString(), Revision: 1, Metadata: meta, SourceFingerprint: fingerprint, ExpiresAt: time.Now().Add(s.ttl), Pages: pages, Overlaps: []Overlap{}}, owner: owner, originals: map[string]Extraction{}, cancel: cancel, busy: true}
	id := record.state.ID
	record.timer = time.AfterFunc(s.ttl, func() { s.expire(id, record) })
	s.sessions[id] = record
	s.mu.Unlock()
	defer cancel()
	var usage journalimport.AIUsage
	for _, img := range images {
		if jobCtx.Err() != nil {
			break
		}
		delta, recognitionErr := s.recognizePage(jobCtx, record, img)
		addUsage(&usage, delta)
		if errors.Is(recognitionErr, ErrProviderAuth) || errors.Is(recognitionErr, ErrProviderLimit) {
			break
		}
	}
	return s.finish(record, usage)
}

func (s *Store) Retry(ctx context.Context, owner int, id string, revision int, img Image) (*Session, journalimport.AIUsage, error) {
	if !s.Enabled() {
		return nil, journalimport.AIUsage{}, ErrDisabled
	}
	if err := s.reserve(ctx); err != nil {
		return nil, journalimport.AIUsage{}, err
	}
	defer s.release()
	s.mu.Lock()
	record, err := s.findLocked(owner, id)
	if err != nil {
		s.mu.Unlock()
		return nil, journalimport.AIUsage{}, err
	}
	if record.busy {
		s.mu.Unlock()
		return nil, journalimport.AIUsage{}, ErrBusy
	}
	if record.state.Revision != revision {
		s.mu.Unlock()
		return nil, journalimport.AIUsage{}, ErrRevision
	}
	if record.state.Usage.Requests >= maxAttempts {
		s.mu.Unlock()
		return nil, journalimport.AIUsage{}, ErrLimit
	}
	found := false
	for _, page := range record.state.Pages {
		if page.Hash == img.Hash {
			found = true
			break
		}
	}
	if !found {
		s.mu.Unlock()
		return nil, journalimport.AIUsage{}, ErrCorrection
	}
	jobCtx, cancel := context.WithTimeout(ctx, 90*time.Second)
	record.busy = true
	record.cancel = cancel
	s.mu.Unlock()
	defer cancel()
	usage, _ := s.recognizePage(jobCtx, record, img)
	return s.finish(record, usage)
}

func addUsage(total *journalimport.AIUsage, delta journalimport.AIUsage) {
	if delta.Model != "" {
		total.Model = delta.Model
	}
	if delta.Requests > 0 {
		total.Requests += delta.Requests
	}
	if delta.InputTokens > 0 {
		total.InputTokens += delta.InputTokens
	}
	if delta.OutputTokens > 0 {
		total.OutputTokens += delta.OutputTokens
	}
}

func (s *Store) recognizePage(ctx context.Context, record *sessionRecord, img Image) (journalimport.AIUsage, error) {
	pageCtx, cancel := context.WithTimeout(ctx, 90*time.Second)
	extraction, usage, err := s.provider.Recognize(pageCtx, img)
	cancel()
	if usage.Requests <= 0 {
		usage.Requests = 1
	}
	if err == nil {
		extraction, err = validateExtraction(extraction)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.sessions[record.state.ID] != record {
		return usage, ErrSession
	}
	for i := range record.state.Pages {
		page := &record.state.Pages[i]
		if page.Hash != img.Hash {
			continue
		}
		addUsage(&page.Usage, usage)
		addUsage(&record.state.Usage, usage)
		if err == nil {
			// Preserve the original provider transcript separately from the editable
			// copy. Re-recognition replaces only the selected page.
			data, marshalErr := json.Marshal(extraction)
			var original Extraction
			if marshalErr != nil || json.Unmarshal(data, &original) != nil {
				err = ErrInvalidResponse
			} else {
				record.originals[page.Hash] = original
				page.Status = "recognized"
				page.ErrorCode = ""
				page.Incomplete = extraction.Incomplete
				page.PageEdit = PageEdit{Hash: page.Hash, Blocks: extraction.Blocks}
			}
		}
		if err != nil {
			// A failed explicit re-recognition must not discard an existing success.
			// Keep previously edited data and expose the retry failure.
			if page.Status != "recognized" {
				page.Status = "failed"
				page.Blocks = []Block{}
				page.Confirmed = false
			}
			page.Confirmed = false
			page.ErrorCode = ErrorCode(err)
		}
		record.state.Revision++
		record.state.OverlapsConfirmed = false
		break
	}
	return usage, err
}

func (s *Store) finish(record *sessionRecord, usage journalimport.AIUsage) (*Session, journalimport.AIUsage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.sessions[record.state.ID] != record {
		return nil, usage, ErrSession
	}
	record.busy = false
	record.cancel = nil
	normalizeSession(&record.state)
	result, err := copySession(record.state)
	return result, usage, err
}

func (s *Store) Review(owner int, id string, request ReviewRequest) (*Session, error) {
	if !s.Enabled() {
		return nil, ErrDisabled
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	record, err := s.findLocked(owner, id)
	if err != nil {
		return nil, err
	}
	if record.busy {
		return nil, ErrBusy
	}
	if record.state.Revision != request.Revision {
		return nil, ErrRevision
	}
	if len(request.Pages) != len(record.state.Pages) {
		return nil, ErrCorrection
	}
	pages := make([]Page, 0, len(request.Pages))
	changed := false
	for i, edit := range request.Pages {
		page, edited, err := reconcilePage(record.state.Pages[i], edit)
		if err != nil {
			return nil, err
		}
		pages = append(pages, page)
		changed = changed || edited
	}
	record.state.Pages = pages
	// Acknowledgments apply to the previously reviewed contents. In particular,
	// a new overlap after an edit requires another explicit confirmation.
	record.state.OverlapsConfirmed = request.ConfirmOverlaps && !changed
	record.state.Revision++
	normalizeSession(&record.state)
	return copySession(record.state)
}

func (s *Store) Trusted(owner int, id string, revision int) (*journalimport.Preview, *journalimport.PhotoSource, string, error) {
	if !s.Enabled() {
		return nil, nil, "", ErrDisabled
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	record, err := s.findLocked(owner, id)
	if err != nil {
		return nil, nil, "", err
	}
	if record.busy {
		return nil, nil, "", ErrBusy
	}
	if record.state.Revision != revision {
		return nil, nil, "", ErrRevision
	}
	if !record.state.Ready || record.state.Preview == nil {
		return nil, nil, "", ErrIncomplete
	}
	state, err := copySession(record.state)
	if err != nil {
		return nil, nil, "", err
	}
	included := map[string]bool{}
	for _, block := range state.Preview.Blocks {
		included[strings.TrimPrefix(block.SourceSheet, "photo:")] = true
	}
	source := &journalimport.PhotoSource{RecognitionID: id, Revision: revision, Images: []journalimport.PhotoImage{}, Usage: state.Usage}
	for _, page := range state.Pages {
		reason := ""
		if page.Excluded {
			reason = page.Reason
			source.ExcludedItems++
		}
		source.Images = append(source.Images, journalimport.PhotoImage{Fingerprint: page.Hash, Filename: page.Filename, Included: included[page.Hash], ExclusionReason: reason})
		for _, block := range page.Blocks {
			if !page.Excluded && block.Excluded {
				source.ExcludedItems++
			}
			if !page.Excluded && !block.Excluded {
				for _, column := range block.Columns {
					if column.Excluded {
						source.ExcludedItems++
					}
				}
			}
			for _, row := range block.Rows {
				if !page.Excluded && !block.Excluded && (row.Excluded || row.Removed) {
					source.ExcludedItems++
				}
				if !row.Removed && (page.Excluded || block.Excluded || row.Excluded) {
					source.ExcludedRows++
				}
			}
		}
	}
	evidence, err := json.Marshal(struct {
		Originals         map[string]Extraction `json:"originals"`
		Pages             []Page                `json:"pages"`
		Overlaps          []Overlap             `json:"overlaps"`
		OverlapsConfirmed bool                  `json:"overlapsConfirmed"`
	}{record.originals, state.Pages, state.Overlaps, state.OverlapsConfirmed})
	if err != nil {
		return nil, nil, "", err
	}
	source.Evidence = evidence
	return state.Preview, source, state.SourceFingerprint, nil
}

func (s *Store) Cancel(owner int, id string) error {
	if !s.Enabled() {
		return ErrDisabled
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	record, err := s.findLocked(owner, id)
	if err != nil {
		return err
	}
	record.timer.Stop()
	if record.cancel != nil {
		record.cancel()
	}
	delete(s.sessions, id)
	return nil
}

// CanonicalOverlapOrder makes review presentation and tests deterministic.
func canonicalOverlapOrder(items []Overlap) {
	sort.Slice(items, func(i, j int) bool {
		a, b := items[i], items[j]
		if a.FirstHash != b.FirstHash {
			return a.FirstHash < b.FirstHash
		}
		if a.FirstBlock != b.FirstBlock {
			return a.FirstBlock < b.FirstBlock
		}
		if a.SecondHash != b.SecondHash {
			return a.SecondHash < b.SecondHash
		}
		return a.SecondBlock < b.SecondBlock
	})
}

func (s *Store) Get(owner int, id string) (*Session, error) {
	if !s.Enabled() {
		return nil, ErrDisabled
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	record, err := s.findLocked(owner, id)
	if err != nil {
		return nil, err
	}
	if record.busy {
		return nil, ErrBusy
	}
	return copySession(record.state)
}
