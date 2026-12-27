package teacherhours

import (
	"context"
	"database/sql"
	"encoding/json"
	"sort"
	"time"

	"langschool/ent"
	"langschool/ent/journalimport"
	"langschool/ent/teacher"
	"langschool/ent/teachermonthhours"
	"langschool/internal/app/audit"
	journal "langschool/internal/journalimport"
)

type Service struct{ db *ent.Client }

func New(db *ent.Client) *Service { return &Service{db: db} }

type Actor struct {
	ID   int
	Name string
}
type monthData struct {
	teacher *ent.Teacher
	saved   *ent.TeacherMonthHours
	sources []sourceEvidence
}

func period(year, month int) error {
	if !journal.ValidPeriod(year, month) {
		return ErrInvalidPeriod
	}
	return nil
}
func sourceQuery(db *ent.Client, year, month int) *ent.JournalImportQuery {
	return db.JournalImport.Query().Where(journalimport.YearEQ(year), journalimport.MonthEQ(month), journalimport.StatusEQ(journalimport.StatusApplied)).Order(ent.Desc(journalimport.FieldAppliedAt), ent.Desc(journalimport.FieldID))
}
func monthQuery(db *ent.Client, year, month int) *ent.TeacherMonthHoursQuery {
	return db.TeacherMonthHours.Query().Where(teachermonthhours.YearEQ(year), teachermonthhours.MonthEQ(month))
}
func readMonth(ctx context.Context, db *ent.Client, id, year, month int) (monthData, error) {
	var data monthData
	if err := period(year, month); err != nil {
		return data, err
	}
	t, err := db.Teacher.Get(ctx, id)
	if ent.IsNotFound(err) {
		return data, ErrTeacherNotFound
	}
	if err != nil {
		return data, err
	}
	data.teacher = t
	data.saved, err = monthQuery(db, year, month).Where(teachermonthhours.TeacherIDEQ(id)).Only(ctx)
	if err != nil && !ent.IsNotFound(err) {
		return data, err
	}
	records, err := sourceQuery(db, year, month).Where(journalimport.TeacherIDEQ(id)).All(ctx)
	if err != nil {
		return data, err
	}
	for _, record := range records {
		data.sources = append(data.sources, summarizeSource(record))
	}
	return data, nil
}

func summarizeSource(record *ent.JournalImport) sourceEvidence {
	source := loadEvidence(record)
	if source.source.Status == "unavailable" {
		return source
	}
	e, err := calculate([]sourceEvidence{source}, Request{})
	if err != nil {
		source.source.Status = "unavailable"
		source.source.UnavailableReason = "invalidPlan"
		return source
	}
	if !e.Ready {
		source.source.Status = "review_required"
	}
	source.source.GroupHours, source.source.IndividualHours, source.source.TotalHours = e.GroupHours, e.IndividualHours, e.TotalHours
	return source
}

func (data monthData) availableIDs() []string {
	ids := make([]string, 0, len(data.sources))
	for _, source := range data.sources {
		ids = append(ids, source.source.ImportID)
	}
	sort.Strings(ids)
	return ids
}
func (data monthData) summary() (MonthlyTeacher, error) {
	t := data.teacher
	out := MonthlyTeacher{TeacherID: t.ID, TeacherName: t.FullName, IsActive: t.IsActive, Status: "no_journal", CurrentRateCents: t.HourlyRateCents, RateCents: t.HourlyRateCents, SourceCount: len(data.sources), SelectedSourceIDs: []string{}}
	if data.saved != nil {
		saved := data.saved
		out.Status = string(saved.Status)
		out.Version = saved.Version
		out.SavedRateCents = &saved.HourlyRateCents
		out.RateCents = saved.HourlyRateCents
		out.ConfirmedAt = &saved.ConfirmedAt
		out.ConfirmedBy = &saved.ConfirmedBy
		if err := json.Unmarshal([]byte(saved.SourceIdsJSON), &out.SelectedSourceIDs); err != nil {
			return out, err
		}
		var available []string
		if err := json.Unmarshal([]byte(saved.AvailableIdsJSON), &available); err != nil {
			return out, err
		}
		wasAvailable := map[string]bool{}
		for _, id := range available {
			wasAvailable[id] = true
		}
		for _, source := range data.sources {
			if !wasAvailable[source.source.ImportID] {
				out.NewSources = true
			}
		}
		if saved.Status == teachermonthhours.StatusConfirmed {
			out.GroupHours, out.IndividualHours, out.TotalHours = hourValue(&saved.GroupQuarters), hourValue(&saved.IndividualQuarters), hourValue(&saved.TotalQuarters)
			out.CompensationCents = &saved.CompensationCents
		}
		return out, nil
	}
	if len(data.sources) == 0 {
		return out, nil
	}
	out.Status = "review_required"
	// Multiple applied journals may be revisions of one another. Only a sole
	// usable source is automatically suggested, including an incomplete one.
	var candidate *sourceEvidence
	for i := range data.sources {
		source := &data.sources[i]
		if source.source.Status == "unavailable" {
			continue
		}
		if candidate != nil {
			return out, nil
		}
		candidate = source
	}
	if candidate == nil {
		return out, nil
	}
	out.SuggestedSourceID = candidate.source.ImportID
	out.GroupHours, out.IndividualHours, out.TotalHours = candidate.source.GroupHours, candidate.source.IndividualHours, candidate.source.TotalHours
	if candidate.source.Status == "available" {
		out.Status = "journal_available"
		amount, err := compensation(*quarters(out.TotalHours), out.RateCents)
		if err != nil {
			return out, err
		}
		out.CompensationCents = &amount
	}
	return out, nil
}

func (s *Service) List(ctx context.Context, year, month int) (MonthlyList, error) {
	out := MonthlyList{Teachers: []MonthlyTeacher{}}
	if err := period(year, month); err != nil {
		return out, err
	}
	teachers, err := s.db.Teacher.Query().Order(ent.Asc(teacher.FieldFullName), ent.Asc(teacher.FieldID)).All(ctx)
	if err != nil {
		return out, err
	}
	saved, err := monthQuery(s.db, year, month).All(ctx)
	if err != nil {
		return out, err
	}
	imports, err := sourceQuery(s.db, year, month).All(ctx)
	if err != nil {
		return out, err
	}
	byTeacher := map[int]*monthData{}
	for _, t := range teachers {
		byTeacher[t.ID] = &monthData{teacher: t}
	}
	for _, m := range saved {
		if data := byTeacher[m.TeacherID]; data != nil {
			data.saved = m
		}
	}
	for _, record := range imports {
		if data := byTeacher[record.TeacherID]; data != nil {
			data.sources = append(data.sources, summarizeSource(record))
		}
	}
	for _, t := range teachers {
		data := byTeacher[t.ID]
		if !t.IsActive && data.saved == nil && len(data.sources) == 0 {
			continue
		}
		row, err := data.summary()
		if err != nil {
			return out, err
		}
		out.Teachers = append(out.Teachers, row)
		if row.CompensationCents != nil {
			total := &out.ReviewableCents
			if row.Status == "confirmed" {
				total = &out.ConfirmedCents
			}
			if *row.CompensationCents > maxSafeInteger-*total {
				return out, ErrRange
			}
			*total += *row.CompensationCents
		}
	}
	return out, nil
}

func (data monthData) review(req Request, year, month int) (evaluation, error) {
	var empty evaluation
	row, err := data.summary()
	if err != nil {
		return empty, err
	}
	confirmed := row.Status == "confirmed"
	if data.saved != nil && (req.SourceIDs == nil || confirmed) {
		if err = json.Unmarshal([]byte(data.saved.DecisionsJSON), &req); err != nil {
			return empty, err
		}
		if !confirmed {
			req.UseCurrentRate = false
		}
	}
	if req.SourceIDs == nil {
		req.SourceIDs = []string{}
		if row.SuggestedSourceID != "" {
			req.SourceIDs = append(req.SourceIDs, row.SuggestedSourceID)
		}
	}
	if len(req.SourceIDs) > MaxSources {
		return empty, ErrLimit
	}
	req.SourceIDs = append([]string{}, req.SourceIDs...)
	sort.Strings(req.SourceIDs)
	selected := []sourceEvidence{}
	seen := map[string]bool{}
	fingerprints := map[string]bool{}
	for _, id := range req.SourceIDs {
		if seen[id] {
			return empty, ErrInvalidSelection
		}
		seen[id] = true
		found := false
		for _, source := range data.sources {
			if source.source.ImportID != id {
				continue
			}
			found = true
			if source.source.Status == "unavailable" {
				if confirmed {
					break
				}
				return empty, ErrInvalidSelection
			}
			if fingerprints[source.source.Fingerprint] {
				return empty, ErrDuplicateSource
			}
			fingerprints[source.source.Fingerprint] = true
			selected = append(selected, source)
			break
		}
		if !found && !confirmed {
			return empty, ErrInvalidSelection
		}
	}
	e, err := calculate(selected, req)
	if err != nil {
		return empty, err
	}
	e.Teacher = row
	e.Sources = make([]Source, 0, len(data.sources))
	for _, source := range data.sources {
		e.Sources = append(e.Sources, source.source)
	}
	e.RateCents = row.RateCents
	if confirmed {
		e.Ready = false
		e.GroupHours, e.IndividualHours, e.TotalHours = row.GroupHours, row.IndividualHours, row.TotalHours
		e.CompensationCents = row.CompensationCents
		if err = json.Unmarshal([]byte(data.saved.CourseTotalsJSON), &e.CourseTotals); err != nil {
			return empty, err
		}
		return e, nil
	}
	if req.UseCurrentRate {
		e.RateCents = row.CurrentRateCents
	}
	if e.Ready {
		amount, err := compensation(e.group+e.individual, e.RateCents)
		if err != nil {
			return empty, err
		}
		e.CompensationCents = &amount
	}
	// All available source fingerprints and plans are part of the review, so a
	// newly applied journal also invalidates a calculation awaiting confirmation.
	type stamp struct{ ID, Digest string }
	stamps := make([]stamp, 0, len(data.sources))
	for _, source := range data.sources {
		stamps = append(stamps, stamp{source.source.ImportID, source.digest})
	}
	sort.Slice(stamps, func(i, j int) bool { return stamps[i].ID < stamps[j].ID })
	e.SnapshotToken = identity(row.TeacherID, year, month, row.Version, row.Status, row.CurrentRateCents, e.RateCents, stamps, e.Request, e.group, e.individual, e.CourseTotals)
	return e, nil
}

func (s *Service) Review(ctx context.Context, id, year, month int, req Request) (Review, error) {
	data, err := readMonth(ctx, s.db, id, year, month)
	if err != nil {
		return Review{}, err
	}
	e, err := data.review(req, year, month)
	return e.Review, err
}

func encode(value any) string { bytes, _ := json.Marshal(value); return string(bytes) }
func recordAudit(ctx context.Context, db *ent.Client, actor Actor, id int, action, summary string, before, after any) error {
	return audit.New(db).Record(ctx, audit.RecordEvent{ActorUserID: &actor.ID, ActorLabel: actor.Name, EntityType: "teacher_hours", EntityID: &id, Action: action, Summary: summary, Before: before, After: after})
}

func (s *Service) Confirm(ctx context.Context, id, year, month int, req ConfirmRequest, actor Actor) (MonthlyTeacher, error) {
	var out MonthlyTeacher
	if !req.Confirmed || req.SnapshotToken == "" {
		return out, ErrConfirmation
	}
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelSerializable})
	if err != nil {
		return out, err
	}
	defer func() { _ = tx.Rollback() }()
	data, err := readMonth(ctx, tx.Client(), id, year, month)
	if err != nil {
		return out, err
	}
	if data.saved != nil && data.saved.Status == teachermonthhours.StatusConfirmed {
		if data.saved.SnapshotHash == req.SnapshotToken {
			return data.summary()
		}
		return out, ErrConfirmed
	}
	e, err := data.review(req.Review, year, month)
	if err != nil {
		return out, err
	}
	if e.SnapshotToken != req.SnapshotToken {
		return out, ErrStale
	}
	if !e.Ready || e.CompensationCents == nil {
		return out, ErrIncomplete
	}
	before, err := data.summary()
	if err != nil {
		return out, err
	}
	sourceIDs, availableIDs, decisions, courseTotals := encode(e.Request.SourceIDs), encode(data.availableIDs()), encode(e.Request), encode(e.CourseTotals)
	if data.saved == nil {
		data.saved, err = tx.TeacherMonthHours.Create().
			SetTeacherID(id).
			SetYear(year).
			SetMonth(month).
			SetStatus(teachermonthhours.StatusConfirmed).
			SetGroupQuarters(e.group).
			SetIndividualQuarters(e.individual).
			SetTotalQuarters(e.group + e.individual).
			SetHourlyRateCents(e.RateCents).
			SetCompensationCents(*e.CompensationCents).
			SetSourceIdsJSON(sourceIDs).
			SetAvailableIdsJSON(availableIDs).
			SetDecisionsJSON(decisions).
			SetCourseTotalsJSON(courseTotals).
			SetSnapshotHash(e.SnapshotToken).
			SetConfirmedBy(actor.ID).
			SetConfirmedAt(time.Now()).
			Save(ctx)
	} else {
		data.saved, err = tx.TeacherMonthHours.UpdateOneID(data.saved.ID).
			SetVersion(data.saved.Version + 1).
			SetStatus(teachermonthhours.StatusConfirmed).
			SetGroupQuarters(e.group).
			SetIndividualQuarters(e.individual).
			SetTotalQuarters(e.group + e.individual).
			SetHourlyRateCents(e.RateCents).
			SetCompensationCents(*e.CompensationCents).
			SetSourceIdsJSON(sourceIDs).
			SetAvailableIdsJSON(availableIDs).
			SetDecisionsJSON(decisions).
			SetCourseTotalsJSON(courseTotals).
			SetSnapshotHash(e.SnapshotToken).
			SetConfirmedBy(actor.ID).
			SetConfirmedAt(time.Now()).
			Save(ctx)
	}
	if err != nil {
		return out, err
	}
	out, err = data.summary()
	if err != nil {
		return out, err
	}
	if err = recordAudit(ctx, tx.Client(), actor, data.saved.ID, "teacher_hours.confirm", "Monthly teacher hours confirmed", map[string]any{"year": year, "month": month, "calculation": before}, map[string]any{"year": year, "month": month, "calculation": out}); err != nil {
		return out, err
	}
	return out, tx.Commit()
}

func (s *Service) Reopen(ctx context.Context, id, year, month int, req ReopenRequest, actor Actor) (MonthlyTeacher, error) {
	var out MonthlyTeacher
	if !req.Confirmed {
		return out, ErrConfirmation
	}
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelSerializable})
	if err != nil {
		return out, err
	}
	defer func() { _ = tx.Rollback() }()
	data, err := readMonth(ctx, tx.Client(), id, year, month)
	if err != nil {
		return out, err
	}
	if data.saved == nil {
		return out, ErrNotConfirmed
	}
	if data.saved.Status == teachermonthhours.StatusReopened && data.saved.Version == req.Version+1 {
		return data.summary()
	}
	if data.saved.Version != req.Version {
		return out, ErrStale
	}
	if data.saved.Status != teachermonthhours.StatusConfirmed {
		return out, ErrNotConfirmed
	}
	before, err := data.summary()
	if err != nil {
		return out, err
	}
	data.saved, err = tx.TeacherMonthHours.UpdateOneID(data.saved.ID).SetVersion(data.saved.Version + 1).SetStatus(teachermonthhours.StatusReopened).Save(ctx)
	if err != nil {
		return out, err
	}
	out, err = data.summary()
	if err != nil {
		return out, err
	}
	if err = recordAudit(ctx, tx.Client(), actor, data.saved.ID, "teacher_hours.reopen", "Monthly teacher hours reopened", map[string]any{"year": year, "month": month, "calculation": before}, map[string]any{"year": year, "month": month, "calculation": out}); err != nil {
		return out, err
	}
	return out, tx.Commit()
}

func (s *Service) UpdateRate(ctx context.Context, id int, rate, expected int64, actor Actor) (int64, error) {
	if rate < 0 || rate > maxSafeInteger {
		return 0, ErrInvalidRate
	}
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelSerializable})
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback() }()
	t, err := tx.Teacher.Get(ctx, id)
	if ent.IsNotFound(err) {
		return 0, ErrTeacherNotFound
	}
	if err != nil {
		return 0, err
	}
	if rate == t.HourlyRateCents {
		return rate, nil
	}
	if expected != t.HourlyRateCents {
		return 0, ErrStale
	}
	if _, err = tx.Teacher.UpdateOneID(id).SetHourlyRateCents(rate).Save(ctx); err != nil {
		return 0, err
	}
	if err = recordAudit(ctx, tx.Client(), actor, id, "teacher_hours.rate", "Teacher hourly rate changed", map[string]any{"teacherId": id, "hourlyRateCents": t.HourlyRateCents}, map[string]any{"teacherId": id, "hourlyRateCents": rate}); err != nil {
		return 0, err
	}
	return rate, tx.Commit()
}
