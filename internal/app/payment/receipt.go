package payment

import (
	"context"
	"fmt"
	"sort"
	"time"

	"langschool/ent"
	"langschool/ent/payment"
	"langschool/ent/paymentreceipt"
	"langschool/internal/apperrors"
	"langschool/internal/money"
)

type ReceiptAllocationDTO struct {
	InvoiceID     int     `json:"invoiceId"`
	InvoiceNumber *string `json:"invoiceNumber,omitempty"`
	Amount        float64 `json:"amount"`
}

// ReceiptDTO describes a single incoming payment and its current allocation.
// A historical payment row is exposed with a legacy ID instead of a receipt ID.
type ReceiptDTO struct {
	ID                string                 `json:"id"`
	ReceiptID         *int                   `json:"receiptId,omitempty"`
	LegacyPaymentID   *int                   `json:"legacyPaymentId,omitempty"`
	StudentID         int                    `json:"studentId"`
	StudentName       string                 `json:"studentName"`
	PaidAt            string                 `json:"paidAt"`
	Amount            float64                `json:"amount"`
	Method            string                 `json:"method"`
	Note              string                 `json:"note"`
	Allocations       []ReceiptAllocationDTO `json:"allocations"`
	UnallocatedAmount float64                `json:"unallocatedAmount"`
}

type receiptListRow struct {
	dto       ReceiptDTO
	paidAt    time.Time
	createdAt time.Time
	id        int
}

func (s *Service) StudentReceipts(ctx context.Context, studentID int) ([]ReceiptDTO, error) {
	if studentID <= 0 {
		return []ReceiptDTO{}, nil
	}
	return s.listReceipts(ctx, studentID, time.Time{}, time.Time{}, 0)
}

func (s *Service) MonthReceipts(ctx context.Context, year, month int) ([]ReceiptDTO, error) {
	if year < 1 || year > 9999 || month < 1 || month > 12 {
		return nil, fmt.Errorf("invalid period")
	}
	start, end := monthBounds(year, month)
	return s.listReceipts(ctx, 0, start, end, 0)
}

func (s *Service) RecentReceipts(ctx context.Context, limit int) ([]ReceiptDTO, error) {
	if limit <= 0 {
		limit = 8
	}
	return s.listReceipts(ctx, 0, time.Time{}, time.Time{}, limit)
}

func (s *Service) listReceipts(ctx context.Context, studentID int, start, end time.Time, limit int) ([]ReceiptDTO, error) {
	// Ent loads nested edges in separate queries. Read them from a single
	// snapshot so reallocating credit cannot produce an incomplete receipt.
	tx, err := s.db.Tx(ctx)
	if err == ent.ErrTxStarted {
		return s.listReceiptsInStore(ctx, studentID, start, end, limit)
	}
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	return New(tx.Client()).listReceiptsInStore(ctx, studentID, start, end, limit)
}

func (s *Service) listReceiptsInStore(ctx context.Context, studentID int, start, end time.Time, limit int) ([]ReceiptDTO, error) {
	receipts := s.db.PaymentReceipt.Query().
		WithStudent().
		WithAllocations(func(q *ent.PaymentQuery) {
			q.WithInvoice().Order(ent.Asc(payment.FieldID))
		}).
		Order(ent.Desc(paymentreceipt.FieldPaidAt), ent.Desc(paymentreceipt.FieldCreatedAt), ent.Desc(paymentreceipt.FieldID))
	legacy := s.db.Payment.Query().
		Where(payment.ReceiptIDIsNil()).
		WithStudent().WithInvoice().
		Order(ent.Desc(payment.FieldPaidAt), ent.Desc(payment.FieldCreatedAt), ent.Desc(payment.FieldID))
	if studentID != 0 {
		receipts.Where(paymentreceipt.StudentIDEQ(studentID))
		legacy.Where(payment.StudentIDEQ(studentID))
	}
	if !start.IsZero() {
		receipts.Where(paymentreceipt.PaidAtGTE(start), paymentreceipt.PaidAtLT(end))
		legacy.Where(payment.PaidAtGTE(start), payment.PaidAtLT(end))
	}
	if limit > 0 {
		receipts.Limit(limit)
		legacy.Limit(limit)
	}

	receiptRows, err := receipts.All(ctx)
	if err != nil {
		return nil, err
	}
	legacyRows, err := legacy.All(ctx)
	if err != nil {
		return nil, err
	}
	rows := make([]receiptListRow, 0, len(receiptRows)+len(legacyRows))
	for _, r := range receiptRows {
		dto := ReceiptDTO{
			ID: fmt.Sprintf("receipt-%d", r.ID), ReceiptID: &r.ID,
			StudentID: r.StudentID, StudentName: receiptStudentName(r.Edges.Student),
			Amount: money.CentsToEuros(r.AmountCents), PaidAt: r.PaidAt.Format(time.RFC3339),
			Method: string(r.Method), Note: r.Note,
		}
		dto.Allocations, dto.UnallocatedAmount = receiptAllocations(r.Edges.Allocations)
		rows = append(rows, receiptListRow{dto: dto, paidAt: r.PaidAt, createdAt: r.CreatedAt, id: r.ID})
	}
	for _, p := range legacyRows {
		dto := ReceiptDTO{
			ID: fmt.Sprintf("payment-%d", p.ID), LegacyPaymentID: &p.ID,
			StudentID: p.StudentID, StudentName: receiptStudentName(p.Edges.Student),
			Amount: money.CentsToEuros(p.AmountCents), PaidAt: p.PaidAt.Format(time.RFC3339),
			Method: string(p.Method), Note: p.Note,
		}
		dto.Allocations, dto.UnallocatedAmount = receiptAllocations([]*ent.Payment{p})
		rows = append(rows, receiptListRow{dto: dto, paidAt: p.PaidAt, createdAt: p.CreatedAt, id: p.ID})
	}
	sort.SliceStable(rows, func(i, j int) bool {
		a, b := rows[i], rows[j]
		if !a.paidAt.Equal(b.paidAt) {
			return a.paidAt.After(b.paidAt)
		}
		if !a.createdAt.Equal(b.createdAt) {
			return a.createdAt.After(b.createdAt)
		}
		return a.id > b.id
	})
	if limit > 0 && len(rows) > limit {
		rows = rows[:limit]
	}
	out := make([]ReceiptDTO, 0, len(rows))
	for _, row := range rows {
		out = append(out, row.dto)
	}
	return out, nil
}

func receiptStudentName(student *ent.Student) string {
	if student == nil {
		return ""
	}
	return student.FullName
}

func receiptAllocations(payments []*ent.Payment) ([]ReceiptAllocationDTO, float64) {
	allocations := make([]ReceiptAllocationDTO, 0)
	index := make(map[int]int)
	var credit int64
	var amounts []int64
	for _, p := range payments {
		if p.InvoiceID == nil {
			credit += p.AmountCents
			continue
		}
		id := *p.InvoiceID
		i, exists := index[id]
		if !exists {
			i = len(allocations)
			index[id] = i
			allocation := ReceiptAllocationDTO{InvoiceID: id}
			if p.Edges.Invoice != nil {
				allocation.InvoiceNumber = p.Edges.Invoice.Number
			}
			allocations = append(allocations, allocation)
			amounts = append(amounts, 0)
		}
		amounts[i] += p.AmountCents
	}
	for i, amount := range amounts {
		allocations[i].Amount = money.CentsToEuros(amount)
	}
	return allocations, money.CentsToEuros(credit)
}

func (s *Service) DeleteReceipt(ctx context.Context, receiptID int) error {
	return s.deleteInTransaction(ctx, func(store *Service) error {
		return store.deleteReceiptInStore(ctx, receiptID, false)
	})
}

func (s *Service) deleteReceiptInStore(ctx context.Context, receiptID int, singleAllocationOnly bool) error {
	receipt, err := s.db.PaymentReceipt.Get(ctx, receiptID)
	if err != nil {
		return err
	}
	allocations, err := receipt.QueryAllocations().All(ctx)
	if err != nil {
		return err
	}
	if singleAllocationOnly && len(allocations) != 1 {
		return apperrors.Conflict("Refresh the page and delete the whole payment from the student's history.")
	}
	if _, err := s.db.Payment.Delete().Where(payment.ReceiptIDEQ(receiptID)).Exec(ctx); err != nil {
		return err
	}
	if err := s.db.PaymentReceipt.DeleteOne(receipt).Exec(ctx); err != nil {
		return err
	}
	invoices := make(map[int]struct{})
	for _, p := range allocations {
		if p.InvoiceID != nil {
			invoices[*p.InvoiceID] = struct{}{}
		}
	}
	for id := range invoices {
		if err := s.recomputeInvoiceStatus(ctx, id); err != nil {
			return err
		}
	}
	return nil
}
