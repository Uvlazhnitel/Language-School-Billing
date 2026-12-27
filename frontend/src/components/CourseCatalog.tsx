import { ControlIcon } from "./ControlIcon";
import { useTableSort } from "../hooks/useTableSort";
import { SortableHeader, TableSortTools } from "./SortableHeader";
import { courseSortColumns } from "../lib/tableSortColumns";
import { Fragment, useId, useRef, useState, type ReactNode } from "react";
import type { CourseGroup } from "../lib/courseGroups";
import type { CourseDTO } from "../lib/courses";
import type { TranslateFn } from "../lib/i18n";

type CourseCatalogProps = {
  groups: CourseGroup[];
  openKey: string | null;
  onToggle: (key: string) => void;
  canDeleteCourses: boolean;
  courseTypeLabel: (type: string) => string;
  formatEUR: (value: number) => string;
  renderRoster?: (course: CourseDTO, onClose: () => void) => ReactNode;
  onEditCourse: (course: CourseDTO) => void;
  onDeleteCourse: (id: number) => void | Promise<void>;
  t: TranslateFn;
};

export function CourseCatalog({
  groups,
  openKey,
  onToggle,
  canDeleteCourses,
  courseTypeLabel,
  formatEUR,
  renderRoster,
  onEditCourse,
  onDeleteCourse,
  t,
}: CourseCatalogProps) {
  const sorting = useTableSort<CourseDTO>("courses", courseSortColumns(t, courseTypeLabel));
  const catalogId = useId();
  const [openRosterId, setOpenRosterId] = useState<number | null>(null);
  const rosterTrigger = useRef<HTMLButtonElement | null>(null);

  const activeGroup = groups.find((group) => group.key === openKey);
  if (openRosterId !== null && !activeGroup?.courses.some((course) => course.id === openRosterId)) {
    setOpenRosterId(null);
  }

  function closeRoster() {
    setOpenRosterId(null);
    rosterTrigger.current?.focus();
  }

  return (
    <div className="courseCatalog">
      <TableSortTools sorting={sorting} t={t} mobileSelector />
      {groups.map((group, index) => {
        const expanded = openKey === group.key;
        const panelId = `${catalogId}-subject-${index}`;
        return (
          <section className="courseSubject" key={group.key}>
            <button
              type="button"
              className="courseSubjectHeader"
              aria-expanded={expanded}
              aria-controls={panelId}
              id={`${panelId}-heading`}
              onClick={() => onToggle(group.key)}
            >
              <ControlIcon name="disclosure" className="controlDisclosureIcon" />
              <strong>{group.name}</strong>
              <span className="courseSubjectCounts">
                {t("course.subjectCounts", {
                  teachers: group.teacherCount,
                  variants: group.courses.length,
                })}
              </span>
            </button>
            <div id={panelId} hidden={!expanded} aria-labelledby={`${panelId}-heading`}>
              {expanded && (
                <table className="courseVariants">
                  <thead>
                    <tr>
                      <SortableHeader sorting={sorting} column="teacher" t={t} />
                      <SortableHeader sorting={sorting} column="type" t={t} />
                      <SortableHeader
                        sorting={sorting}
                        column="rate"
                        t={t}
                        align="right"
                        className="coursePrice"
                      />
                      <SortableHeader
                        sorting={sorting}
                        column="subscription"
                        t={t}
                        align="right"
                        className="coursePrice"
                      />
                      <th>
                        <span className="courseVisuallyHidden">{t("course.actions")}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sorting
                      .rows(group.courses, (row) => row.id)
                      .map((course) => {
                        const rosterId = `${catalogId}-roster-${course.id}`;
                        const rosterOpen = openRosterId === course.id;
                        return (
                          <Fragment key={course.id}>
                            <tr>
                              <td data-label={t("field.teacher")}>
                                {course.teacherName || t("filter.withoutTeacher")}
                              </td>
                              <td data-label={t("field.type")}>{courseTypeLabel(course.type)}</td>
                              <td className="coursePrice" data-label={t("field.lessonPrice")}>
                                {formatEUR(course.lessonPrice)}
                              </td>
                              <td className="coursePrice" data-label={t("field.subscriptionPrice")}>
                                {formatEUR(course.subscriptionPrice)}
                              </td>
                              <td className="courseVariantActions">
                                {renderRoster && (
                                  <button
                                    type="button"
                                    className="courseRosterToggle"
                                    id={`${rosterId}-button`}
                                    aria-expanded={rosterOpen}
                                    aria-controls={rosterOpen ? rosterId : undefined}
                                    onClick={(event) => {
                                      rosterTrigger.current = event.currentTarget;
                                      setOpenRosterId(rosterOpen ? null : course.id);
                                    }}
                                    onKeyDown={(event) => {
                                      if (event.key === "Escape" && rosterOpen) closeRoster();
                                    }}
                                  >
                                    <ControlIcon
                                      name="disclosure"
                                      className="controlDisclosureIcon"
                                    />
                                    {t("work.roster")}
                                  </button>
                                )}
                                <button type="button" onClick={() => onEditCourse(course)}>
                                  {t("button.edit")}
                                </button>
                                {canDeleteCourses && (
                                  <button
                                    className="btnDanger"
                                    type="button"
                                    onClick={() => void onDeleteCourse(course.id)}
                                  >
                                    {t("button.delete")}
                                  </button>
                                )}
                              </td>
                            </tr>
                            {renderRoster && rosterOpen && (
                              <tr className="courseRosterRow">
                                <td className="courseRosterCell" colSpan={5}>
                                  <section
                                    className="courseRoster"
                                    id={rosterId}
                                    aria-labelledby={`${rosterId}-button`}
                                    onKeyDown={(event) => {
                                      if (event.key !== "Escape") return;
                                      event.preventDefault();
                                      event.stopPropagation();
                                      closeRoster();
                                    }}
                                  >
                                    {renderRoster(course, closeRoster)}
                                  </section>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
