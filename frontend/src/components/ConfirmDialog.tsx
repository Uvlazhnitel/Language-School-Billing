import { useEffect, useRef } from "react";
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
        onCancel();
      }}
    >
      <h2 id="confirm-title">{t("modal.confirm")}</h2>
      <p id="confirm-message">{dialog.message}</p>
      <div className="modalActions">
        <button autoFocus onClick={onCancel}>
          {t("button.cancel")}
        </button>
        <button onClick={() => void onConfirm()} className="btnDanger">
          {dialog.confirmButtonLabel ?? t("msg.confirmDelete")}
        </button>
      </div>
    </dialog>
  );
}
