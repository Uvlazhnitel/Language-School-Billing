package backend

import (
	"context"
	"encoding/json"
	"errors"
	"html"
	"sort"
	"strings"

	"entgo.io/ent/dialect/sql"
	"langschool/ent"
	"langschool/ent/auditlog"
	ejournal "langschool/ent/journalimport"
	"langschool/ent/teacher"
	"langschool/ent/teachermonthhours"
	"langschool/ent/user"
	"langschool/internal/journalapply"
	"langschool/internal/journalimport"
)

var ErrInvalidJournalHistoryFilter = errors.New("invalid journal history filter")

const journalHistoryPageSize = 30

func (s *Service) ListJournalHistory(ctx context.Context, filter JournalHistoryFilter) (*JournalHistoryList, error) {
	if _, err := journalAdmin(ctx); err != nil {
		return nil, err
	}
	if (filter.Year != 0 || filter.Month != 0) && !journalimport.ValidPeriod(filter.Year, filter.Month) {
		return nil, journalimport.ErrInvalidPeriod
	}
	if filter.TeacherID < 0 || filter.Offset < 0 || filter.Offset > 1000000 {
		return nil, ErrInvalidJournalHistoryFilter
	}
	db := s.rt.DB.Ent
	query := db.JournalImport.Query()
	if filter.Year != 0 {
		query.Where(ejournal.YearEQ(filter.Year), ejournal.MonthEQ(filter.Month))
	}
	if filter.TeacherID > 0 {
		query.Where(ejournal.TeacherIDEQ(filter.TeacherID))
	}
	switch filter.Status {
	case "", "applied":
		query.Where(ejournal.StatusEQ(ejournal.StatusApplied))
	case "prepared":
		query.Where(ejournal.StatusEQ(ejournal.StatusPrepared))
	case "all":
	default:
		return nil, ErrInvalidJournalHistoryFilter
	}
	switch filter.SourceType {
	case "", "all":
	case "xlsx", journalimport.PhotoSourceType:
		query.Where(ejournal.SourceTypeEQ(filter.SourceType))
	default:
		return nil, ErrInvalidJournalHistoryFilter
	}
	records, err := query.Order(func(selector *sql.Selector) {
		selector.OrderExpr(sql.DescExpr(sql.Expr("COALESCE(" + selector.C(ejournal.FieldAppliedAt) + ", " + selector.C(ejournal.FieldCreatedAt) + ")")))
	}, ent.Desc(ejournal.FieldID)).Offset(filter.Offset).Limit(journalHistoryPageSize + 1).All(ctx)
	if err != nil {
		return nil, err
	}
	out := &JournalHistoryList{Items: []JournalHistoryRow{}, Teachers: []JournalHistoryTeacher{}}
	if filter.Offset > 0 {
		previous := max(0, filter.Offset-journalHistoryPageSize)
		out.PreviousOffset = &previous
	}
	if len(records) > journalHistoryPageSize {
		next := filter.Offset + journalHistoryPageSize
		out.NextOffset = &next
		records = records[:journalHistoryPageSize]
	}
	// Include historical/inactive teacher IDs even if the current teacher was
	// renamed, deactivated or is no longer present in the teacher directory.
	var ids []struct {
		TeacherID int `json:"teacher_id"`
	}
	if err = db.JournalImport.Query().GroupBy(ejournal.FieldTeacherID).Scan(ctx, &ids); err != nil {
		return nil, err
	}
	teacherIDs := make([]int, 0, len(ids))
	for _, id := range ids {
		teacherIDs = append(teacherIDs, id.TeacherID)
	}
	teacherNames, err := historyTeacherNames(ctx, db, teacherIDs)
	if err != nil {
		return nil, err
	}
	for _, id := range teacherIDs {
		out.Teachers = append(out.Teachers, JournalHistoryTeacher{ID: id, Name: teacherNames[id]})
	}
	sort.Slice(out.Teachers, func(i, j int) bool {
		if out.Teachers[i].Name != out.Teachers[j].Name {
			return out.Teachers[i].Name < out.Teachers[j].Name
		}
		return out.Teachers[i].ID < out.Teachers[j].ID
	})
	rows, err := historyRows(ctx, db, records, teacherNames, false)
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		out.Items = append(out.Items, row.JournalHistoryRow)
	}
	return out, nil
}

func (s *Service) GetJournalHistory(ctx context.Context, id string) (*JournalHistoryDetail, error) {
	if _, err := journalAdmin(ctx); err != nil {
		return nil, err
	}
	if id == "" || len(id) > 128 || strings.TrimSpace(id) != id {
		return nil, journalapply.ErrPlanNotFound
	}
	db := s.rt.DB.Ent
	record, err := db.JournalImport.Query().Where(ejournal.ImportIDEQ(id)).Only(ctx)
	if ent.IsNotFound(err) {
		return nil, journalapply.ErrPlanNotFound
	}
	if err != nil {
		return nil, err
	}
	teacherNames, err := historyTeacherNames(ctx, db, []int{record.TeacherID})
	if err != nil {
		return nil, err
	}
	rows, err := historyRows(ctx, db, []*ent.JournalImport{record}, teacherNames, true)
	if err != nil {
		return nil, err
	}
	return &rows[0], nil
}

func historyTeacherNames(ctx context.Context, db *ent.Client, ids []int) (map[int]string, error) {
	names := map[int]string{}
	if len(ids) == 0 {
		return names, nil
	}
	teachers, err := db.Teacher.Query().Where(teacher.IDIn(ids...)).Select(teacher.FieldID, teacher.FieldFullName).All(ctx)
	if err != nil {
		return nil, err
	}
	for _, item := range teachers {
		names[item.ID] = html.UnescapeString(item.FullName)
	}
	return names, nil
}

type historyMonth struct{ teacher, year, month int }

func historyRows(ctx context.Context, db *ent.Client, records []*ent.JournalImport, names map[int]string, detail bool) ([]JournalHistoryDetail, error) {
	rows := make([]JournalHistoryDetail, 0, len(records))
	if len(records) == 0 {
		return rows, nil
	}
	var recordIDs, actorIDs, teacherIDs, years, months []int
	for _, record := range records {
		row := historyRecord(record, detail)
		row.TeacherName = names[row.TeacherID]
		rows = append(rows, row)
		recordIDs = append(recordIDs, record.ID)
		teacherIDs = append(teacherIDs, record.TeacherID)
		years = append(years, record.Year)
		months = append(months, record.Month)
		if row.AdministratorID != nil {
			actorIDs = append(actorIDs, *row.AdministratorID)
		}
	}
	actors := map[int]string{}
	if len(actorIDs) > 0 {
		users, err := db.User.Query().Where(user.IDIn(actorIDs...)).Select(user.FieldID, user.FieldUsername).All(ctx)
		if err != nil {
			return nil, err
		}
		for _, item := range users {
			actors[item.ID] = item.Username
		}
	}
	// The apply audit event retains the name at the time of confirmation, even
	// if the account was later renamed. Fall back to the current account name.
	audits, err := db.AuditLog.Query().Where(auditlog.EntityTypeEQ("journal_import"), auditlog.ActionEQ("journal_import.apply"), auditlog.EntityIDIn(recordIDs...)).Order(ent.Desc(auditlog.FieldID)).Select(auditlog.FieldEntityID, auditlog.FieldActorLabel).All(ctx)
	if err != nil {
		return nil, err
	}
	auditActors := map[int]string{}
	for _, event := range audits {
		if event.EntityID != nil && auditActors[*event.EntityID] == "" {
			auditActors[*event.EntityID] = event.ActorLabel
		}
	}
	monthly, err := db.TeacherMonthHours.Query().Where(teachermonthhours.TeacherIDIn(teacherIDs...), teachermonthhours.YearIn(years...), teachermonthhours.MonthIn(months...)).Select(teachermonthhours.FieldTeacherID, teachermonthhours.FieldYear, teachermonthhours.FieldMonth, teachermonthhours.FieldStatus, teachermonthhours.FieldSourceIdsJSON).All(ctx)
	if err != nil {
		return nil, err
	}
	selected := map[historyMonth]map[string]string{}
	for _, month := range monthly {
		var ids []string
		if json.Unmarshal([]byte(month.SourceIdsJSON), &ids) != nil {
			continue
		}
		key := historyMonth{month.TeacherID, month.Year, month.Month}
		selected[key] = map[string]string{}
		for _, id := range ids {
			selected[key][id] = string(month.Status)
		}
	}
	for i := range rows {
		row := &rows[i]
		if row.AdministratorID != nil {
			row.Administrator = actors[*row.AdministratorID]
		}
		if row.Status == "applied" {
			if actor := auditActors[records[i].ID]; actor != "" {
				row.Administrator = actor
			}
			row.TeacherHoursStatus = selected[historyMonth{row.TeacherID, row.Year, row.Month}][row.ImportID]
		}
	}
	return rows, nil
}
