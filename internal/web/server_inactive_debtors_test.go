package web

import (
	"context"
	"reflect"
	"strconv"
	"testing"

	"github.com/google/uuid"
	"langschool/internal/app"
	"langschool/internal/backend"
)

func TestInactiveDebtorHTTPWorkflow(t *testing.T) {
	env := newTestServer(t)
	defer env.Close()
	ctx := context.Background()
	student := env.Runtime.DB.Ent.Student.Create().SetFullName("Inactive debtor HTTP").SaveX(ctx)
	env.Runtime.DB.Ent.Invoice.Create().SetStudentID(student.ID).
		SetPeriodYear(2026).SetPeriodMonth(10).SetTotalAmountCents(10000).
		SetStatus(app.InvoiceStatusIssuedPendingPDF).SaveX(ctx)
	assertDebtor := func(active bool) {
		t.Helper()
		items := getJSON[[]map[string]any](t, env.Client, env.Server.URL, "/api/debtors")
		if len(items) != 1 || items[0]["isActive"] != active || items[0]["debt"] != float64(100) || items[0]["studentId"] != float64(student.ID) {
			t.Fatalf("debtor active=%v: %+v", active, items)
		}
	}
	assertDebtor(true)
	postJSON[map[string]bool](t, env.Client, env.Server.URL, "/api/students/"+strconv.Itoa(student.ID)+"/active", map[string]any{
		"active": false, "version": student.Version,
	})
	assertDebtor(false)
	before := getJSON[backend.MonthOverviewDTO](t, env.Client, env.Server.URL, "/api/dashboard/month-overview?year=2026&month=10")
	if before.TotalDebt != 100 || before.DebtorsCount != 1 || before.ActiveStudents != 0 {
		t.Fatalf("inactive overview: %+v", before)
	}
	request := map[string]any{"operationId": uuid.NewString(), "studentId": student.ID, "amount": 100, "method": "cash", "paidAt": "2026-10-19", "note": "pay inactive debtor"}
	first := postJSON[backend.PaymentDTO](t, env.Client, env.Server.URL, "/api/payments", request)
	repeated := postJSON[backend.PaymentDTO](t, env.Client, env.Server.URL, "/api/payments", request)
	if !reflect.DeepEqual(first, repeated) {
		t.Fatalf("payment replay differs: %+v %+v", first, repeated)
	}
	items := getJSON[[]backend.DebtorDTO](t, env.Client, env.Server.URL, "/api/debtors")
	if len(items) != 0 {
		t.Fatalf("paid inactive debtor still listed: %+v", items)
	}
	after := getJSON[backend.MonthOverviewDTO](t, env.Client, env.Server.URL, "/api/dashboard/month-overview?year=2026&month=10")
	if after.TotalDebt != 0 || after.PaymentsMonthTotal != 100 || after.DebtorsCount != 0 {
		t.Fatalf("inactive payment missing from overview: %+v", after)
	}
}

func TestStudentInvoiceHistoryAndCashMonth(t *testing.T) {
	env := newTestServer(t)
	defer env.Close()
	ctx := context.Background()
	db := env.Runtime.DB.Ent
	student := db.Student.Create().SetFullName("Period test").SaveX(ctx)
	dec := db.Invoice.Create().SetStudentID(student.ID).SetPeriodYear(2025).SetPeriodMonth(12).SetTotalAmountCents(9999).SetStatus(app.InvoiceStatusIssuedPendingPDF).SaveX(ctx)
	db.Invoice.Create().SetStudentID(student.ID).SetPeriodYear(2026).SetPeriodMonth(1).SetTotalAmountCents(2000).SetStatus(app.InvoiceStatusDraft).SaveX(ctx)
	postJSON[backend.PaymentDTO](t, env.Client, env.Server.URL, "/api/payments", map[string]any{
		"operationId": uuid.NewString(), "studentId": student.ID, "invoiceId": dec.ID, "amount": 19.98, "method": "bank", "paidAt": "2026-01-03"})
	history := getJSON[[]backend.InvoiceListItem](t, env.Client, env.Server.URL, "/api/students/"+strconv.Itoa(student.ID)+"/invoices")
	if len(history) != 2 || history[0].Remaining != 0 || history[0].Total != 20 || history[1].Paid != 19.98 || history[1].Remaining != 80.01 {
		t.Fatalf("unexpected history: %+v", history)
	}
	jan := getJSON[[]backend.RecentPaymentDTO](t, env.Client, env.Server.URL, "/api/payments?year=2026&month=1")
	december := getJSON[[]backend.RecentPaymentDTO](t, env.Client, env.Server.URL, "/api/payments?year=2025&month=12")
	if len(december) != 0 || len(jan) != 1 || jan[0].InvoiceID == nil || *jan[0].InvoiceID != dec.ID {
		t.Fatalf("unexpected payment periods: %+v / %+v", december, jan)
	}
}
