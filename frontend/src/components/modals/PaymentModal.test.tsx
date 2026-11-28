import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PaymentModal } from "./PaymentModal";
import { createTranslator } from "../../lib/i18n";

describe("payment modal", () => {
  const props = {
    method: "cash" as const,
    date: "2026-10-01",
    onMethodChange: vi.fn(),
    onDateChange: vi.fn(),
    studentName: "Student",
    invoiceId: null,
    amount: "10",
    note: "",
    onAmountChange: vi.fn(),
    onNoteChange: vi.fn(),
    onCancel: vi.fn(),
    onSubmit: vi.fn(),
  };
  it.each(["en-US", "ru-RU", "lv-LV"] as const)(
    "disables inputs and both actions while saving (%s)",
    (locale) => {
      const t = createTranslator(locale);
      const html = renderToStaticMarkup(<PaymentModal {...props} saving t={t} />);
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain('<fieldset disabled=""');
      expect(html).toContain(t("payment.bank"));
      expect(html).toContain('value="2026-10-01"');
      expect(html).toContain(t("button.savingPayment"));
      expect(html).not.toContain("button.savingPayment");
    }
  );
  it("enables editing and submitting when idle", () => {
    const html = renderToStaticMarkup(
      <PaymentModal {...props} saving={false} t={createTranslator("en-US")} />
    );
    expect(html).not.toContain("<fieldset disabled");
    expect(html).toContain("Record payment");
  });
  it("distinguishes invoice allocation from general payment", () => {
    const t = createTranslator("en-US");
    const html = renderToStaticMarkup(
      <PaymentModal {...props} invoiceLabel="LS-14" remaining="€20" saving={false} t={t} />
    );
    expect(html).toContain("LS-14");
    expect(html).toContain("€20");
    expect(html).not.toContain(t("work.allocation"));
  });
});
