import type { PaymentReceiptDTO } from "../lib/api";
import type { TranslateFn } from "../lib/i18n";

type PaymentBreakdownProps = {
  payment: PaymentReceiptDTO;
  formatEUR: (amount: number) => string;
  onOpenInvoice: (id: number) => void;
  t: TranslateFn;
};

export function PaymentBreakdown({ payment, formatEUR, onOpenInvoice, t }: PaymentBreakdownProps) {
  if (payment.allocations.length === 0 && payment.unallocatedAmount <= 0) return null;

  return (
    <ul className="paymentBreakdown" aria-label={t("paymentReceipt.breakdown")}>
      {payment.allocations.map(({ invoiceId, invoiceNumber, amount }) => (
        <li key={invoiceId}>
          <span>{formatEUR(amount)}</span>
          <button type="button" className="linkButton" onClick={() => onOpenInvoice(invoiceId)}>
            {t("work.invoice")} {invoiceNumber || "#" + invoiceId}
          </button>
        </li>
      ))}
      {payment.unallocatedAmount > 0 && (
        <li>
          <span>{formatEUR(payment.unallocatedAmount)}</span>
          <span>{t("paymentReceipt.toBalance")}</span>
        </li>
      )}
    </ul>
  );
}
