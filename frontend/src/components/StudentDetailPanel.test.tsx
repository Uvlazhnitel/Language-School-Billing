import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InvoiceListItem } from "../lib/api";
import { createTranslator, getMonthNames } from "../lib/i18n";
import { StudentDetailPanel } from "./StudentDetailPanel";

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

  it("shows the December balance across the year boundary and the actual unallocated credit", () => {
    const html = renderToStaticMarkup(
      <StudentDetailPanel
        {...props}
        invoices={[january, { ...january, id: 8, year: 2025, month: 12, remaining: 17 }]}
      />
    );
    expect(html).toContain("December 2025</span><strong>17.00 EUR");
    expect(html).toContain(t("work.unallocated") + " <strong>5.00 EUR");
  });
  it("shows receipts linked to January even when received in February", () => {
    const receipt = {
      id: 20,
      studentId: 1,
      invoiceId: 7,
      paidAt: "2026-02-01",
      amount: 65,
      method: "bank" as const,
      note: "",
      createdAt: "2026-02-01",
    };
    const html = renderToStaticMarkup(
      <StudentDetailPanel
        {...props}
        invoices={[january]}
        payments={[receipt, { ...receipt, id: 21, invoiceId: 8, amount: 48 }]}
      />
    );
    expect(html).toContain("2/1/2026");
    expect(html).not.toContain("48.00 EUR");
    expect(html).toContain(t("work.linked") + "</span><strong>65.00 EUR");
  });
  it.each(["draft", "canceled"] as const)(
    "keeps a %s visible without counting it as an issued charge",
    (status) => {
      const html = renderToStaticMarkup(
        <StudentDetailPanel {...props} invoices={[{ ...january, status, paid: 0, remaining: 0 }]} />
      );
      expect(html).toContain(t("work.noInvoice"));
      expect(html).toContain("95.00 EUR");
      expect(html).not.toContain(t("work.linkedPayments"));
    }
  );
  it("shows an empty month without inventing a receipt or invoice", () => {
    const html = renderToStaticMarkup(<StudentDetailPanel {...props} />);
    expect(html).toContain(t("work.noInvoice"));
    expect(html).not.toContain("invoiceEntry");
  });
});
