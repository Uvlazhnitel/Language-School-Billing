// Package attendance provides services for tracking student attendance.
// Attendance is tracked monthly per student-course pair.
package attendance

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"langschool/ent"
	"langschool/ent/attendancemonth"
	"langschool/ent/coursemonthstat"
	"langschool/ent/enrollment"
	"langschool/ent/invoice"
	"langschool/ent/invoiceline"
	"langschool/ent/student"
	"langschool/internal/app"
	invsvc "langschool/internal/app/invoice"
	"langschool/internal/app/utils"
	"langschool/internal/apperrors"
	"langschool/internal/money"
	"langschool/internal/validation"
)

// Service provides attendance tracking functionality.
// It manages monthly attendance records for students enrolled in courses.
type Service struct {
	db          *ent.Client
	invoicesDir string
}

// New creates a new attendance service with the given database client.
func New(db *ent.Client) *Service { return &Service{db: db} }

// NewWithInvoicesDir creates an attendance service that can propagate the
// invoice PDF directory into rebuild flows triggered by lesson changes.
func NewWithInvoicesDir(db *ent.Client, invoicesDir string) *Service {
	return &Service{db: db, invoicesDir: invoicesDir}
}

// Row represents a single attendance record in the attendance sheet.
// It combines enrollment, student, and course information with the
// tracked hours for a specific month.
type Row struct {
	EnrollmentID            int     `json:"enrollmentId"`      // ID of the enrollment
	EnrollmentVersion       int     `json:"enrollmentVersion"` // Optimistic-lock revision of the enrollment
	StudentID               int     `json:"studentId"`         // ID of the student
	StudentName             string  `json:"studentName"`       // Student's full name
	CourseID                int     `json:"courseId"`          // ID of the course
	CourseName              string  `json:"courseName"`        // Course name
	CourseType              string  `json:"courseType"`        // Course type: "group" or "individual"
	TeacherID               *int    `json:"teacherId,omitempty"`
	TeacherName             string  `json:"teacherName"`             // Assigned teacher name
	BillingMode             string  `json:"billingMode"`             // Enrollment billing mode
	LessonPrice             float64 `json:"lessonPrice"`             // Hourly rate for this enrollment
	SubscriptionLessonPrice float64 `json:"subscriptionLessonPrice"` // Explicit subscription lesson price for this enrollment
	Hours                   float64 `json:"hours"`                   // Hours attended in the month
	HasRecord               bool    `json:"hasRecord"`               // Whether an AttendanceMonth record exists for this month
	CanDelete               bool    `json:"canDelete"`               // Whether enrollment can be safely deleted
	AttendanceLocked        bool    `json:"attendanceLocked"`        // Whether attendance is locked for this month/invoice state
	InvoiceStatus           string  `json:"invoiceStatus"`           // Invoice status for the student/month, if any
}

type CourseMonthSubscription struct {
	CourseID    int     `json:"courseId"`
	Year        int     `json:"year"`
	Month       int     `json:"month"`
	LessonsHeld float64 `json:"lessonsHeld"`
}

func (s *Service) getMonthInvoiceStatus(ctx context.Context, studentID, y, m int) (string, bool, error) {
	iv, err := s.db.Invoice.Query().
		Where(
			invoice.StudentIDEQ(studentID),
			invoice.PeriodYearEQ(y),
			invoice.PeriodMonthEQ(m),
		).
		Only(ctx)
	if err != nil {
		if ent.IsNotFound(err) {
			return "", false, nil
		}
		return "", false, err
	}
	return string(iv.Status), true, nil
}

func lockReason(_, _ int, invoiceStatus string) bool {
	switch invoiceStatus {
	case "", app.InvoiceStatusDraft:
		return false
	case app.InvoiceStatusCanceled:
		return true
	case app.InvoiceStatusIssuedPendingPDF, app.InvoiceStatusIssued, app.InvoiceStatusPaidPendingPDF, app.InvoiceStatusPaid:
		return true
	default:
		return invoiceStatus != ""
	}
}

func canDeleteEnrollmentWithInvoiceHistory(ctx context.Context, db *ent.Client, enrollmentID int) (bool, error) {
	hasProtectedInvoiceHistory, err := db.InvoiceLine.Query().
		Where(
			invoiceline.EnrollmentIDEQ(enrollmentID),
			invoiceline.HasInvoiceWith(invoice.StatusNEQ(app.InvoiceStatusDraft)),
		).
		Exist(ctx)
	if err != nil {
		return false, err
	}
	return !hasProtectedInvoiceHistory, nil
}

// ListPerLesson retrieves attendance sheet rows for all enrollments
// for the specified year and month. Optionally filters by courseID.
// Returns a list of rows with student, course, and attendance information.
// If no attendance record exists for a student-course pair, the hours default to 0.
func (s *Service) ListPerLesson(ctx context.Context, y, m int, courseID *int) ([]Row, error) {
	q := s.db.Enrollment.
		Query().
		WithStudent().
		WithCourse(func(cq *ent.CourseQuery) { cq.WithTeacher() })
	if courseID != nil && *courseID > 0 {
		q = q.Where(enrollment.CourseIDEQ(*courseID))
	}
	ens, err := q.All(ctx)
	if err != nil {
		return nil, err
	}

	rows := make([]Row, 0, len(ens))
	for _, e := range ens {
		if e.Edges.Course == nil || e.Edges.Student == nil {
			continue
		}
		c := e.Edges.Course
		sname := e.Edges.Student.FullName

		am, err := s.db.AttendanceMonth.
			Query().
			Where(
				attendancemonth.StudentIDEQ(e.StudentID),
				attendancemonth.CourseIDEQ(e.CourseID),
				attendancemonth.YearEQ(y),
				attendancemonth.MonthEQ(m),
			).Only(ctx)

		if err != nil && !ent.IsNotFound(err) {
			return nil, err
		}
		hours := 0.0
		hasRecord := false
		if am != nil {
			hours = am.Hours
			hasRecord = true
		}
		if !e.IsActive && !hasRecord {
			continue
		}

		teacherName := c.TeacherName
		if c.Edges.Teacher != nil {
			teacherName = c.Edges.Teacher.FullName
		}

		canDelete, err := canDeleteEnrollmentWithInvoiceHistory(ctx, s.db, e.ID)
		if err != nil {
			return nil, err
		}

		invoiceStatus, _, err := s.getMonthInvoiceStatus(ctx, e.StudentID, y, m)
		if err != nil {
			return nil, err
		}

		lessonPriceCents := c.LessonPriceCents
		if e.BillingMode == enrollment.BillingModePerLesson && e.LessonPriceOverrideCents >= 0 {
			lessonPriceCents = e.LessonPriceOverrideCents
		}

		subscriptionPrice := e.SubscriptionLessonPriceCents
		if subscriptionPrice < 0 {
			subscriptionPrice = c.LessonPriceCents
		}
		rows = append(rows, Row{
			EnrollmentID:            e.ID,
			EnrollmentVersion:       e.Version,
			StudentID:               e.StudentID,
			StudentName:             sname,
			CourseID:                e.CourseID,
			CourseName:              c.Name,
			CourseType:              string(c.Type),
			TeacherID:               c.TeacherID,
			TeacherName:             teacherName,
			BillingMode:             string(e.BillingMode),
			LessonPrice:             money.CentsToEuros(lessonPriceCents),
			SubscriptionLessonPrice: utils.Round2(money.CentsToEuros(subscriptionPrice)),
			Hours:                   hours,
			HasRecord:               hasRecord,
			CanDelete:               canDelete,
			AttendanceLocked:        lockReason(y, m, invoiceStatus),
			InvoiceStatus:           invoiceStatus,
		})
	}
	return rows, nil
}

// Upsert creates or updates an attendance record for a student-course pair
// for a specific month. If no record exists, a new one is created. If a record exists, it is updated.
func (s *Service) Upsert(ctx context.Context, studentID, courseID, y, m int, hours float64) error {
	if err := validation.ValidateQuarterHours(hours); err != nil {
		return err
	}
	// SQLite LevelSerializable reserves the writer before any financial reads.
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelSerializable})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	store := NewWithInvoicesDir(tx.Client(), s.invoicesDir)
	if err := store.upsertInTransaction(ctx, studentID, courseID, y, m, hours); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Service) upsertInTransaction(ctx context.Context, studentID, courseID, y, m int, hours float64) error {
	if err := s.writeAttendanceInStore(ctx, studentID, courseID, y, m, hours); err != nil {
		return err
	}
	return s.rebuildDraftForStudent(ctx, studentID, y, m)
}

// writeAttendanceInStore keeps the ordinary attendance lock and record
// behavior, with draft recalculation owned by the caller's transaction.
func (s *Service) writeAttendanceInStore(ctx context.Context, studentID, courseID, y, m int, hours float64) error {
	invoiceStatus, _, err := s.getMonthInvoiceStatus(ctx, studentID, y, m)
	if err != nil {
		return err
	}
	if lockReason(y, m, invoiceStatus) {
		return fmt.Errorf("посещаемость за %04d-%02d заблокирована, потому что счёт имеет статус %s", y, m, invoiceStatus)
	}

	am, err := s.db.AttendanceMonth.
		Query().
		Where(
			attendancemonth.StudentIDEQ(studentID),
			attendancemonth.CourseIDEQ(courseID),
			attendancemonth.YearEQ(y),
			attendancemonth.MonthEQ(m),
		).Only(ctx)
	if err == nil {
		if _, err = am.Update().SetHours(hours).Save(ctx); err != nil {
			return err
		}
		return nil
	}
	if !ent.IsNotFound(err) {
		return err
	}
	en, err := s.db.Enrollment.Query().
		Where(enrollment.StudentIDEQ(studentID), enrollment.CourseIDEQ(courseID)).
		Only(ctx)
	if err != nil {
		return err
	}
	if !en.IsActive {
		return errors.New("нельзя добавить посещаемость для завершённого зачисления")
	}
	if _, err = s.db.AttendanceMonth.
		Create().
		SetStudentID(studentID).
		SetCourseID(courseID).
		SetYear(y).SetMonth(m).
		SetHours(hours).
		Save(ctx); err != nil {
		return err
	}
	return nil
}

// AddOneForFilter increments tracked hours by 0.25 for all attendance
// records matching the filter (year, month, optional courseID).
// This is useful for bulk operations like "add 0.25h to all students in a course".
// Returns the number of records that were successfully updated.
func (s *Service) AddOneForFilter(ctx context.Context, y, m int, courseID *int) (int, error) {
	rows, err := s.ListPerLesson(ctx, y, m, courseID)
	if err != nil {
		return 0, err
	}
	changed := 0
	for _, r := range rows {
		if err := s.Upsert(ctx, r.StudentID, r.CourseID, y, m, utils.Round2(r.Hours+0.25)); err == nil {
			changed++
		}
	}
	return changed, nil
}

func (s *Service) ListCourseMonthSubscriptions(ctx context.Context, y, m int, courseID *int) ([]CourseMonthSubscription, error) {
	subscriptionEnrollments, err := s.db.Enrollment.Query().
		Where(enrollment.BillingModeEQ(enrollment.BillingModeSubscription)).
		All(ctx)
	if err != nil {
		return nil, err
	}

	courseIDs := make([]int, 0, len(subscriptionEnrollments))
	seenCourseIDs := make(map[int]struct{}, len(subscriptionEnrollments))
	for _, item := range subscriptionEnrollments {
		if courseID != nil && *courseID > 0 && item.CourseID != *courseID {
			continue
		}
		if !item.IsActive {
			hasHistory, err := s.db.AttendanceMonth.Query().
				Where(
					attendancemonth.StudentIDEQ(item.StudentID),
					attendancemonth.CourseIDEQ(item.CourseID),
					attendancemonth.YearEQ(y),
					attendancemonth.MonthEQ(m),
				).
				Exist(ctx)
			if err != nil {
				return nil, err
			}
			if !hasHistory {
				continue
			}
		}
		if _, ok := seenCourseIDs[item.CourseID]; ok {
			continue
		}
		seenCourseIDs[item.CourseID] = struct{}{}
		courseIDs = append(courseIDs, item.CourseID)
	}

	if len(courseIDs) == 0 {
		return nil, nil
	}

	items, err := s.db.AttendanceMonth.Query().
		Where(
			attendancemonth.YearEQ(y),
			attendancemonth.MonthEQ(m),
			attendancemonth.CourseIDIn(courseIDs...),
		).
		Order(ent.Asc(attendancemonth.FieldCourseID), ent.Asc(attendancemonth.FieldStudentID)).
		All(ctx)
	if err != nil {
		return nil, err
	}
	if len(items) == 0 {
		legacyQuery := s.db.CourseMonthStat.Query().
			Where(coursemonthstat.YearEQ(y), coursemonthstat.MonthEQ(m))
		if courseID != nil && *courseID > 0 {
			legacyQuery = legacyQuery.Where(coursemonthstat.CourseIDEQ(*courseID))
		}
		legacyItems, legacyErr := legacyQuery.Order(ent.Asc(coursemonthstat.FieldCourseID)).All(ctx)
		if legacyErr != nil {
			return nil, legacyErr
		}
		out := make([]CourseMonthSubscription, 0, len(legacyItems))
		for _, item := range legacyItems {
			out = append(out, CourseMonthSubscription{
				CourseID:    item.CourseID,
				Year:        item.Year,
				Month:       item.Month,
				LessonsHeld: utils.Round2(item.SubscriptionLessonsHeld),
			})
		}
		return out, nil
	}

	seenCourseIDs = make(map[int]struct{}, len(items))
	out := make([]CourseMonthSubscription, 0, len(items))
	for _, item := range items {
		if _, ok := seenCourseIDs[item.CourseID]; ok {
			continue
		}
		seenCourseIDs[item.CourseID] = struct{}{}
		out = append(out, CourseMonthSubscription{
			CourseID:    item.CourseID,
			Year:        item.Year,
			Month:       item.Month,
			LessonsHeld: utils.Round2(item.Hours),
		})
	}
	return out, nil
}

func (s *Service) UpsertCourseMonthSubscription(ctx context.Context, courseID, y, m int, lessonsHeld float64) (*CourseMonthSubscription, error) {
	if courseID <= 0 {
		return nil, errors.New("courseID must be > 0")
	}
	if y <= 0 {
		return nil, errors.New("year must be > 0")
	}
	if m < 1 || m > 12 {
		return nil, errors.New("month must be between 1 and 12")
	}
	if lessonsHeld < 0 {
		return nil, errors.New("lessonsHeld must be >= 0")
	}
	locked, err := s.db.Invoice.Query().
		Where(
			invoice.PeriodYearEQ(y),
			invoice.PeriodMonthEQ(m),
			invoice.StatusNEQ(app.InvoiceStatusDraft),
			invoice.StatusNEQ(app.InvoiceStatusCanceled),
			invoice.HasStudentWith(student.HasEnrollmentsWith(
				enrollment.CourseIDEQ(courseID),
				enrollment.BillingModeEQ(enrollment.BillingModeSubscription),
			)),
		).
		Exist(ctx)
	if err != nil {
		return nil, err
	}
	if locked {
		return nil, fmt.Errorf("занятия по абонементу за %04d-%02d заблокированы выставленным или оплаченным счётом", y, m)
	}
	lessonsHeld = utils.Round2(lessonsHeld)
	if _, err := s.db.Course.Get(ctx, courseID); err != nil {
		return nil, err
	}

	subscriptionEnrollments, err := s.db.Enrollment.Query().
		Where(
			enrollment.CourseIDEQ(courseID),
			enrollment.BillingModeEQ(enrollment.BillingModeSubscription),
		).
		All(ctx)
	if err != nil {
		return nil, err
	}
	invoiceService := invsvc.NewWithInvoicesDir(s.db, s.invoicesDir)
	for _, en := range subscriptionEnrollments {
		am, attendanceErr := s.db.AttendanceMonth.Query().
			Where(
				attendancemonth.StudentIDEQ(en.StudentID),
				attendancemonth.CourseIDEQ(en.CourseID),
				attendancemonth.YearEQ(y),
				attendancemonth.MonthEQ(m),
			).
			Only(ctx)
		if attendanceErr == nil {
			if _, attendanceErr = am.Update().SetHours(lessonsHeld).Save(ctx); attendanceErr != nil {
				return nil, attendanceErr
			}
		} else if ent.IsNotFound(attendanceErr) {
			if !en.IsActive {
				continue
			}
			if _, attendanceErr = s.db.AttendanceMonth.Create().
				SetStudentID(en.StudentID).
				SetCourseID(en.CourseID).
				SetYear(y).
				SetMonth(m).
				SetHours(lessonsHeld).
				Save(ctx); attendanceErr != nil {
				return nil, attendanceErr
			}
		} else {
			return nil, attendanceErr
		}
		if _, err := invoiceService.RebuildStudentDraft(ctx, en.StudentID, y, m); err != nil {
			return nil, err
		}
	}

	return &CourseMonthSubscription{
		CourseID:    courseID,
		Year:        y,
		Month:       m,
		LessonsHeld: utils.Round2(lessonsHeld),
	}, nil
}

func (s *Service) rebuildDraftForStudent(ctx context.Context, studentID, y, m int) error {
	invoiceService := invsvc.NewWithInvoicesDir(s.db, s.invoicesDir)
	_, err := invoiceService.RebuildStudentDraft(ctx, studentID, y, m)
	return err
}

// DeleteEnrollment deletes an enrollment and all associated attendance records.
// This ensures that when an enrollment is removed, all attendance history
// for that student-course pair is also cleaned up.
func (s *Service) DeleteEnrollment(ctx context.Context, enrollmentID int) error {
	return s.deleteEnrollment(ctx, enrollmentID, nil)
}

func (s *Service) DeleteEnrollmentWithVersion(ctx context.Context, enrollmentID, version int) error {
	return s.deleteEnrollment(ctx, enrollmentID, &version)
}

func (s *Service) deleteEnrollment(ctx context.Context, enrollmentID int, expectedVersion *int) error {
	tx, err := s.db.Tx(ctx)
	if err != nil {
		return err
	}
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback()
		}
	}()

	en, err := tx.Enrollment.Get(ctx, enrollmentID)
	if err != nil {
		return err
	}
	if expectedVersion != nil && en.Version != *expectedVersion {
		return apperrors.StaleRevision()
	}

	canDelete, err := canDeleteEnrollmentWithInvoiceHistory(ctx, tx.Client(), enrollmentID)
	if err != nil {
		return err
	}
	if !canDelete {
		return errors.New("нельзя удалить зачисление: оно используется в выставленных, оплаченных или отменённых счетах")
	}

	draftLinks, err := tx.InvoiceLine.Query().
		Where(invoiceline.EnrollmentIDEQ(enrollmentID)).
		WithInvoice().
		All(ctx)
	if err != nil {
		return err
	}

	type affectedDraft struct {
		studentID int
		year      int
		month     int
	}
	affectedDrafts := make(map[string]affectedDraft, len(draftLinks))
	for _, line := range draftLinks {
		if line.Edges.Invoice == nil {
			continue
		}
		iv := line.Edges.Invoice
		key := fmt.Sprintf("%d-%04d-%02d", iv.StudentID, iv.PeriodYear, iv.PeriodMonth)
		affectedDrafts[key] = affectedDraft{
			studentID: iv.StudentID,
			year:      iv.PeriodYear,
			month:     iv.PeriodMonth,
		}
	}

	if len(draftLinks) > 0 {
		if _, err := tx.InvoiceLine.Delete().
			Where(invoiceline.EnrollmentIDEQ(enrollmentID)).
			Exec(ctx); err != nil {
			return err
		}
	}

	if _, err := tx.AttendanceMonth.
		Delete().
		Where(
			attendancemonth.StudentIDEQ(en.StudentID),
			attendancemonth.CourseIDEQ(en.CourseID),
		).Exec(ctx); err != nil {
		return err
	}
	deleteOne := tx.Enrollment.DeleteOneID(enrollmentID)
	if expectedVersion != nil {
		deleteOne = deleteOne.Where(enrollment.VersionEQ(*expectedVersion))
	}
	if err := deleteOne.Exec(ctx); err != nil {
		if ent.IsNotFound(err) {
			return apperrors.StaleRevision()
		}
		return err
	}

	invoiceService := invsvc.NewWithInvoicesDir(tx.Client(), s.invoicesDir)
	for _, draft := range affectedDrafts {
		if _, err := invoiceService.RebuildStudentDraft(ctx, draft.studentID, draft.year, draft.month); err != nil {
			return err
		}
	}

	if err := tx.Commit(); err != nil {
		return err
	}
	committed = true
	return nil
}
