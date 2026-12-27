package web

import (
	"context"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"langschool/ent/invoice"
	"langschool/ent/payment"
	"langschool/internal/backend"
)

func TestPaymentReceiptListsAndDelete(t *testing.T) {
	env := newTestServer(t)
	defer env.Close()
	ctx := context.Background()
	db := env.Runtime.DB.Ent
	student := db.Student.Create().SetFullName("Receipt student").SaveX(ctx)
	oldest := db.Invoice.Create().SetStudentID(student.ID).SetPeriodYear(2026).SetPeriodMonth(8).
		SetTotalAmountCents(2000).SetStatus(invoice.StatusIssued).SetNumber("RCPT-008").SaveX(ctx)
	newer := db.Invoice.Create().SetStudentID(student.ID).SetPeriodYear(2026).SetPeriodMonth(9).
		SetTotalAmountCents(1000).SetStatus(invoice.StatusIssued).SetNumber("RCPT-009").SaveX(ctx)
	request := map[string]any{
		"operationId": uuid.NewString(), "studentId": student.ID,
		"amount": 50, "method": "cash", "paidAt": "2026-10-19", "note": "One cash transaction",
	}
	origin := postJSON[backend.PaymentDTO](t, env.Client, env.Server.URL, "/api/payments", request)
	replay := postJSON[backend.PaymentDTO](t, env.Client, env.Server.URL, "/api/payments", request)
	if origin.ReceiptID == nil || !reflect.DeepEqual(origin, replay) {
		t.Fatalf("replay = %+v, original = %+v", replay, origin)
	}
	receiptID := *origin.ReceiptID
	if got := db.Payment.Query().Where(payment.ReceiptIDEQ(receiptID)).CountX(ctx); got != 3 {
		t.Fatalf("ledger allocations = %d, want 3", got)
	}
	postJSON[backend.PaymentDTO](t, env.Client, env.Server.URL, "/api/payments", map[string]any{
		"operationId": uuid.NewString(), "studentId": student.ID,
		"amount": 7, "method": "bank", "paidAt": "2026-10-19",
	})
	legacy := db.Payment.Create().SetStudentID(student.ID).SetAmountCents(500).
		SetPaidAt(time.Date(2026, 10, 18, 0, 0, 0, 0, time.UTC)).SetMethod(payment.MethodCash).SaveX(ctx)
	studentPath := fmt.Sprintf("/api/payments/student/%d", student.ID)
	grouped := getJSON[[]backend.PaymentReceiptDTO](t, env.Client, env.Server.URL, studentPath+"?view=receipts")
	month := getJSON[[]backend.PaymentReceiptDTO](t, env.Client, env.Server.URL, "/api/payments?year=2026&month=10&view=receipts")
	recent := getJSON[[]backend.PaymentReceiptDTO](t, env.Client, env.Server.URL, "/api/dashboard/recent-payments?limit=2&view=receipts")
	raw := getJSON[[]backend.PaymentDTO](t, env.Client, env.Server.URL, studentPath)
	if len(grouped) != 3 || len(raw) != 5 || !reflect.DeepEqual(grouped, month) ||
		!reflect.DeepEqual(grouped[:2], recent) {
		t.Fatalf("student = %+v, monthly = %+v, recent = %+v, raw = %+v", grouped, month, recent, raw)
	}
	if grouped[0].Amount != 7 || grouped[0].Method != "bank" || grouped[0].UnallocatedAmount != 7 ||
		grouped[0].ID == grouped[1].ID || grouped[2].LegacyPaymentID == nil || *grouped[2].LegacyPaymentID != legacy.ID {
		t.Fatalf("distinct payments were not preserved: %+v", grouped)
	}
	receipt := grouped[1]
	if receipt.ReceiptID == nil || *receipt.ReceiptID != receiptID || receipt.Amount != 50 ||
		receipt.UnallocatedAmount != 20 || receipt.Note != "One cash transaction" ||
		len(receipt.Allocations) != 2 || receipt.Allocations[0].InvoiceID != oldest.ID ||
		receipt.Allocations[0].Amount != 20 || receipt.Allocations[0].InvoiceNumber == nil ||
		*receipt.Allocations[0].InvoiceNumber != "RCPT-008" || receipt.Allocations[1].InvoiceID != newer.ID ||
		receipt.Allocations[1].Amount != 10 {
		t.Fatalf("receipt breakdown = %+v", receipt)
	}
	response, _ := rawRequest(t, env.Client, http.MethodDelete, fmt.Sprintf("%s/api/payments/%d", env.Server.URL, origin.ID), nil)
	if response.StatusCode != http.StatusConflict {
		t.Fatalf("delete a single allocation: %d", response.StatusCode)
	}
	response, body := rawRequest(t, env.Client, http.MethodDelete, fmt.Sprintf("%s/api/payments/receipts/%d", env.Server.URL, receiptID), nil)
	if response.StatusCode != http.StatusNoContent {
		t.Fatalf("delete whole receipt: %d %s", response.StatusCode, body)
	}
	balance := getJSON[backend.BalanceDTO](t, env.Client, env.Server.URL, studentPath+"/balance")
	if balance.TotalPaid != 12 || balance.TotalInvoiced != 30 || balance.UnallocatedCredit != 12 || balance.Debt != 18 {
		t.Fatalf("balance after removing the 50 EUR payment: %+v", balance)
	}
	for _, id := range []int{oldest.ID, newer.ID} {
		summary := getJSON[backend.InvoiceSummaryDTO](t, env.Client, env.Server.URL, fmt.Sprintf("/api/invoices/%d/payment-summary", id))
		if summary.Paid != 0 || summary.Remaining != summary.Total {
			t.Fatalf("invoice %d after payment deletion: %+v", id, summary)
		}
	}
	postJSON[backend.PaymentDTO](t, env.Client, env.Server.URL, "/api/payments", request)
	remaining := getJSON[[]backend.PaymentReceiptDTO](t, env.Client, env.Server.URL, studentPath+"?view=receipts")
	if len(remaining) != 2 {
		t.Fatalf("replaying a deleted receipt restored it: %+v", remaining)
	}
	for _, action := range []string{"payment.allocate_or_credit", "payment.delete"} {
		logs := getJSON[backend.AuditLogListResult](t, env.Client, env.Server.URL, "/api/audit-logs?action="+action)
		var found bool
		for _, item := range logs.Items {
			found = found || strings.Contains(item.Summary, "50.00")
		}
		if !found {
			t.Fatalf("audit %s did not show the original 50.00 EUR", action)
		}
	}
}
