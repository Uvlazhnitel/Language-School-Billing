import { useEffect, useRef, useState, type ReactNode } from "react";
import { ControlIcon } from "./ControlIcon";

export function ActionDisclosure({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;

    function closeOnOutsideClick(event: PointerEvent) {
      const disclosure = ref.current;
      if (disclosure && event.target instanceof Node && !disclosure.contains(event.target)) {
        disclosure.open = false;
      }
    }

    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [open]);

  function close(disclosure: HTMLDetailsElement, restoreFocus: boolean) {
    disclosure.open = false;
    if (restoreFocus) disclosure.querySelector("summary")?.focus({ preventScroll: true });
  }

  return (
    <details
      ref={ref}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className={className ? "overflowActions " + className : "overflowActions"}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          close(event.currentTarget, false);
        }
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.preventDefault();
        event.stopPropagation();
        close(event.currentTarget, true);
      }}
    >
      <summary className="controlIconButton controlCompact" aria-label={label}>
        <ControlIcon name="more" />
      </summary>
      <div
        onClick={(event) => {
          if (!(event.target instanceof Element) || !event.target.closest("button, a[href]"))
            return;
          const disclosure = event.currentTarget.closest("details");
          if (disclosure) close(disclosure, true);
        }}
      >
        {children}
      </div>
    </details>
  );
}
