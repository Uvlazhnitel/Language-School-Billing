import { describe, expect, it } from "vitest";

import { buildStudentActivity } from "./studentActivity";
import { createTranslator } from "./i18n";

describe("studentActivity", () => {
  it("uses real enrollment and invoice dates in chronological order", () => {
    const t = createTranslator("ru-RU");

    const items = buildStudentActivity({
      enrollments: [
        {
          id: 7,
          version: 1,
          studentId: 1,
          studentName: "Alice",
          courseId: 10,
          courseName: "Latviešu valoda",
          courseType: "group",
          teacherName: "Natalja",
          billingMode: "per_lesson",
          chargeMaterials: true,
          lessonPriceOverride: 17.5,
          subscriptionLessonPrice: 0,
          note: "",
          createdAt: "2026-06-03T11:15:00Z",
        },
      ],
      payments: [],
      invoices: [
        {
          id: 5,
          version: 2,
          studentId: 1,
          studentName: "Alice",
          year: 2026,
          month: 6,
          total: 17.5,
          status: "draft",
          linesCount: 1,
          pdfReady: false,
          eventDate: "2026-06-02T09:30:00Z",
          emailCommunicationStatus: "not_sent",
        },
      ],
      paymentMethodLabel: (method) => method,
      invoiceStatusLabel: (mode) => mode,
      t,
    });

    expect(items[0]?.when).toBe("2026-06-03T11:15:00Z");
    expect(items[1]?.when).toBe("2026-06-02T09:30:00Z");
    expect(items.some((item) => item.when.startsWith("9999-"))).toBe(false);
  });
});
