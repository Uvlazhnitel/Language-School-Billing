import { AsyncButtonLabel } from "../AsyncButtonLabel";
import { ControlIcon } from "../ControlIcon";
import { useEffect, useRef } from "react";
import type { PaymentMethod } from "../../lib/api";
import type { TranslateFn } from "../../lib/i18n";

type PaymentModalProps = {
  studentName: string;
  invoiceLabel?: string;
  remaining?: string;
  max?: number;
  error?: string;
  amount: string;
  method: PaymentMethod;
  date: string;
  saving: boolean;
  note: string;
  onAmountChange: (value: string) => void;
  onMethodChange: (method: PaymentMethod) => void;
  onDateChange: (date: string) => void;
  onNoteChange: (value: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
  t: TranslateFn;
};

export function PaymentModal(props: PaymentModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  const { t, saving } = props;
  return (
    <dialog
      className="paymentDialog"
      ref={dialog}
      aria-labelledby="payment-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) props.onCancel();
      }}
    >
      <form
        aria-busy={saving}
        onSubmit={(event) => {
          event.preventDefault();
          if (!saving) props.onSubmit();
        }}
      >
        <div className="paymentDialogHeading">
          <h2 id="payment-title">{t("button.takePayment")}</h2>
          <button
            type="button"
            className="controlIconButton controlCompact"
            aria-label={t("button.close")}
            disabled={saving}
            onClick={props.onCancel}
          >
            <ControlIcon name="close" />
          </button>
        </div>
        <p className="paymentRecipient">{props.studentName}</p>
        <p className="formHint">
          {props.invoiceLabel ? (
            <>
              {t("work.invoice")} {props.invoiceLabel} · {t("field.remaining")}{" "}
              <strong>{props.remaining}</strong>
            </>
          ) : (
            t("work.allocation")
          )}
        </p>
        <fieldset disabled={saving}>
          <label>
            {t("field.amount")} (EUR)
            <input
              type="number"
              inputMode="decimal"
              max={props.max}
              min="0.01"
              step="0.01"
              required
              autoFocus
              value={props.amount}
              onFocus={(event) => event.target.select()}
              onChange={(event) => props.onAmountChange(event.target.value)}
            />
          </label>
          <label>
            {t("field.method")}
            <select
              value={props.method}
              onChange={(event) => props.onMethodChange(event.target.value as PaymentMethod)}
            >
              <option value="cash">{t("payment.cash")}</option>
              <option value="bank">{t("payment.bank")}</option>
            </select>
          </label>
          <label>
            {t("work.paidAt")}
            <input
              type="date"
              value={props.date}
              required
              onChange={(event) => props.onDateChange(event.target.value)}
            />
          </label>
          <label>
            {t("field.note")}
            <textarea
              rows={2}
              value={props.note}
              onChange={(event) => props.onNoteChange(event.target.value)}
            />
          </label>
          {props.error && (
            <p role="alert" className="authError">
              {props.error}
            </p>
          )}
          <div className="modalActions">
            <button type="button" onClick={props.onCancel}>
              {t("button.cancel")}
            </button>
            <button type="submit" className="btnPrimary" aria-busy={saving}>
              <AsyncButtonLabel
                busy={saving}
                label={t("button.recordPayment")}
                busyLabel={t("button.savingPayment")}
              />
            </button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
}
