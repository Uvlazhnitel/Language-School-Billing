package backend

import (
	"context"
	"fmt"

	auditsvc "langschool/internal/app/audit"
	"langschool/internal/auth"
	"langschool/internal/money"
)

func (s *Service) PaymentCreate(ctx context.Context, studentID int, invoiceID *int, amount float64, method string, paidAt string, note string) (*PaymentDTO, error) {
	before, _, err := s.auditStudentFinanceSnapshot(ctx, studentID)
	if err != nil {
		return nil, err
	}
	item, err := s.rt.Payment.Create(ctx, studentID, invoiceID, amount, method, paidAt, note)
	if err != nil {
		return nil, err
	}
	s.auditCreatedPayment(ctx, invoiceID, item, amount, before)
	return item, nil
}

func (s *Service) PaymentCreateWithOperation(ctx context.Context, operationID string, studentID int, invoiceID *int, amount float64, method, paidAt, note string) (*PaymentDTO, error) {
	actor := actorFromContext(ctx)
	if actor == nil {
		return nil, auth.ErrUnauthorized
	}
	// Snapshot errors must not prevent replaying an already committed operation.
	before, _, _ := s.auditStudentFinanceSnapshot(ctx, studentID)
	item, replayed, err := s.rt.Payment.CreateWithOperation(ctx, actor.ID, operationID, studentID, invoiceID, amount, method, paidAt, note)
	if err != nil {
		return nil, err
	}
	if !replayed {
		s.auditCreatedPayment(ctx, invoiceID, item, amount, before)
	}
	return item, nil
}

func (s *Service) auditCreatedPayment(ctx context.Context, invoiceID *int, item *PaymentDTO, amount float64, before any) {
	studentID := item.StudentID
	after, studentMeta, err := s.auditStudentFinanceSnapshot(ctx, studentID)
	if err == nil {
		action := "payment.create"
		if invoiceID == nil {
			action = "payment.allocate_or_credit"
		}
		total := money.CentsToEuros(money.EurosToCents(amount))
		summary := fmt.Sprintf("Recorded payment of %.2f for %s", total, studentMeta.StudentName)
		if invoiceID != nil {
			summary = fmt.Sprintf("%s on invoice %d", summary, *invoiceID)
		}
		after["paymentReceiptId"] = item.ReceiptID
		after["paymentAmount"] = total
		s.recordAudit(ctx, auditsvc.RecordEvent{
			EntityType: "payment",
			EntityID:   intPtr(item.ID),
			Action:     action,
			Summary:    summary,
			Before:     before,
			After:      after,
			StudentID:  intPtr(studentID),
			InvoiceID:  invoiceID,
		})
	}
}

func (s *Service) PaymentDelete(ctx context.Context, paymentID int) error {
	before, meta, err := s.auditPaymentDeleteSnapshot(ctx, paymentID)
	if err != nil {
		return err
	}
	if err := s.rt.Payment.Delete(ctx, paymentID); err != nil {
		return err
	}
	after, _, err := s.auditStudentFinanceSnapshot(ctx, meta.StudentID)
	if err == nil {
		s.recordAudit(ctx, auditsvc.RecordEvent{
			EntityType: "payment",
			EntityID:   intPtr(paymentID),
			Action:     "payment.delete",
			Summary:    fmt.Sprintf("Deleted payment %d for %s, amount %.2f", paymentID, meta.StudentName, meta.Amount),
			Before:     before,
			After:      after,
			StudentID:  intPtr(meta.StudentID),
			InvoiceID:  meta.InvoiceID,
		})
	}
	return nil
}

func (s *Service) PaymentListForStudent(ctx context.Context, studentID int) ([]PaymentDTO, error) {
	return s.rt.Payment.ListForStudent(ctx, studentID)
}

func (s *Service) PaymentReceiptsForStudent(ctx context.Context, studentID int) ([]PaymentReceiptDTO, error) {
	return s.rt.Payment.StudentReceipts(ctx, studentID)
}

func (s *Service) RecentPaymentReceipts(ctx context.Context, limit int) ([]PaymentReceiptDTO, error) {
	return s.rt.Payment.RecentReceipts(ctx, limit)
}

func (s *Service) MonthPaymentReceipts(ctx context.Context, year, month int) ([]PaymentReceiptDTO, error) {
	return s.rt.Payment.MonthReceipts(ctx, year, month)
}

func (s *Service) PaymentReceiptDelete(ctx context.Context, receiptID int) error {
	receipt, err := s.rt.DB.Ent.PaymentReceipt.Get(ctx, receiptID)
	if err != nil {
		return err
	}
	before, meta, err := s.auditStudentFinanceSnapshot(ctx, receipt.StudentID)
	if err != nil {
		return err
	}
	amount := money.CentsToEuros(receipt.AmountCents)
	before["deletedReceipt"] = map[string]any{
		"id": receipt.ID, "amount": amount, "paidAt": receipt.PaidAt,
		"method": receipt.Method, "note": receipt.Note,
	}
	if err := s.rt.Payment.DeleteReceipt(ctx, receiptID); err != nil {
		return err
	}
	after, _, err := s.auditStudentFinanceSnapshot(ctx, receipt.StudentID)
	if err == nil {
		s.recordAudit(ctx, auditsvc.RecordEvent{
			EntityType: "payment_receipt",
			EntityID:   intPtr(receiptID),
			Action:     "payment.delete",
			Summary:    fmt.Sprintf("Deleted whole payment for %s, amount %.2f", meta.StudentName, amount),
			Before:     before,
			After:      after,
			StudentID:  intPtr(receipt.StudentID),
		})
	}
	return nil
}

func (s *Service) StudentBalance(ctx context.Context, studentID int) (*BalanceDTO, error) {
	return s.rt.Payment.StudentBalance(ctx, studentID)
}

func (s *Service) DebtorsList(ctx context.Context) ([]DebtorDTO, error) {
	return s.rt.Payment.ListDebtors(ctx)
}

func (s *Service) MonthOverview(ctx context.Context, year, month int) (*MonthOverviewDTO, error) {
	return s.rt.Payment.MonthOverview(ctx, year, month)
}

func (s *Service) RecentPayments(ctx context.Context, limit int) ([]RecentPaymentDTO, error) {
	return s.rt.Payment.ListRecent(ctx, limit)
}

func (s *Service) StudentDebtDetails(ctx context.Context, studentID int) ([]DebtInvoiceDTO, error) {
	return s.rt.Payment.StudentDebtDetails(ctx, studentID)
}

func (s *Service) InvoicePaymentSummary(ctx context.Context, invoiceID int) (*InvoiceSummaryDTO, error) {
	return s.rt.Payment.InvoiceSummary(ctx, invoiceID)
}

func (s *Service) MonthPayments(ctx context.Context, year, month int) ([]RecentPaymentDTO, error) {
	return s.rt.Payment.ListMonth(ctx, year, month)
}
