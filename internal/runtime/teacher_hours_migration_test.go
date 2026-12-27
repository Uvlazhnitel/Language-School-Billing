package runtime

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"

	"langschool/internal/app/teacherhours"
)

func TestTeacherHoursAdditiveMigration(t *testing.T) {
	ctx := context.Background()
	base := t.TempDir()
	cfg := Config{BaseDir: base, DataDir: filepath.Join(base, "data"), BackupsDir: filepath.Join(base, "backups"), InvoicesDir: filepath.Join(base, "invoices"), ExportsDir: filepath.Join(base, "exports"), AdminUsername: "migration-admin", AdminPassword: "migration-password", SessionSecret: "migration-session-secret"}
	rt, err := Start(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	teacher := rt.DB.Ent.Teacher.Create().SetFullName("Synthetic teacher").SaveX(ctx)
	journal := rt.DB.Ent.JournalImport.Create().SetImportID("previous-journal").SetTeacherID(teacher.ID).SetYear(2026).SetMonth(9).SetSourceFilename("sample.xlsx").SetSourceSha256("source").SetOutcomeHash("outcome").SetSnapshotHash("snapshot").SetPlanJSON("{}").SetPreparedBy(1).SetStatus("applied").SaveX(ctx)
	path := rt.AppDBPath
	if err = rt.Close(); err != nil {
		t.Fatal(err)
	}
	old, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []string{"DROP TABLE teacher_month_hours", "ALTER TABLE teachers DROP COLUMN hourly_rate_cents"} {
		if _, err = old.Exec(stmt); err != nil {
			_ = old.Close()
			t.Fatal(err)
		}
	}
	if err = old.Close(); err != nil {
		t.Fatal(err)
	}
	migrated, err := Start(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = migrated.Close() }()
	db := migrated.DB.Ent
	if db.Teacher.GetX(ctx, teacher.ID).HourlyRateCents != teacherhours.DefaultRateCents || db.TeacherMonthHours.Query().CountX(ctx) != 0 || db.JournalImport.GetX(ctx, journal.ID).PlanJSON != "{}" {
		t.Fatal("migration did not preserve existing journal or default rate")
	}
	list, err := teacherhours.New(db).List(ctx, 2026, 9)
	if err != nil || len(list.Teachers) != 1 || list.Teachers[0].Status != "review_required" || list.Teachers[0].CompensationCents != nil {
		t.Fatalf("old incomplete data: %+v %v", list, err)
	}
	backups, err := filepath.Glob(filepath.Join(cfg.BackupsDir, "pre-migration-*.sqlite"))
	if err != nil || len(backups) != 1 {
		t.Fatalf("backup %v %v", backups, err)
	}
	backup, err := sql.Open("sqlite3", backups[0])
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = backup.Close() }()
	var count int
	if err = backup.QueryRow("SELECT COUNT(*) FROM pragma_table_info('teachers') WHERE name='hourly_rate_cents'").Scan(&count); err != nil || count != 0 {
		t.Fatalf("backup rate column: %d %v", count, err)
	}
	if err = backup.QueryRow("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='teacher_month_hours'").Scan(&count); err != nil || count != 0 {
		t.Fatalf("backup table: %d %v", count, err)
	}
	if err = backup.QueryRow("SELECT COUNT(*) FROM journal_imports").Scan(&count); err != nil || count != 1 {
		t.Fatalf("backup previous journal: %d %v", count, err)
	}
}
