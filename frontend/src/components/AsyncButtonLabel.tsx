export function AsyncButtonLabel({
  busy,
  label,
  busyLabel = label,
}: {
  busy: boolean;
  label: string;
  busyLabel?: string;
}) {
  return (
    <span className="asyncButtonLabel" data-busy={busy}>
      <span aria-hidden={busy || undefined}>{label}</span>
      <span aria-hidden={!busy || undefined}>
        <span className="controlSpinner" aria-hidden="true" />
        {busyLabel}
      </span>
    </span>
  );
}
