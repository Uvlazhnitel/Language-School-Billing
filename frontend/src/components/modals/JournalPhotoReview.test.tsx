import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PhotoSession } from "../../lib/api";
import { createTranslator } from "../../lib/i18n";
import { JournalPhotoPicker, JournalPhotoReview } from "./JournalPhotoReview";
import { pageEdit, photoExclusions, photoFilesError } from "../../lib/journalVision";

const t = createTranslator("en-US");
const file = new File(["synthetic"], "page.png", { type: "image/png" });
const session: PhotoSession = {
  id: "recognition",
  revision: 1,
  sourceFingerprint: "digest",
  expiresAt: "2026-09-01T10:00:00Z",
  metadata: { teacherId: 1, year: 2026, month: 9, sourceFilename: "page.png", sourceType: "photo" },
  ready: false,
  overlaps: [],
  overlapsConfirmed: false,
  usage: { model: "synthetic", requests: 1, inputTokens: 10, outputTokens: 20 },
  pages: [
    {
      hash: "page",
      filename: "page.png",
      confirmed: false,
      excluded: false,
      status: "recognized",
      incomplete: false,
      issues: [{ code: "unreadableCell", blockId: 1, rowId: 1, columnId: 2 }],
      blocks: [
        {
          id: 1,
          label: "Grupa",
          incomplete: false,
          columns: [
            { id: 1, rawDate: "3", status: "readable" },
            { id: 2, rawDate: "10", status: "readable" },
          ],
          rows: [
            {
              id: 1,
              rawName: "Synthetic Student",
              status: "readable",
              cells: [
                { columnId: 1, rawValue: "1.5", status: "readable" },
                { columnId: 2, rawValue: "", status: "unreadable" },
              ],
            },
          ],
        },
      ],
      totals: [
        {
          blockId: 1,
          lessonType: "individual",
          teacherHours: 1.5,
          rows: [{ rowId: 1, hours: 1.5, complete: false }],
        },
      ],
      usage: { model: "synthetic", requests: 1, inputTokens: 10, outputTokens: 20 },
    },
  ],
};

describe("photo journal review", () => {
  it("shows upload limits, individual thumbnails and reorder controls", () => {
    const markup = renderToStaticMarkup(
      <JournalPhotoPicker files={[file]} onChange={vi.fn()} disabled={false} t={t} />
    );
    expect(markup).toContain('multiple=""');
    expect(markup).toContain("page.png");
    expect(markup).toContain("Move page.png earlier");
    expect(markup).toContain("Move page.png later");
    expect(photoFilesError([file])).toBe("");
    expect(photoFilesError([new File(["x"], "page.pdf")])).toBe("invalidImage");
    expect(photoFilesError(Array(11).fill(file))).toBe("photoLimit");
  });

  it("exposes unreadable cells visibly, preserves known totals and blocks matching", () => {
    const markup = renderToStaticMarkup(
      <JournalPhotoReview
        session={session}
        files={[file]}
        locale="en-US"
        t={t}
        busy={false}
        onSession={vi.fn()}
        onContinue={vi.fn()}
      />
    );
    expect(markup).toContain("Synthetic Student");
    expect(markup).toContain("journalPhotoUnknown");
    expect(markup).toContain('placeholder="?"');
    expect(markup).toContain("Known hours only");
    expect(markup).toContain("Resolve this uncertain value");
    expect(markup).toContain('disabled="">Continue to matching');
  });

  it("sends editable source coordinates separately from provider output and summary values", () => {
    const edit = pageEdit(session.pages[0]);
    edit.blocks[0].rows[0].cells[1].rawValue = "0,75";
    expect(session.pages[0].blocks[0].rows[0].cells[1].rawValue).toBe("");
    expect(edit).not.toHaveProperty("usage");
    expect(edit).not.toHaveProperty("totals");
    const excluded = {
      ...session,
      pages: [{ ...session.pages[0], excluded: true, reason: "Duplicate image area" }],
    };
    expect(photoExclusions(excluded)).toEqual([
      { name: "page.png", source: "page.png", reason: "Duplicate image area" },
    ]);
  });

  it.each(["en-US", "lv-LV", "ru-RU"] as const)("localizes photo review in %s", (locale) => {
    const translate = createTranslator(locale);
    for (const key of [
      "journal.photo.confirmPage",
      "journal.photo.status.unreadable",
      "journal.photo.issue.invalidHours",
      "journal.error.photoExpired",
    ]) {
      expect(translate(key)).not.toBe(key);
    }
  });
});
