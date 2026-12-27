import type { TableSortController } from "../hooks/useTableSort";
import type { EnrollmentDTO } from "../lib/enrollments";
import type { TranslateFn } from "../lib/i18n";
import { ControlIcon } from "./ControlIcon";
import { SortableHeader } from "./SortableHeader";

type EnrollmentRosterTableProps = {
  enrollments: EnrollmentDTO[];
  sorting: TableSortController<EnrollmentDTO>;
  billingModeLabel: (mode: string) => string;
  formatEUR?: (value: number) => string;
  onOpenStudent: (studentId: number) => void | Promise<void>;
  onEditEnrollment: (enrollment: EnrollmentDTO) => void;
  t: TranslateFn;
};

export function EnrollmentRosterTable({
  enrollments,
  sorting,
  billingModeLabel,
  formatEUR = (value) => `€${value.toFixed(2)}`,
  onOpenStudent,
  onEditEnrollment,
  t,
}: EnrollmentRosterTableProps) {
  return (
    <table className="enrollmentCompactTable">
      <thead>
        <tr>
          <SortableHeader sorting={sorting} column="student" t={t} />
          <SortableHeader sorting={sorting} column="billing" t={t} />
          <SortableHeader sorting={sorting} column="rate" t={t} align="right" />
          <SortableHeader sorting={sorting} column="materials" t={t} />
          <SortableHeader sorting={sorting} column="note" t={t} />
          <th aria-label={t("field.actions")}></th>
        </tr>
      </thead>
      <tbody>
        {sorting
          .rows(enrollments, (row) => row.id)
          .map((enrollment) => (
            <tr key={enrollment.id}>
              <td>
                <button
                  type="button"
                  className="linkButton enrollmentStudentLink"
                  onClick={() => void onOpenStudent(enrollment.studentId)}
                >
                  {enrollment.studentName}
                </button>
              </td>
              <td data-label={t("field.billing")}>{billingModeLabel(enrollment.billingMode)}</td>
              <td
                className="enrollmentCompactPrice"
                data-label={t(
                  enrollment.billingMode === "per_lesson"
                    ? "field.lessonPriceOverride"
                    : "field.subscriptionLessonPrice"
                )}
              >
                {formatEUR(
                  enrollment.billingMode === "per_lesson"
                    ? enrollment.lessonPriceOverride
                    : enrollment.subscriptionLessonPrice
                )}
              </td>
              <td data-label={t("field.materials")}>
                <span
                  className={`enrollmentMaterialsFlag ${
                    enrollment.chargeMaterials ? "enrollmentMaterialsFlag--charged" : ""
                  }`}
                >
                  {enrollment.chargeMaterials ? t("label.yes") : t("label.no")}
                </span>
              </td>
              <td data-label={t("field.note")}>
                <span className="enrollmentCompactNote" title={enrollment.note}>
                  {enrollment.note || "—"}
                </span>
              </td>
              <td className="enrollmentCompactActions">
                <button
                  type="button"
                  className="controlIconButton controlCompact"
                  aria-label={`${t("button.edit")}: ${enrollment.studentName}`}
                  title={t("button.edit")}
                  onClick={() => onEditEnrollment(enrollment)}
                >
                  <ControlIcon name="edit" />
                </button>
              </td>
            </tr>
          ))}
      </tbody>
    </table>
  );
}
