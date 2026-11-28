import { useState } from "react";
import type { EnrollmentDTO } from "../lib/enrollments";
import type { TranslateFn } from "../lib/i18n";
import { enrollmentPrice, parseEnrollmentPrice } from "../lib/enrollmentPrice";

export function StudentEnrollments({
  enrollments,
  t,
  formatEUR,
  billingModeLabel,
  endingEnrollmentId,
  onEndEnrollment,
  onEditEnrollment,
  onUpdateEnrollmentPrice,
}: {
  enrollments: EnrollmentDTO[];
  t: TranslateFn;
  formatEUR: (amount: number) => string;
  billingModeLabel: (mode: string) => string;
  endingEnrollmentId: number | null;
  onEndEnrollment: (enrollment: EnrollmentDTO) => void;
  onEditEnrollment: (enrollment: EnrollmentDTO) => void;
  onUpdateEnrollmentPrice: (enrollment: EnrollmentDTO, price: number) => Promise<boolean>;
}) {
  const [editingPriceEnrollmentId, setEditingPriceEnrollmentId] = useState<number | null>(null);
  const [savingPriceEnrollmentId, setSavingPriceEnrollmentId] = useState<number | null>(null);
  const [priceDraft, setPriceDraft] = useState("");
  const [priceInvalid, setPriceInvalid] = useState(false);

  const startPriceEdit = (enrollment: EnrollmentDTO) => {
    if (editingPriceEnrollmentId !== null || savingPriceEnrollmentId !== null) return;
    setEditingPriceEnrollmentId(enrollment.id);
    setPriceDraft(enrollmentPrice(enrollment).toFixed(2));
    setPriceInvalid(false);
  };

  const cancelPriceEdit = () => {
    if (savingPriceEnrollmentId !== null) return;
    setEditingPriceEnrollmentId(null);
    setPriceDraft("");
    setPriceInvalid(false);
  };

  const savePrice = async (enrollment: EnrollmentDTO) => {
    if (!onUpdateEnrollmentPrice || savingPriceEnrollmentId !== null) return;
    const price = parseEnrollmentPrice(priceDraft);
    if (price === null) {
      setPriceInvalid(true);
      return;
    }

    setSavingPriceEnrollmentId(enrollment.id);
    try {
      const saved = await onUpdateEnrollmentPrice(enrollment, price);
      if (saved) {
        setEditingPriceEnrollmentId(null);
        setPriceDraft("");
        setPriceInvalid(false);
      }
    } finally {
      setSavingPriceEnrollmentId(null);
    }
  };

  return (
    <section className="detailCard detailCard--wide">
      <div className="detailCardHeader">
        <h3>{t("label.coursesAndEnrollments")}</h3>
      </div>
      {enrollments.length === 0 ? (
        <div className="empty">{t("msg.noEnrollments")}</div>
      ) : (
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th>{t("field.course")}</th>
                <th>{t("field.teacher")}</th>
                <th>{t("field.billing")}</th>
                <th style={{ textAlign: "right" }}>{t("field.lessonPriceOverride")}</th>
                <th>{t("field.materials")}</th>
                <th>{t("field.note")}</th>
                <th>{t("field.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {enrollments.map((enrollment) => (
                <tr key={enrollment.id}>
                  <td>
                    {enrollment.courseName}
                    {enrollment.isActive === false && <small>{t("work.ended")}</small>}
                  </td>
                  <td>{enrollment.teacherName || "—"}</td>
                  <td>{billingModeLabel(enrollment.billingMode)}</td>
                  <td className="enrollmentPriceCell">
                    {editingPriceEnrollmentId === enrollment.id ? (
                      <div className="enrollmentPriceEditBlock">
                        <div className="enrollmentPriceEditor">
                          <input
                            className={priceInvalid ? "inputInvalid" : undefined}
                            type="text"
                            inputMode="decimal"
                            value={priceDraft}
                            disabled={savingPriceEnrollmentId === enrollment.id}
                            autoFocus
                            aria-label={t("field.lessonPriceOverride")}
                            aria-invalid={priceInvalid}
                            onFocus={(event) => event.currentTarget.select()}
                            onChange={(event) => {
                              setPriceDraft(event.target.value);
                              setPriceInvalid(false);
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                void savePrice(enrollment);
                              } else if (event.key === "Escape") {
                                event.preventDefault();
                                cancelPriceEdit();
                              }
                            }}
                          />
                          <span>EUR</span>
                          <button
                            className="enrollmentPriceEditorAction enrollmentPriceEditorSave"
                            type="button"
                            disabled={savingPriceEnrollmentId === enrollment.id}
                            aria-label={t("button.savePrice")}
                            title={t("button.savePrice")}
                            onClick={() => void savePrice(enrollment)}
                          >
                            ✓
                          </button>
                          <button
                            className="enrollmentPriceEditorAction"
                            type="button"
                            disabled={savingPriceEnrollmentId === enrollment.id}
                            aria-label={t("button.cancelPriceEdit")}
                            title={t("button.cancelPriceEdit")}
                            onClick={cancelPriceEdit}
                          >
                            ×
                          </button>
                        </div>
                        {priceInvalid && (
                          <span className="enrollmentPriceError">
                            {t("msg.lessonPriceOverrideRange")}
                          </span>
                        )}
                      </div>
                    ) : enrollment.isActive !== false ? (
                      <button
                        className="inlinePriceButton"
                        type="button"
                        disabled={
                          editingPriceEnrollmentId !== null || savingPriceEnrollmentId !== null
                        }
                        aria-label={t("button.editLessonPrice")}
                        title={t("button.editLessonPrice")}
                        onClick={() => startPriceEdit(enrollment)}
                      >
                        {formatEUR(enrollmentPrice(enrollment))}
                      </button>
                    ) : (
                      formatEUR(enrollmentPrice(enrollment))
                    )}
                  </td>
                  <td>{enrollment.chargeMaterials ? t("label.yes") : t("label.no")}</td>
                  <td>{enrollment.note || "—"}</td>
                  <td>
                    {enrollment.isActive !== false && (
                      <>
                        <button onClick={() => onEditEnrollment(enrollment)}>
                          {t("button.edit")}
                        </button>
                        <button
                          className="secondaryActionButton"
                          type="button"
                          disabled={endingEnrollmentId !== null}
                          onClick={() => onEndEnrollment(enrollment)}
                        >
                          {endingEnrollmentId === enrollment.id
                            ? t("button.endingEnrollment")
                            : t("button.endEnrollment")}
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
