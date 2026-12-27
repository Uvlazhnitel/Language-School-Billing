import { useEffect, useState } from "react";
import { useTableSort } from "../hooks/useTableSort";
import { listEnrollments, type EnrollmentDTO } from "../lib/enrollments";
import type { TranslateFn } from "../lib/i18n";
import { enrollmentSortColumns } from "../lib/tableSortColumns";
import { EnrollmentRosterTable } from "./EnrollmentRosterTable";

type CourseRosterPanelProps = {
  courseId: number;
  revision: number;
  visible: boolean;
  billingModeLabel: (mode: string) => string;
  formatEUR: (value: number) => string;
  onOpenStudent: (studentId: number) => void | Promise<void>;
  onAdd: () => void;
  onEditEnrollment: (enrollment: EnrollmentDTO) => void;
  onClose: () => void;
  t: TranslateFn;
};

export function CourseRosterPanel({
  courseId,
  revision,
  visible,
  billingModeLabel,
  formatEUR,
  onOpenStudent,
  onAdd,
  onEditEnrollment,
  onClose,
  t,
}: CourseRosterPanelProps) {
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ rows?: EnrollmentDTO[]; failed?: boolean }>({});
  const sorting = useTableSort<EnrollmentDTO>(
    "course-roster",
    enrollmentSortColumns(t, billingModeLabel),
    { key: "student", direction: "asc" }
  );

  useEffect(() => {
    if (!visible) return;
    let current = true;
    void listEnrollments(undefined, courseId).then(
      (rows) => {
        if (current) setResult({ rows });
      },
      () => {
        if (current) setResult(({ rows }) => ({ rows, failed: true }));
      }
    );
    return () => {
      current = false;
    };
  }, [courseId, revision, visible, attempt]);

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const rows = result.rows?.filter((row) =>
    row.studentName.toLocaleLowerCase().includes(normalizedQuery)
  );
  const loading = !result.rows && !result.failed;

  return (
    <>
      <div className="courseRosterHeader">
        <h2>{t("work.roster")}</h2>
        <div className="courseRosterActions">
          <button type="button" className="btnPrimary" onClick={onAdd}>
            {t("button.addToCourse")}
          </button>
          <button type="button" onClick={onClose}>
            {t("button.close")}
          </button>
        </div>
      </div>
      {!!result.rows?.length && (
        <input
          className="courseRosterSearch"
          type="search"
          aria-label={t("msg.searchPlaceholderEnrollment")}
          placeholder={t("msg.searchPlaceholderEnrollment")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {loading && <p role="status">{t("label.loading")}</p>}
      {result.failed && (
        <div className="courseRosterError">
          <span role="alert">{t("course.rosterLoadError")}</span>
          <button
            type="button"
            onClick={() => {
              setResult(({ rows }) => ({ rows }));
              setAttempt((previous) => previous + 1);
            }}
          >
            {t("work.retry")}
          </button>
        </div>
      )}
      {rows &&
        (rows.length ? (
          <EnrollmentRosterTable
            enrollments={rows}
            sorting={sorting}
            billingModeLabel={billingModeLabel}
            formatEUR={formatEUR}
            onOpenStudent={onOpenStudent}
            onEditEnrollment={onEditEnrollment}
            t={t}
          />
        ) : (
          <p role="status">
            {t(result.rows?.length ? "msg.noStudentsFound" : "course.rosterEmpty")}
          </p>
        ))}
    </>
  );
}
