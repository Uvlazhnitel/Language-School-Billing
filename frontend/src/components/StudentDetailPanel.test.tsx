import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InvoiceListItem } from "../lib/api";
import { addCalendarMonths } from "../lib/calendarDate";
import { createTranslator, getMonthNames } from "../lib/i18n";
import { StudentDetailPanel } from "./StudentDetailPanel";
import { StudentHistory } from "./StudentHistory";

const t = createTranslator("en-US");
const props: ComponentProps<typeof StudentDetailPanel> = {
  student: {
    id: 1,
    version: 1,
    fullName: "Anna",
    isActive: true,
    createdAt: "2025-01-01",
    personalCode: "",
    phone: "",
    email: "",
    note: "",
    isMinor: false,
    payerName: "",
    payerRole: "",
    balance: -30,
    debt: 30,
  },
  balance: {
    studentId: 1,
    studentName: "Anna",
    totalInvoiced: 100,
    totalPaid: 70,
    balance: -30,
    debt: 30,
    unallocatedCredit: 5,
  },
  loading: false,
  enrollments: [],
  invoices: [],
  payments: [],
  locale: "en-US",
  months: getMonthNames("en-US"),
  period: { year: 2026, month: 1 },
  onPeriodChange: vi.fn(),
  openingPayment: false,
  onPayInvoice: vi.fn(),
  t,
  formatEUR: (amount) => amount.toFixed(2) + " EUR",
  payerRoleLabel: (role) => role,
  invoiceStatusLabel: (status) => status,
  paymentMethodLabel: (method) => method,
  billingModeLabel: (mode) => mode,
  backLabel: "Students",
  onBack: vi.fn(),
  onRetry: vi.fn(),
  onPay: vi.fn(),
  onEditStudent: vi.fn(),
  onAddEnrollment: vi.fn(),
  onToggleActive: vi.fn(),
  onCopyRu: vi.fn(),
  onCopyLv: vi.fn(),
  onOpenInvoice: vi.fn(),
  deletingPaymentId: null,
  onEndEnrollment: vi.fn(),
  onEditEnrollment: vi.fn(),
  onUpdateEnrollmentPrice: vi.fn(),
  endingEnrollmentId: null,
};
const january: InvoiceListItem = {
  id: 7,
  version: 1,
  year: 2026,
  month: 1,
  studentId: 1,
  studentName: "Anna",
  total: 95,
  paid: 65,
  remaining: 30,
  status: "issued",
  pdfReady: true,
  linesCount: 1,
  eventDate: "2026-01-02",
  emailCommunicationStatus: "not_sent",
};

describe("student monthly finances", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 22));
  });
  afterEach(() => vi.useRealTimers());

  it("shows the signed account balance before the period tabs", () => {
    const html = renderToStaticMarkup(<StudentDetailPanel {...props} />);
    const summary = html.slice(
      html.indexOf('class="metricStrip"'),
      html.indexOf('class="sectionTabs"')
    );
    expect(summary).toContain("<span>Balance</span><strong>-30.00 EUR</strong>");
    expect(summary).toContain(t("work.totalDebt"));
    expect(html.match(/<span>Balance<\/span>/g)).toHaveLength(1);
  });

  it.each([
    [-30, "negative"],
    [10, "positive"],
    [0, "zero"],
  ])("marks an account balance of %s as %s", (amount, sign) => {
    const html = renderToStaticMarkup(
      <StudentDetailPanel
        {...props}
        balance={{ ...props.balance!, balance: amount, debt: Math.max(0, -amount) }}
      />
    );
    expect(html).toContain(`class="studentRecordBalance" data-balance-sign="${sign}"`);
  });

  it("shows the December balance across the year boundary and the actual unallocated credit", () => {
    const html = renderToStaticMarkup(
      <StudentDetailPanel
        {...props}
        invoices={[january, { ...january, id: 8, year: 2025, month: 12, remaining: 17 }]}
      />
    );
    expect(html).toContain("December 2025</span><strong>17.00 EUR");
    expect(addCalendarMonths(props.period, -1)).toEqual({ year: 2025, month: 12 });
    expect(addCalendarMonths({ year: 2025, month: 12 }, 1)).toEqual(props.period);
    expect(html).toContain(t("work.unallocated") + " <strong>5.00 EUR");
  });
  it("shows receipts linked to January even when received in February", () => {
    const receipt = {
      id: "receipt-20",
      receiptId: 20,
      studentId: 1,
      studentName: "Alice",
      paidAt: "2026-02-01",
      amount: 85,
      method: "bank" as const,
      note: "",
      allocations: [{ invoiceId: 7, amount: 65 }],
      unallocatedAmount: 20,
    };
    const html = renderToStaticMarkup(
      <StudentDetailPanel
        {...props}
        invoices={[january]}
        payments={[
          receipt,
          { ...receipt, id: "receipt-21", receiptId: 21, allocations: [{ invoiceId: 8, amount: 48 }], amount: 48, unallocatedAmount: 0 },
        ]}
      />
    );
    expect(html).toContain("2/1/2026");
    expect(html).not.toContain("48.00 EUR");
    expect(html).toContain(t("studentFinance.partiallyPaid"));
    expect(html).toContain("<dd>65.00 EUR</dd>");
    expect(html).toContain(t("paymentReceipt.fromTotal", { amount: "85.00 EUR" }));
    expect(html).toContain(t("studentFinance.payInvoice"));
    expect(html).toContain(t("studentFinance.payGeneral"));
  });
  it.each(["draft", "canceled"] as const)(
    "keeps a %s visible without counting it as an issued charge",
    (status) => {
      const html = renderToStaticMarkup(
        <StudentDetailPanel {...props} invoices={[{ ...january, status, paid: 0, remaining: 0 }]} />
      );
      expect(html).toContain(status);
      expect(html).not.toContain(t("work.noInvoice"));
      expect(html).not.toContain(t("studentFinance.payInvoice"));
      expect(html).toContain("95.00 EUR");
      expect(html).not.toContain(t("work.linkedPayments"));
    }
  );
  it.each(["paid", "paid_pending_pdf"] as const)(
    "offers details on a fully paid %s invoice",
    (status) => {
      const html = renderToStaticMarkup(
        <StudentDetailPanel
          {...props}
          invoices={[{ ...january, status, paid: 95, remaining: 0 }]}
        />
      );
      expect(html).toContain("<dd>0.00 EUR</dd>");
      expect(html).toContain(t("studentFinance.invoiceDetails"));
      expect(html).not.toContain(t("studentFinance.payInvoice"));
    }
  );

  it("starts on the period supplied by its originating screen", () => {
    const html = renderToStaticMarkup(
      <StudentDetailPanel
        {...props}
        period={{ year: 2025, month: 12 }}
        invoices={[{ ...january, year: 2025, month: 12, number: "LS-DEC" }]}
      />
    );
    expect(html).toContain("Invoice LS-DEC");
    expect(html).toMatch(/aria-pressed="true"><span>December 2025/);
  });

  it("shows an empty month without inventing a receipt or invoice", () => {
    const html = renderToStaticMarkup(<StudentDetailPanel {...props} />);
    expect(html).toContain(t("work.noInvoice"));
    expect(html).not.toContain("studentInvoiceCard");
    expect(html).not.toContain(t("studentFinance.payInvoice"));
  });
});

describe("student history", () => {
  it("shows the invoice number for a linked payment and gates its actions by role", () => {
    const historyProps: ComponentProps<typeof StudentHistory> = {
      ...props,
      invoices: [{ ...january, number: "LS-JAN" }],
      payments: [
        {
          id: "receipt-20",
          receiptId: 20,
          studentId: 1,
          studentName: "Alice",
          paidAt: "2026-02-01",
          amount: 65,
          method: "bank",
          note: "February transfer",
          allocations: [{ invoiceId: january.id, invoiceNumber: "LS-JAN", amount: 45 }],
          unallocatedAmount: 20,
        },
      ],
      formatDate: (date) => date.slice(0, 10),
    };
    const staff = renderToStaticMarkup(<StudentHistory {...historyProps} />);
    expect(staff).toContain("Invoice LS-JAN");
    expect(staff).toContain("65.00 EUR");
    expect(staff).toContain("45.00 EUR");
    expect(staff).toContain("20.00 EUR");
    expect(staff).toContain(t("paymentReceipt.toBalance"));
    expect(staff).toContain("February transfer");
    expect(staff).not.toContain(t("studentFinance.deletePayment"));
    const admin = renderToStaticMarkup(
      <StudentHistory {...historyProps} onDeletePayment={vi.fn()} />
    );
    expect(admin).toContain(t("studentFinance.deletePayment"));
  });
});
