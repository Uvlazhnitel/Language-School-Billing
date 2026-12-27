import type { ReactNode } from "react";

const icons = {
  overview: (
    <>
      <path d="m3 10 9-7 9 7v10H3z" />
      <path d="M9 20v-6h6v6" />
    </>
  ),
  students: (
    <>
      <circle cx="10" cy="8" r="3" />
      <path d="M3 20v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2zM17 5a3 3 0 0 1 0 6m2 4a4 4 0 0 1 2 3v2" />
    </>
  ),
  courses: (
    <>
      <path d="M12 6v15M3 4h5a5 5 0 0 1 4 2 5 5 0 0 1 4-2h5v15h-5a5 5 0 0 0-4 2 5 5 0 0 0-4-2H3z" />
    </>
  ),
  attendance: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M7 3v4m10-4v4M3 10h18" />
    </>
  ),
  finance: (
    <>
      <ellipse cx="12" cy="6" rx="8" ry="3" />
      <path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="m10 3-.7 2.8-2 .9-2.6-1.1-2 3.4 2 1.9v2.2l-2 1.9 2 3.4 2.6-1.1 2 .9.7 2.8h4l.7-2.8 2-.9 2.6 1.1 2-3.4-2-1.9v-2.2l2-1.9-2-3.4-2.6 1.1-2-.9-.7-2.8z" />
    </>
  ),
  profile: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="10" r="3" />
      <path d="M6 18a6 6 0 0 1 12 0" />
    </>
  ),
  disclosure: <path d="m10 6 6 6-6 6" />,
  down: <path d="m6 9 6 6 6-6" />,
  back: <path d="m15 6-6 6 6 6" />,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 5 5" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
  edit: <path d="m14.5 5.5 4 4M4 20l4.5-1 11-11-3.5-3.5-11 11L4 20z" />,
  open: <path d="M13 4h7v7m0-7-9 9m8 0v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h6" />,
  download: <path d="M12 3v13m-5-5 5 5 5-5M5 21h14" />,
  reopen: <path d="M4 4v6h6M4 10a8 8 0 1 1 2 8" />,
  delete: (
    <>
      <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />
    </>
  ),
  sort: <path d="M8 20V4m-3 3 3-3 3 3m5-3v16m-3-3 3 3 3-3" />,
  sortAscending: <path d="M12 19V5m-5 5 5-5 5 5" />,
  sortDescending: <path d="M12 5v14m-5-5 5 5 5-5" />,
} satisfies Record<string, ReactNode>;

export type ControlIconName = keyof typeof icons;

export function ControlIcon({ name, className }: { name: ControlIconName; className?: string }) {
  return (
    <svg
      className={className ? "controlIcon " + className : "controlIcon"}
      aria-hidden="true"
      focusable="false"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {icons[name]}
    </svg>
  );
}
