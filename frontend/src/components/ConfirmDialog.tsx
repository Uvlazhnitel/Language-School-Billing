import { AsyncButtonLabel } from "./AsyncButtonLabel";
import { useEffect, useRef, useState } from "react";
import type { TranslateFn } from "../lib/i18n";
import type { ConfirmDialogState } from "../hooks/useConfirmDialog";

type ConfirmDialogProps = {
  dialog: ConfirmDialogState;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  t: TranslateFn;
};

export function ConfirmDialog({ dialog, onConfirm, onCancel, t }: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const label = dialog.confirmButtonLabel ?? t("msg.confirmDelete");

  async function confirm() {
    if (pending.current) return;
    pending.current = true;
    setSubmitting(true);
    try {
      await onConfirm();
    } finally {
      pending.current = false;
      setSubmitting(false);
    }
  }
  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="confirmDialog"
      role="alertdialog"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-message"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending.current) onCancel();
      }}
    >
      <h2 id="confirm-title">{t("modal.confirm")}</h2>
      <p id="confirm-message">{dialog.message}</p>
      <div className="modalActions">
        <button type="button" autoFocus disabled={submitting} onClick={onCancel}>
          {t("button.cancel")}
        </button>
        <button
          type="button"
          disabled={submitting}
          aria-busy={submitting}
          onClick={() => void confirm()}
          className={dialog.confirmTone === "danger" ? "controlDangerConfirm" : "btnPrimary"}
        >
          <AsyncButtonLabel busy={submitting} label={label} busyLabel={t("label.loading")} />
        </button>
      </div>
    </dialog>
  );
}
