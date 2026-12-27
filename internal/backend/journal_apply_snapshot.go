package backend

import (
	"context"
	"html"
	"slices"
	"sort"

	"langschool/ent"
	"langschool/ent/attendancemonth"
	"langschool/ent/course"
	"langschool/ent/enrollment"
	einvoice "langschool/ent/invoice"
	"langschool/ent/invoiceline"
	"langschool/ent/payment"
	"langschool/ent/student"
	"langschool/internal/app/attendance"
	"langschool/internal/app/invoice"
	"langschool/internal/journalapply"
)

type journalStudentState struct {
	ID          int
	Student     *ent.Student
	Enrollments []*ent.Enrollment
	Courses     []*ent.Course
	Attendance  []*ent.AttendanceMonth
	Invoice     *ent.Invoice
	Lines       []invoice.DraftLine
	Payments    []int
}

func journalLines(ctx context.Context, db *ent.Client, id int) ([]invoice.DraftLine, error) {
	rows, err := db.InvoiceLine.Query().Where(invoiceline.InvoiceIDEQ(id)).All(ctx)
	if err != nil {
		return nil, err
	}
	lines := make([]invoice.DraftLine, 0, len(rows))
	for _, line := range rows {
		lines = append(lines, invoice.DraftLine{EnrollmentID: line.EnrollmentID, Description: line.Description, Qty: line.Qty, UnitPriceCents: line.UnitPriceCents, AmountCents: line.AmountCents})
	}
	return sortJournalLines(lines), nil
}
func sortJournalLines(lines []invoice.DraftLine) []invoice.DraftLine {
	sort.Slice(lines, func(i, j int) bool {
		a, b := lines[i], lines[j]
		if a.EnrollmentID != b.EnrollmentID {
			return a.EnrollmentID < b.EnrollmentID
		}
		if a.Description != b.Description {
			return a.Description < b.Description
		}
		if a.Qty != b.Qty {
			return a.Qty < b.Qty
		}
		if a.UnitPriceCents != b.UnitPriceCents {
			return a.UnitPriceCents < b.UnitPriceCents
		}
		return a.AmountCents < b.AmountCents
	})
	return lines
}

func loadJournalStates(ctx context.Context, db *ent.Client, pairs []journalapply.PairReview, prior *journalapply.PriorImport, y, m int) ([]journalStudentState, error) {
	ids := map[int]bool{}
	for _, p := range pairs {
		ids[p.StudentID] = true
	}
	if prior != nil {
		for _, p := range prior.Pairs {
			ids[p.StudentID] = true
		}
	}
	sorted := make([]int, 0, len(ids))
	for id := range ids {
		sorted = append(sorted, id)
	}
	sort.Ints(sorted)
	states := make([]journalStudentState, 0, len(sorted))
	for _, id := range sorted {
		state := journalStudentState{ID: id}
		var err error
		state.Student, err = db.Student.Query().Where(student.IDEQ(id)).Select(student.FieldID, student.FieldFullName, student.FieldIsActive, student.FieldVersion).Only(ctx)
		if err != nil && !ent.IsNotFound(err) {
			return nil, err
		}
		state.Enrollments, err = db.Enrollment.Query().Where(enrollment.StudentIDEQ(id)).Order(ent.Asc(enrollment.FieldID)).All(ctx)
		if err != nil {
			return nil, err
		}
		courseIDs := make([]int, 0, len(state.Enrollments))
		for _, en := range state.Enrollments {
			courseIDs = append(courseIDs, en.CourseID)
		}
		state.Courses, err = db.Course.Query().Where(course.IDIn(courseIDs...)).Order(ent.Asc(course.FieldID)).All(ctx)
		if err != nil {
			return nil, err
		}
		state.Attendance, err = db.AttendanceMonth.Query().Where(attendancemonth.StudentIDEQ(id), attendancemonth.YearEQ(y), attendancemonth.MonthEQ(m)).Order(ent.Asc(attendancemonth.FieldID)).All(ctx)
		if err != nil {
			return nil, err
		}
		state.Invoice, err = db.Invoice.Query().Where(einvoice.StudentIDEQ(id), einvoice.PeriodYearEQ(y), einvoice.PeriodMonthEQ(m)).Only(ctx)
		if err != nil && !ent.IsNotFound(err) {
			return nil, err
		}
		state.Lines = []invoice.DraftLine{}
		if state.Invoice != nil {
			state.Lines, err = journalLines(ctx, db, state.Invoice.ID)
			if err != nil {
				return nil, err
			}
			state.Payments, err = db.Payment.Query().Where(payment.InvoiceIDEQ(state.Invoice.ID)).Order(ent.Asc(payment.FieldID)).IDs(ctx)
			if err != nil {
				return nil, err
			}
		}
		states = append(states, state)
	}
	return states, nil
}
func (s journalStudentState) quantity(courseID int) *float64 {
	for _, row := range s.Attendance {
		if row.CourseID == courseID {
			return &row.Hours
		}
	}
	return nil
}

func buildJournalReview(ctx context.Context, db *ent.Client, pairs []journalapply.PairReview, excludedRows int, states []journalStudentState, y, m int) (journalapply.Review, error) {
	review := journalapply.Review{Pairs: pairs, Invoices: []journalapply.InvoiceReview{}, Summary: journalapply.Counts{ExcludedSourceRows: excludedRows}}
	byID := map[int]journalStudentState{}
	for _, state := range states {
		byID[state.ID] = state
	}
	proposed := map[int]map[int]float64{}
	pending := map[int]bool{}
	blocked := map[int]bool{}
	for i := range review.Pairs {
		pair := &review.Pairs[i]
		state := byID[pair.StudentID]
		pair.ExistingQuantity = state.quantity(pair.CourseID)
		if state.Invoice != nil {
			pair.InvoiceStatus = string(state.Invoice.Status)
		}
		if pair.Decision.Excluded {
			review.Summary.Excluded++
			review.Summary.ExcludedSourceRows += len(pair.Sources)
			if len(pair.Issues) > 0 {
				review.Summary.Pending++
			}
			continue
		}
		if proposed[pair.StudentID] == nil {
			proposed[pair.StudentID] = map[int]float64{}
		}
		if attendance.InvoiceLocked(pair.InvoiceStatus) {
			pair.Issues = append(pair.Issues, "invoiceLocked")
		}
		if len(state.Payments) > 0 {
			pair.Issues = append(pair.Issues, "linkedPayments")
		}
		if pair.FinalQuantity != nil {
			diff := *pair.FinalQuantity
			if pair.ExistingQuantity != nil {
				diff -= *pair.ExistingQuantity
			}
			pair.Difference = &diff
			proposed[pair.StudentID][pair.CourseID] = *pair.FinalQuantity
		}
		switch {
		case attendance.InvoiceLocked(pair.InvoiceStatus) || len(state.Payments) > 0:
			pair.Status = "blocked"
			review.Summary.Blocked++
			blocked[pair.StudentID] = true
		case pair.FinalQuantity == nil:
			pair.Status = "pending"
			pending[pair.StudentID] = true
		case pair.ExistingQuantity == nil:
			pair.Status = "new"
			review.Summary.Created++
		case *pair.ExistingQuantity == *pair.FinalQuantity:
			pair.Status = "unchanged"
			review.Summary.Unchanged++
		default:
			pair.Status = "replace"
			review.Summary.Updated++
		}
		if pair.Status != "blocked" && (pair.FinalQuantity == nil || len(pair.Issues) > 0) {
			review.Summary.Pending++
		}
	}
	for _, state := range states {
		overrides, ok := proposed[state.ID]
		if !ok {
			continue
		}
		inv := journalapply.InvoiceReview{StudentID: state.ID, StudentName: html.UnescapeString(state.Student.FullName), BeforeLines: state.Lines, AfterLines: []invoice.DraftLine{}}
		if state.Invoice != nil {
			inv.InvoiceID = state.Invoice.ID
			inv.Status = string(state.Invoice.Status)
			inv.BeforeTotalCents = &state.Invoice.TotalAmountCents
		}
		switch {
		case blocked[state.ID]:
			inv.Action = "blocked"
		case pending[state.ID]:
			inv.Action = "pending"
		default:
			calculation, err := invoice.New(db).CalculateStudentDraft(ctx, state.ID, y, m, overrides)
			if err != nil {
				return review, err
			}
			if calculation.TotalCents <= 0 {
				if state.Invoice == nil {
					inv.Action = "no_lines"
					review.Summary.DraftNoLines++
				} else {
					inv.Action = "remove"
					review.Summary.DraftRemoved++
				}
			} else {
				inv.AfterTotalCents = &calculation.TotalCents
				inv.AfterLines = sortJournalLines(calculation.Lines)
				switch {
				case state.Invoice == nil:
					inv.Action = "create"
					review.Summary.DraftCreated++
				case *inv.BeforeTotalCents == *inv.AfterTotalCents && slices.Equal(inv.BeforeLines, inv.AfterLines):
					inv.Action = "unchanged"
					review.Summary.DraftUnchanged++
				default:
					inv.Action = "update"
					review.Summary.DraftUpdated++
				}
			}
		}
		review.Invoices = append(review.Invoices, inv)
	}
	review.ProvisionalTeacherHours = journalapply.TeacherHours(pairs)
	return review, nil
}
