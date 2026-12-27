import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { DashboardOverview } from "./DashboardOverview";
import type { MonthOverviewDTO } from "../lib/dashboard";
import type { PaymentReceiptDTO } from "../lib/api";
import { createTranslator } from "../lib/i18n";

const t = createTranslator("en-US");

function createOverview(overrides: Partial<MonthOverviewDTO> = {}): MonthOverviewDTO {
  return {
    year: 2026,
    month: 6,
    activeStudents: 20,
    activeCourses: 6,
    enrollments: 24,
    perLessonEnrollments: 10,
    attendanceFilled: 8,
    attendanceMissing: 2,
    subscriptionCoursesTracked: 4,
    subscriptionFilled: 4,
    subscriptionMissing: 0,
    monthControlTotal: 14,
    monthControlFilled: 12,
    monthControlMissing: 2,
    draftInvoices: 3,
    issuedInvoices: 6,
    paidInvoices: 5,
    pendingPdfInvoices: 4,
    readyPdfInvoices: 7,
    monthInvoicesTotal: 14,
    emailedInvoices: 5,
    notEmailedInvoices: 6,
    overdueInvoicesCount: 2,
    requiredStepsTotal: 3,
    requiredStepsDone: 0,
    monthClosingProgressPct: 0,
    monthClosingStage: "collecting_data",
    monthReadyToClose: false,
    totalIssued: 800,
    totalPaid: 500,
    paymentsMonthTotal: 400,
    paymentsMonthCashTotal: 250,
    paymentsMonthBankTotal: 150,
    unlinkedCreditTotal: 50,
    monthDebtTotal: 120,
    historicalDebtTotal: 80,
    actionQueueCount: 5,
    debtorsCount: 2,
    totalDebt: 200,
    ...overrides,
  };
}

function createPayments(): PaymentReceiptDTO[] {
  return ["First Student", "Second Student", "Third Student", "Fourth Student"].map(
    (studentName, index) => ({
      id: `receipt-${index + 1}`,
      receiptId: index + 1,
      studentId: index + 10,
      studentName,
      amount: 25 + index,
      method: index % 2 === 0 ? "cash" : "bank",
      paidAt: `2026-06-${String(index + 1).padStart(2, "0")}`,
      note: "",
      allocations: [],
      unallocatedAmount: 25 + index,
    })
  );
}

function renderDashboard(overview: MonthOverviewDTO, recentPayments: PaymentReceiptDTO[] = []) {
  return renderToStaticMarkup(
    <DashboardOverview
      overview={overview}
      loading={false}
      debtors={[]}
      t={t}
      formatEUR={(value) => `€${value.toFixed(2)}`}
      paymentMethodLabel={(method) => method}
      onOpenStudents={vi.fn()}
      onOpenPayments={vi.fn()}
      onOpenInvoices={vi.fn()}
      onOpenDebtors={vi.fn()}
      onOpenStudent={vi.fn()}
      recentPayments={recentPayments}
    />
  );
}

describe("DashboardOverview", () => {
  it("shows cash receipts separately from invoice totals and remaining amounts", () => {
    const markup = renderDashboard(createOverview(), createPayments());
    for (const label of ["work.issued", "work.received", "work.remaining", "work.activeStudents"])
      expect(markup).toContain(t(label));
    for (const amount of ["€800.00", "€400.00", "€120.00"]) expect(markup).toContain(amount);
    expect(markup).toContain("First Student");
    expect(markup).not.toContain(t("label.needsAction"));
  });
  it("renders useful empty states", () => {
    const markup = renderDashboard(createOverview());
    expect(markup).toContain(t("msg.noPayments"));
    expect(markup).toContain(t("msg.noDebtors"));
  });
});
