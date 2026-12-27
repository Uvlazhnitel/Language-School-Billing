import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "../lib/i18n";
import { TeacherHoursScreen } from "./TeacherHoursScreen";

describe("teacher hours screen", () => {
  it("shows a loading state while the monthly register is fetched", () => {
    const t = createTranslator("en-US");
    expect(
      renderToStaticMarkup(
        <TeacherHoursScreen year={2026} month={9} t={t} formatEUR={(n) => `€${n.toFixed(2)}`} />
      )
    ).toContain(t("label.loading"));
  });
  it.each(["en-US", "lv-LV", "ru-RU"] as const)(
    "localizes confirmation, journal states and evidence review in %s",
    (locale) => {
      const t = createTranslator(locale);
      for (const key of [
        "title",
        "status.no_journal",
        "status.review_required",
        "status.confirmed",
        "confirm",
        "reopen",
        "issue.billingExclusion",
        "issue.photoExcludedPage",
        "exactOverlap",
        "error.duplicateSource",
        "newSources",
      ]) {
        expect(t(`teacherHours.${key}`)).not.toBe(`teacherHours.${key}`);
      }
    }
  );
});
