package runtime

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
)

// Exercise the application startup migration and backup path on a database
// with the pre-journal schema and representative attendance/billing records.
func TestJournalImportAdditiveMigration(t *testing.T) {
	ctx := context.Background()
	base := t.TempDir()
	cfg := Config{BaseDir: base, DataDir: filepath.Join(base, "data"), BackupsDir: filepath.Join(base, "backups"), InvoicesDir: filepath.Join(base, "invoices"), ExportsDir: filepath.Join(base, "exports"), AdminUsername: "migration-admin", AdminPassword: "migration-password", SessionSecret: "migration-session-secret"}
	rt, err := Start(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	db := rt.DB.Ent
	student, err := db.Student.Create().SetFullName("Synthetic migration student").Save(ctx)
	if err != nil {
		t.Fatal(err)
	}
	teacher, err := db.Teacher.Create().SetFullName("Synthetic migration teacher").Save(ctx)
	if err != nil {
		t.Fatal(err)
	}
	course, err := db.Course.Create().SetName("Synthetic migration course").SetTeacherID(teacher.ID).SetType("group").SetLessonPriceCents(2000).Save(ctx)
	if err != nil {
		t.Fatal(err)
	}
	en, err := db.Enrollment.Create().SetStudentID(student.ID).SetCourseID(course.ID).SetBillingMode("per_lesson").SetChargeMaterials(false).Save(ctx)
	if err != nil {
		t.Fatal(err)
	}
	attendance, err := db.AttendanceMonth.Create().SetStudentID(student.ID).SetCourseID(course.ID).SetYear(2026).SetMonth(9).SetHours(3.25).Save(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = rt.Invoice.RebuildStudentDraft(ctx, student.ID, 2026, 9); err != nil {
		t.Fatal(err)
	}
	invoice := db.Invoice.Query().OnlyX(ctx)
	path := rt.AppDBPath
	if err = rt.Close(); err != nil {
		t.Fatal(err)
	}
	old, err := sql.Open("sqlite3", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = old.Exec("DROP TABLE journal_imports"); err != nil {
		old.Close()
		t.Fatal(err)
	}
	if err = old.Close(); err != nil {
		t.Fatal(err)
	}

	migrated, err := Start(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer migrated.Close()
	db = migrated.DB.Ent
	if db.JournalImport.Query().CountX(ctx) != 0 || db.AttendanceMonth.GetX(ctx, attendance.ID).Hours != 3.25 || db.Invoice.GetX(ctx, invoice.ID).TotalAmountCents != 6500 || db.Enrollment.GetX(ctx, en.ID).CourseID != course.ID {
		t.Fatal("existing attendance or billing state was not preserved")
	}
	backups, err := filepath.Glob(filepath.Join(cfg.BackupsDir, "pre-migration-*.sqlite"))
	if err != nil || len(backups) != 1 {
		t.Fatalf("expected one pre-migration backup, got %v (%v)", backups, err)
	}
	backup, err := sql.Open("sqlite3", backups[0])
	if err != nil {
		t.Fatal(err)
	}
	defer backup.Close()
	var tables int
	if err = backup.QueryRow("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='journal_imports'").Scan(&tables); err != nil || tables != 0 {
		t.Fatalf("backup was not made before migration: %d (%v)", tables, err)
	}
	var oldHours float64
	if err = backup.QueryRow("SELECT lessons_count FROM attendance_months WHERE id=?", attendance.ID).Scan(&oldHours); err != nil || oldHours != 3.25 {
		t.Fatalf("backup attendance %f (%v)", oldHours, err)
	}
}
