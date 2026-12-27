package backend

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"langschool/ent"
	ejournal "langschool/ent/journalimport"
	"langschool/ent/teacher"
	"langschool/internal/app/attendance"
	auditsvc "langschool/internal/app/audit"
	"langschool/internal/app/invoice"
	"langschool/internal/auth"
	"langschool/internal/journalapply"
	"langschool/internal/journalimport"
	"langschool/internal/journalmatch"
)

func journalAdmin(ctx context.Context) (*auth.UserInfo, error) {
	actor := actorFromContext(ctx)
	if actor == nil || actor.Role != auth.RoleAdmin {
		return nil, auth.ErrForbidden
	}
	return actor, nil
}

func journalAppliedSources(ctx context.Context, db *ent.Client, meta journalimport.Metadata, hash string, photo *journalimport.PhotoSource) ([]*ent.JournalImport, error) {
	query := db.JournalImport.Query().Where(ejournal.TeacherIDEQ(meta.TeacherID), ejournal.YearEQ(meta.Year), ejournal.MonthEQ(meta.Month), ejournal.StatusEQ(ejournal.StatusApplied))
	if photo == nil {
		return query.Where(ejournal.SourceSha256EQ(hash), ejournal.SourceTypeEQ("xlsx")).Order(ent.Desc(ejournal.FieldAppliedAt), ent.Desc(ejournal.FieldID)).All(ctx)
	}
	// A different set may contain a photograph already included in an applied
	// import for this teacher and period. Require the same deliberate review.
	records, err := query.Where(ejournal.SourceTypeEQ(journalimport.PhotoSourceType)).Order(ent.Desc(ejournal.FieldAppliedAt), ent.Desc(ejournal.FieldID)).All(ctx)
	if err != nil {
		return nil, err
	}
	hashes := map[string]bool{}
	for _, image := range photo.Images {
		hashes[image.Fingerprint] = true
	}
	applied := []*ent.JournalImport{}
	for _, record := range records {
		if record.SourceSha256 == hash {
			applied = append(applied, record)
			continue
		}
		var prior journalapply.Plan
		if err = json.Unmarshal([]byte(record.PlanJSON), &prior); err != nil {
			return nil, err
		}
		if prior.PhotoSource == nil {
			continue
		}
		for _, image := range prior.PhotoSource.Images {
			if image.Included && hashes[image.Fingerprint] {
				applied = append(applied, record)
				break
			}
		}
	}
	return applied, nil
}

func journalPrior(applied []*ent.JournalImport, photo *journalimport.PhotoSource) (*journalapply.PriorImport, error) {
	if len(applied) == 0 {
		return nil, nil
	}
	prior := &journalapply.PriorImport{ImportID: applied[0].ImportID, Pairs: []journalapply.PriorPair{}}
	if applied[0].AppliedAt != nil {
		prior.AppliedAt = applied[0].AppliedAt.Format(time.RFC3339)
	}
	seen := map[journalapply.PairKey]bool{}
	currentPhotos := map[string]string{}
	if photo != nil {
		for _, image := range photo.Images {
			currentPhotos[image.Fingerprint] = image.Filename
		}
	}
	seenPhotos := map[string]bool{}
	for _, record := range applied {
		var plan journalapply.Plan
		if err := json.Unmarshal([]byte(record.PlanJSON), &plan); err != nil {
			return nil, err
		}
		if plan.PhotoSource != nil {
			for _, image := range plan.PhotoSource.Images {
				if name, ok := currentPhotos[image.Fingerprint]; ok && image.Included && !seenPhotos[image.Fingerprint] {
					prior.SharedPhotos = append(prior.SharedPhotos, name)
					seenPhotos[image.Fingerprint] = true
				}
			}
		}
		for _, pair := range plan.Review.Pairs {
			if pair.Decision.Excluded || pair.FinalQuantity == nil || seen[pair.PairKey] {
				continue
			}
			seen[pair.PairKey] = true
			prior.Pairs = append(prior.Pairs, journalapply.PriorPair{PairKey: pair.PairKey, StudentName: pair.StudentName, CourseName: pair.CourseName, AppliedQuantity: *pair.FinalQuantity, Remains: true})
		}
	}
	return prior, nil
}

func readJournalResult(record *ent.JournalImport) (*journalapply.Result, error) {
	var result journalapply.Result
	if err := json.Unmarshal([]byte(record.ResultJSON), &result); err != nil {
		return nil, err
	}
	result.AlreadyApplied = true
	return &result, nil
}

func journalReviewInStore(ctx context.Context, db *ent.Client, parsed journalimport.Preview, req journalapply.PrepareRequest, applied []*ent.JournalImport, photo *journalimport.PhotoSource) (journalapply.Review, string, error) {
	review := journalapply.Review{}
	active, err := db.Teacher.Query().Where(teacher.IDEQ(parsed.TeacherID), teacher.IsActiveEQ(true)).Exist(ctx)
	if err != nil {
		return review, "", err
	}
	if !active {
		return review, "", journalimport.ErrInvalidTeacher
	}
	matching, err := journalMatchingInStore(ctx, db, journalmatch.Request{Preview: parsed, Decisions: req.Decisions})
	if err != nil {
		return review, "", err
	}
	pairs, excluded, err := journalapply.Aggregate(parsed, matching, req.ExpectedMatches)
	if err != nil {
		return review, "", err
	}
	if err = journalapply.ApplyDecisions(pairs, req.Pairs); err != nil {
		return review, "", err
	}
	prior, err := journalPrior(applied, photo)
	if err != nil {
		return review, "", err
	}
	states, err := loadJournalStates(ctx, db, pairs, prior, parsed.Year, parsed.Month)
	if err != nil {
		return review, "", err
	}
	if photo != nil {
		excluded += photo.ExcludedRows
	}
	review, err = buildJournalReview(ctx, db, pairs, excluded, states, parsed.Year, parsed.Month)
	if err != nil {
		return review, "", err
	}
	if photo != nil {
		review.Summary.PhotoExcludedItems = photo.ExcludedItems
	}
	latest := ""
	if prior != nil {
		latest = prior.ImportID
		for i := range prior.Pairs {
			p := &prior.Pairs[i]
			for _, state := range states {
				if state.ID == p.StudentID {
					p.CurrentQuantity = state.quantity(p.CourseID)
					break
				}
			}
			for _, pair := range pairs {
				if pair.PairKey == p.PairKey && !pair.Decision.Excluded {
					p.Remains = false
					break
				}
			}
		}
	}
	keys := make([]string, 0, len(pairs))
	for _, pair := range pairs {
		keys = append(keys, pair.SourceKey)
	}
	photoRevision := ""
	if photo != nil {
		photoRevision = fmt.Sprintf("%s:%d", photo.RecognitionID, photo.Revision)
	}
	review.SnapshotToken, err = journalapply.Digest(struct {
		TeacherID, Year, Month int
		Source, Latest         string
		Keys                   []string
		States                 []journalStudentState
		PhotoRevision          string `json:",omitempty"`
	}{parsed.TeacherID, parsed.Year, parsed.Month, req.SourceFingerprint, latest, keys, states, photoRevision})
	if err != nil {
		return review, "", err
	}
	review.Prior = prior
	review.Stale = req.ReviewedSnapshot != "" && req.ReviewedSnapshot != review.SnapshotToken
	included := review.Summary.Created + review.Summary.Updated + review.Summary.Unchanged
	complete := included > 0 && review.Summary.Blocked == 0 && review.Summary.Pending == 0
	// A confirmed identical outcome can replay even if the original invoice
	// was subsequently locked. No new attendance or invoice write is needed.
	outcome := ""
	confirmedOutcome := false
	for _, pair := range review.Pairs {
		if !pair.Decision.Excluded {
			confirmedOutcome = true
		}
	}
	for _, pair := range review.Pairs {
		for _, issue := range pair.Issues {
			if issue != "invoiceLocked" && issue != "linkedPayments" {
				confirmedOutcome = false
			}
		}
	}
	if confirmedOutcome {
		outcome, err = journalapply.OutcomeHash(req.SourceFingerprint, pairs)
		if err != nil {
			return review, "", err
		}
		for _, record := range applied {
			if record.OutcomeHash == outcome {
				review.AlreadyApplied, err = readJournalResult(record)
				return review, outcome, err
			}
		}
	}
	review.PriorRequired = prior != nil && req.PriorConfirmedID != latest
	review.Ready = complete && !review.PriorRequired && !review.Stale && req.ReviewedSnapshot == review.SnapshotToken
	return review, outcome, nil
}

func (s *Service) JournalImportPrepare(ctx context.Context, input io.Reader, meta journalimport.Metadata, req journalapply.PrepareRequest) (*journalapply.Review, error) {
	actor, err := journalAdmin(ctx)
	if err != nil {
		return nil, err
	}
	hash := sha256.New()
	parsed, err := journalimport.Parse(ctx, io.TeeReader(input, hash), meta)
	if err != nil {
		return nil, err
	}
	if hex.EncodeToString(hash.Sum(nil)) != req.SourceFingerprint {
		return nil, journalapply.ErrSourceChanged
	}
	return s.prepareTrustedJournal(ctx, actor, *parsed, req, nil)
}

func (s *Service) prepareTrustedJournal(ctx context.Context, actor *auth.UserInfo, parsed journalimport.Preview, req journalapply.PrepareRequest, photo *journalimport.PhotoSource) (*journalapply.Review, error) {
	meta := parsed.Metadata
	// SQLite's serializable transaction takes the writer reservation immediately.
	tx, err := s.rt.DB.Ent.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelSerializable})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	applied, err := journalAppliedSources(ctx, tx.Client(), meta, req.SourceFingerprint, photo)
	if err != nil {
		return nil, err
	}
	review, outcome, err := journalReviewInStore(ctx, tx.Client(), parsed, req, applied, photo)
	if err != nil {
		return nil, err
	}
	if review.Ready {
		review.ImportID = uuid.NewString()
		if photo != nil {
			included := map[string]bool{}
			for _, pair := range review.Pairs {
				if !pair.Decision.Excluded {
					for _, row := range pair.Sources {
						included[strings.TrimPrefix(row.SourceSheet, "photo:")] = true
					}
				}
			}
			for i := range photo.Images {
				photo.Images[i].Included = included[photo.Images[i].Fingerprint]
			}
		}
		plan, err := json.Marshal(journalapply.Plan{Parsed: parsed, Request: req, Review: review, PhotoSource: photo})
		if err != nil {
			return nil, err
		}
		sourceType := "xlsx"
		if photo != nil {
			sourceType = journalimport.PhotoSourceType
		}
		_, err = tx.JournalImport.Create().SetSourceType(sourceType).SetImportID(review.ImportID).SetTeacherID(meta.TeacherID).SetYear(meta.Year).SetMonth(meta.Month).
			SetSourceFilename(parsed.SourceFilename).SetSourceSha256(req.SourceFingerprint).SetOutcomeHash(outcome).SetSnapshotHash(review.SnapshotToken).
			SetPlanJSON(string(plan)).SetPreparedBy(actor.ID).Save(ctx)
		if err != nil {
			return nil, err
		}
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return &review, nil
}

func (s *Service) JournalImportApply(ctx context.Context, id string, confirmed bool) (*journalapply.Result, error) {
	actor, err := journalAdmin(ctx)
	if err != nil {
		return nil, err
	}
	if !confirmed {
		return nil, journalapply.ErrConfirmationRequired
	}
	if _, err = uuid.Parse(id); err != nil {
		return nil, journalapply.ErrPlanNotFound
	}
	tx, err := s.rt.DB.Ent.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelSerializable})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	record, err := tx.JournalImport.Query().Where(ejournal.ImportIDEQ(id)).Only(ctx)
	if ent.IsNotFound(err) {
		return nil, journalapply.ErrPlanNotFound
	}
	if err != nil {
		return nil, err
	}
	if record.PreparedBy != actor.ID {
		return nil, auth.ErrForbidden
	}
	if record.Status == ejournal.StatusApplied {
		return readJournalResult(record)
	}
	var plan journalapply.Plan
	if err = json.Unmarshal([]byte(record.PlanJSON), &plan); err != nil {
		return nil, err
	}
	applied, err := journalAppliedSources(ctx, tx.Client(), plan.Parsed.Metadata, record.SourceSha256, plan.PhotoSource)
	if err != nil {
		return nil, err
	}
	for _, existing := range applied {
		if existing.OutcomeHash == record.OutcomeHash {
			return readJournalResult(existing)
		}
	}
	review, outcome, err := journalReviewInStore(ctx, tx.Client(), plan.Parsed, plan.Request, applied, plan.PhotoSource)
	if err != nil {
		if err == journalapply.ErrMatchingChanged || err == journalapply.ErrUnreviewed || err == journalimport.ErrInvalidTeacher || err == journalmatch.ErrInvalidReview {
			return nil, journalapply.ErrStaleReview
		}
		return nil, err
	}
	if !review.Ready || review.SnapshotToken != record.SnapshotHash || outcome != record.OutcomeHash {
		return nil, journalapply.ErrStaleReview
	}
	changes := []attendance.JournalQuantity{}
	for _, pair := range review.Pairs {
		if pair.Status == "new" || pair.Status == "replace" {
			changes = append(changes, attendance.JournalQuantity{StudentID: pair.StudentID, CourseID: pair.CourseID, Hours: *pair.FinalQuantity})
		}
	}
	if err = attendance.WriteJournalQuantities(ctx, tx, record.Year, record.Month, changes); err != nil {
		return nil, err
	}
	svc := invoice.New(tx.Client())
	for _, projection := range review.Invoices {
		switch projection.Action {
		case "create", "update", "remove":
			if _, err = svc.RebuildStudentDraft(ctx, projection.StudentID, record.Year, record.Month); err != nil {
				return nil, err
			}
		}
	}
	// Confirm the shared draft rebuild produced precisely the projected result.
	states, err := loadJournalStates(ctx, tx.Client(), review.Pairs, nil, record.Year, record.Month)
	if err != nil {
		return nil, err
	}
	for _, projection := range review.Invoices {
		for _, state := range states {
			if state.ID != projection.StudentID {
				continue
			}
			if projection.AfterTotalCents == nil {
				if state.Invoice != nil {
					return nil, fmt.Errorf("journal draft removal did not match review")
				}
			} else if state.Invoice == nil || state.Invoice.Status != "draft" || state.Invoice.TotalAmountCents != *projection.AfterTotalCents || !slices.Equal(state.Lines, projection.AfterLines) {
				return nil, fmt.Errorf("journal draft rebuild did not match review")
			}
			break
		}
	}
	result := &journalapply.Result{ImportID: id, Year: record.Year, Month: record.Month, Summary: review.Summary, ProvisionalTeacherHours: review.ProvisionalTeacherHours}
	payload, err := json.Marshal(result)
	if err != nil {
		return nil, err
	}
	if _, err = record.Update().SetStatus(ejournal.StatusApplied).SetAppliedBy(actor.ID).SetAppliedAt(time.Now()).SetResultJSON(string(payload)).Save(ctx); err != nil {
		return nil, err
	}
	if err = auditsvc.New(tx.Client()).Record(ctx, auditsvc.RecordEvent{
		ActorUserID: intPtr(actor.ID), ActorLabel: actor.Username, EntityType: "journal_import", EntityID: intPtr(record.ID), Action: "journal_import.apply",
		Summary: fmt.Sprintf("Journal import %s (%04d-%02d)", id, record.Year, record.Month), After: result,
	}); err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return result, nil
}
