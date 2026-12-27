import { afterEach, describe, expect, it, vi } from "vitest";

import { httpTransport } from "./httpTransport";
import { ApiRequestError, AuthRequiredError, AuthorizationError } from "./shared";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

describe("httpTransport", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("posts the journal as authenticated multipart data with the browser-generated boundary", async () => {
    const file = new File(["test"], "journal.xlsx");
    const signal = new AbortController().signal;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({ teacherId: 7, year: 2026, month: 9, blocks: [] })
    );
    vi.stubGlobal("fetch", fetchMock);
    await httpTransport.previewJournalImport(file, 7, 2026, 9, signal);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/attendance/import/preview");
    expect(init).toMatchObject({ method: "POST", credentials: "include", signal });
    expect(new Headers(init?.headers).has("Content-Type")).toBe(false);
    expect(init?.body).toBeInstanceOf(FormData);
    const form = init?.body as FormData;
    expect(form.get("teacherId")).toBe("7");
    expect(form.get("year")).toBe("2026");
    expect(form.get("month")).toBe("9");
    expect((form.get("file") as File).name).toBe("journal.xlsx");
  });

  it("sends stateless rematch decisions and minimal search payloads through the authenticated transport", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ blocks: [], candidates: [], total: 0 }));
    vi.stubGlobal("fetch", fetchMock);
    const preview = { teacherId: 7, year: 2026, month: 9, sourceFilename: "journal.xlsx", blocks: [], warnings: [], summary: { blockCount: 0, groupBlocks: 0, individualBlocks: 0, studentRows: 0, studentHours: 0, teacherHours: 0, provisional: false } };
    const decisions = { blocks: [{ sourceSheet: "example", sourceStartRow: 1, courseId: 0, students: [{ sourceRow: 2, studentId: 4 }] }], acknowledgedWarnings: [] };
    const signal = new AbortController().signal;
    await httpTransport.rematchJournalImport(preview, decisions, signal);
    await httpTransport.searchJournalStudents(7, "example", 25, signal);
    const [rematch, search] = fetchMock.mock.calls;
    expect(rematch[0]).toBe("/api/attendance/import/rematch");
    expect(rematch[1]).toMatchObject({ credentials: "include", method: "POST", signal });
    expect(JSON.parse(rematch[1]?.body as string)).toEqual({ preview, decisions });
    expect(search[0]).toBe("/api/attendance/import/students/search");
    expect(JSON.parse(search[1]?.body as string)).toEqual({ teacherId: 7, query: "example", offset: 25 });
    expect(new Headers(search[1]?.headers).get("Content-Type")).toBe("application/json");
  });

  it("prepares the original file and reviewed identities, and applies the durable plan with explicit confirmation", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ importId: "plan" }));
    vi.stubGlobal("fetch", fetchMock);
    const review = { sourceFingerprint: "digest", decisions: { blocks: [], acknowledgedWarnings: [] }, expectedMatches: [], reviewedSnapshot: "snapshot" };
    await httpTransport.prepareJournalImport(new File(["test"], "journal.xlsx"), 7, 2026, 9, review);
    await httpTransport.applyJournalImport("plan", true);
    const [prepare, apply] = fetchMock.mock.calls;
    expect(prepare[0]).toBe("/api/attendance/import/prepare");
    expect(prepare[1]).toMatchObject({ credentials: "include", method: "POST" });
    const form = prepare[1]?.body as FormData;
    expect(JSON.parse(form.get("review") as string)).toEqual(review);
    expect((form.get("file") as File).name).toBe("journal.xlsx");
    expect(apply[0]).toBe("/api/attendance/import/plan/apply");
    expect(JSON.parse(apply[1]?.body as string)).toEqual({ confirmed: true });
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "stale", code: "staleReview" }, 409)));
    await expect(httpTransport.applyJournalImport("plan", true)).rejects.toMatchObject({ code: "staleReview", status: 409 });
  });

  it("uses ordered image upload and trusted photo revisions for rematch and prepare", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ id: "recognition" }));
    vi.stubGlobal("fetch", fetchMock);
    const one = new File(["1"], "one.png");
    const two = new File(["2"], "two.jpg");
    await httpTransport.recognizeJournalPhotos([one, two], 7, 2026, 9);
    const form = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(form.getAll("images").map((image) => (image as File).name)).toEqual(["one.png", "two.jpg"]);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/attendance/import/recognize");
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).has("Content-Type")).toBe(false);
    const decisions = { blocks: [], acknowledgedWarnings: [] };
    const review = { sourceFingerprint: "digest", decisions, expectedMatches: [] };
    await httpTransport.rematchJournalPhotos("recognition", 4, decisions);
    await httpTransport.prepareJournalPhotos("recognition", 4, review);
    expect(fetchMock.mock.calls[1][0]).toBe("/api/attendance/import/photos/recognition/rematch");
    expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toEqual({ revision: 4, decisions });
    expect(fetchMock.mock.calls[2][0]).toBe("/api/attendance/import/photos/recognition/prepare");
    expect(JSON.parse(fetchMock.mock.calls[2][1]?.body as string)).toEqual({ revision: 4, review });
  });

  it("reads import history with filters and an encoded import identifier", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ items: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const signal = new AbortController().signal;
    await httpTransport.listJournalHistory({ year: 2026, month: 9, teacherId: 7, status: "applied", sourceType: "photo", offset: 30 }, signal);
    await httpTransport.getJournalHistory("legacy id", signal);
    const [list, detail] = fetchMock.mock.calls;
    expect(list[0]).toBe("/api/attendance/imports?year=2026&month=9&teacherId=7&status=applied&sourceType=photo&offset=30");
    expect(detail[0]).toBe("/api/attendance/imports/legacy%20id");
    for (const [, init] of [list, detail]) {
      expect(init).toMatchObject({ credentials: "include", signal });
      expect(init?.method).toBeUndefined();
      expect(init?.body).toBeUndefined();
    }
  });

  it("reviews and confirms teacher hours using server-issued snapshots and explicit confirmation", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({}));
    vi.stubGlobal("fetch", fetchMock);
    const review = { sourceIds: ["import-1"], decisions: [{ id: "evidence", action: "include" as const, reason: "Billing-only exclusion" }] };
    await httpTransport.listTeacherHours(2026, 9);
    await httpTransport.reviewTeacherHours(7, 2026, 9, review);
    await httpTransport.confirmTeacherHours(7, 2026, 9, review, "snapshot");
    await httpTransport.reopenTeacherHours(7, 2026, 9, 3);
    await httpTransport.updateTeacherRate(7, 1500, 1250);
    const calls = fetchMock.mock.calls;
    expect(calls.map(([url]) => url)).toEqual([
      "/api/teacher-hours?year=2026&month=9", "/api/teacher-hours/7/review?year=2026&month=9",
      "/api/teacher-hours/7/confirm?year=2026&month=9", "/api/teacher-hours/7/reopen?year=2026&month=9", "/api/teacher-hours/7/rate",
    ]);
    expect(calls.every(([, init]) => init?.credentials === "include")).toBe(true);
    expect(JSON.parse(calls[2][1]?.body as string)).toEqual({ review, snapshotToken: "snapshot", confirmed: true });
    expect(JSON.parse(calls[3][1]?.body as string)).toEqual({ version: 3, confirmed: true });
    expect(JSON.parse(calls[4][1]?.body as string)).toEqual({ hourlyRateCents: 1500, expectedRateCents: 1250 });
  });

  it("preserves coded journal errors for localized display", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "invalid workbook", code: "invalidWorkbook" }, 400)));
    const request = httpTransport.previewJournalImport(new File(["test"], "journal.xlsx"), 7, 2026, 9);
    await expect(request).rejects.toBeInstanceOf(ApiRequestError);
    await expect(request).rejects.toMatchObject({ code: "invalidWorkbook" });
  });

  it("bootstraps using same-origin api by default", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/healthz")) return jsonResponse({ ready: true });
      if (url.endsWith("/api/auth/session")) {
        return jsonResponse({
          authenticated: false,
          ready: true,
          locale: "en-US",
          capabilities: { pdfDownload: true, emailSend: true, invoiceArchive: true },
        });
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await httpTransport.bootstrap();

    expect(result.ready).toBe(true);
    expect(result.capabilities.canDownloadPdf).toBe(true);
    expect(result.capabilities.canSendEmail).toBe(true);
    expect(result.capabilities.canViewInvoiceArchive).toBe(true);
    expect(result.authRequired).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("bootstraps authenticated users with persisted per-user locale", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/healthz")) return jsonResponse({ ready: true });
      if (url.endsWith("/api/auth/session")) {
        return jsonResponse({
          authenticated: true,
          ready: true,
          locale: "lv-LV",
          capabilities: { pdfDownload: true, emailSend: true, invoiceArchive: true },
          user: { id: 1, username: "tester", role: "staff" },
        });
      }
      if (url.endsWith("/api/me/locale")) {
        return jsonResponse({ locale: "ru-RU" });
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await httpTransport.bootstrap();

    expect(result.locale).toBe("ru-RU");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("falls back to session locale when per-user locale fetch fails", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/healthz")) return jsonResponse({ ready: true });
      if (url.endsWith("/api/auth/session")) {
        return jsonResponse({
          authenticated: true,
          ready: true,
          locale: "lv-LV",
          capabilities: { pdfDownload: true, emailSend: true, invoiceArchive: true },
          user: { id: 1, username: "tester", role: "staff" },
        });
      }
      if (url.endsWith("/api/me/locale")) {
        return jsonResponse({ error: "boom" }, 500);
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await httpTransport.bootstrap();

    expect(result.locale).toBe("lv-LV");
  });

  it("uses VITE_API_BASE_URL override", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "http://localhost:9999/api");
    const fetchMock = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);

    await httpTransport.listStudents("", true);

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:9999/api/students?q=&includeInactive=true",
      expect.objectContaining({ credentials: "include" })
    );
  });

  it("maps student duplicate-check endpoint", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/students/duplicate-check")) {
        return jsonResponse({
          exactMatch: {
            id: 7,
            version: 1,
            fullName: "Anna Student",
            personalCode: "020202-23456",
            phone: "123",
            email: "anna@example.com",
            note: "",
            isMinor: false,
            payerName: "",
            payerRole: "",
            isActive: true,
            balance: 0,
            debt: 0,
          },
          possibleMatches: [],
        });
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      httpTransport.checkStudentDuplicates(
        "Anna Student",
        "020202-23456",
        "123",
        "anna@example.com"
      )
    ).resolves.toEqual({
      exactMatch: expect.objectContaining({
        id: 7,
        fullName: "Anna Student",
        personalCode: "020202-23456",
      }),
      possibleMatches: [],
    });
  });

  it("maps atomic student onboarding endpoint", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.endsWith("/api/students/onboard")) {
        throw new Error(`unexpected url ${url}`);
      }
      expect(JSON.parse(String(init?.body))).toEqual({
        student: expect.objectContaining({ fullName: "Anna Student" }),
        enrollment: expect.objectContaining({ courseId: 4, billingMode: "per_lesson" }),
      });
      return jsonResponse(
        {
          student: { id: 7, fullName: "Anna Student" },
          enrollments: [{ id: 9, studentId: 7, courseId: 4 }],
          enrollment: { id: 9, studentId: 7, courseId: 4 },
        },
        201
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      httpTransport.createStudentWithEnrollment(
        {
          fullName: "Anna Student",
          personalCode: "",
          phone: "",
          email: "",
          note: "",
          isMinor: false,
          payerName: "",
          payerRole: "",
        },
        {
          courseId: 4,
          billingMode: "per_lesson",
          chargeMaterials: true,
          lessonPriceOverride: 15,
          subscriptionLessonPrice: 0,
          note: "",
        }
      )
    ).resolves.toEqual({
      student: expect.objectContaining({ id: 7 }),
      enrollments: [expect.objectContaining({ id: 9 })],
      enrollment: expect.objectContaining({ id: 9 }),
    });
  });

  it("maps multi-course student onboarding and bulk enrollment endpoints", async () => {
    const enrollments = [
      {
        courseId: 4,
        billingMode: "per_lesson" as const,
        chargeMaterials: true,
        lessonPriceOverride: 15,
        subscriptionLessonPrice: 0,
        note: "",
      },
      {
        courseId: 5,
        billingMode: "per_lesson" as const,
        chargeMaterials: false,
        lessonPriceOverride: 25,
        subscriptionLessonPrice: 0,
        note: "",
      },
    ];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const payload = JSON.parse(String(init?.body));
      if (url.endsWith("/api/students/onboard")) {
        expect(payload.enrollments).toEqual(enrollments);
        return jsonResponse(
          {
            student: { id: 7, fullName: "Anna Student" },
            enrollments: enrollments.map((item, index) => ({ id: index + 10, ...item })),
            enrollment: { id: 10, ...enrollments[0] },
          },
          201
        );
      }
      if (url.endsWith("/api/enrollments/bulk")) {
        expect(payload).toEqual({ studentId: 7, enrollments });
        return jsonResponse(
          {
            enrollments: [{ id: 11, ...enrollments[1] }],
            skippedCourseIds: [4],
          },
          201
        );
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const student = {
      fullName: "Anna Student",
      personalCode: "",
      phone: "",
      email: "",
      note: "",
      isMinor: false,
      payerName: "",
      payerRole: "",
    };
    await expect(httpTransport.createStudentWithEnrollments(student, enrollments)).resolves.toEqual(
      expect.objectContaining({
        enrollments: expect.arrayContaining([expect.objectContaining({ id: 10 })]),
      })
    );
    await expect(httpTransport.createEnrollmentsBulk(7, enrollments)).resolves.toEqual({
      enrollments: [expect.objectContaining({ id: 11 })],
      skippedCourseIds: [4],
    });
  });

  it("updates enrollment active state with optimistic locking", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toMatch(/\/api\/enrollments\/42\/active$/);
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({ version: 3, active: false });
      return jsonResponse({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(httpTransport.setEnrollmentActive(42, 3, false)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns restored student credit when reopening an invoice", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toMatch(/\/api\/invoices\/128\/reopen-draft$/);
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({ version: 2 });
      return jsonResponse({ restoredCredit: 100 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(httpTransport.reopenToDraft(128, 2)).resolves.toEqual({ restoredCredit: 100 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps invoice pdf endpoints", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/invoices/12/pdf-status")) return jsonResponse({ ready: true });
      if (url.endsWith("/api/invoices/12/pdf")) {
        return jsonResponse({ filename: "invoice-12.pdf", downloadUrl: "/api/invoices/12/pdf" });
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(httpTransport.hasPdf(12)).resolves.toBe(true);
    await expect(httpTransport.ensurePdf(12)).resolves.toEqual({
      filename: "invoice-12.pdf",
      downloadUrl: "/api/invoices/12/pdf",
    });
  });

  it("creates payments through the standard endpoint with all fields", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.endsWith("/api/payments")) {
        throw new Error(`unexpected url ${url}`);
      }
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({
        studentId: 7,
        invoiceId: 12,
        amount: 45.5,
        method: "bank",
        paidAt: "2026-06-02",
        note: "invoice payment",
        operationId: "c67d73d2-5a60-4197-b8db-ac45d1c83532",
      });
      return jsonResponse(
        {
          id: 21,
          studentId: 7,
          invoiceId: 12,
          amount: 45.5,
          method: "bank",
          paidAt: "2026-06-02T00:00:00Z",
          note: "invoice payment",
          createdAt: "2026-06-02T12:00:00Z",
        },
        201
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      httpTransport.createPayment(
        7,
        12,
        45.5,
        "bank",
        "2026-06-02",
        "invoice payment",
        "c67d73d2-5a60-4197-b8db-ac45d1c83532"
      )
    ).resolves.toEqual(expect.objectContaining({ id: 21, invoiceId: 12 }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maps invoice issue endpoints with pdf status", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/invoices/12/issue")) {
        return jsonResponse({ number: "LS-202606-001", pdfReady: false, pdfStatus: "pending" });
      }
      if (url.endsWith("/api/invoices/issue-all")) {
        return jsonResponse({
          count: 2,
          pdfPaths: ["/tmp/LS-202606-001.pdf"],
          generatedCount: 1,
          pendingCount: 1,
        });
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(httpTransport.issueInvoice(12, 3)).resolves.toEqual({
      number: "LS-202606-001",
      pdfReady: false,
      pdfStatus: "pending",
    });
    await expect(httpTransport.issueAllInvoices(2026, 6)).resolves.toEqual({
      count: 2,
      pdfPaths: ["/tmp/LS-202606-001.pdf"],
      generatedCount: 1,
      pendingCount: 1,
    });
  });

  it("maps ensure-all-pdfs endpoint", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/invoices/ensure-pdf-all")) {
        return jsonResponse({
          year: 2026,
          month: 6,
          processed: 2,
          generatedCount: 1,
          alreadyReadyCount: 1,
          failedCount: 0,
          items: [
            {
              invoiceId: 1,
              number: "LS-202606-001",
              studentName: "Alice",
              status: "issued",
              result: "generated",
            },
            {
              invoiceId: 2,
              number: "LS-202606-002",
              studentName: "Bob",
              status: "paid",
              result: "already_ready",
            },
          ],
        });
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(httpTransport.ensureAllPdfs(2026, 6)).resolves.toEqual({
      year: 2026,
      month: 6,
      processed: 2,
      generatedCount: 1,
      alreadyReadyCount: 1,
      failedCount: 0,
      items: [
        {
          invoiceId: 1,
          number: "LS-202606-001",
          studentName: "Alice",
          status: "issued",
          result: "generated",
        },
        {
          invoiceId: 2,
          number: "LS-202606-002",
          studentName: "Bob",
          status: "paid",
          result: "already_ready",
        },
      ],
    });
  });

  it("maps invoice email endpoints", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/invoices/12/email-preview")) {
        return jsonResponse({
          to: "alice@example.com",
          subject: "Rēķins LS-202606-001",
          body: "Labdien!",
          attachmentFilename: "LS-202606-001.pdf",
        });
      }
      if (url.endsWith("/api/invoices/12/send-email")) {
        return jsonResponse({
          to: "alice@example.com",
          subject: "Rēķins LS-202606-001",
          attachmentFilename: "LS-202606-001.pdf",
          sentAt: "2026-06-15T12:00:00Z",
        });
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(httpTransport.previewInvoiceEmail(12)).resolves.toEqual({
      to: "alice@example.com",
      subject: "Rēķins LS-202606-001",
      body: "Labdien!",
      attachmentFilename: "LS-202606-001.pdf",
    });
    await expect(
      httpTransport.sendInvoiceEmail(12, {
        to: "alice@example.com",
        subject: "Rēķins LS-202606-001",
        body: "Labdien!",
      })
    ).resolves.toEqual({
      to: "alice@example.com",
      subject: "Rēķins LS-202606-001",
      attachmentFilename: "LS-202606-001.pdf",
      sentAt: "2026-06-15T12:00:00Z",
    });
  });

  it("maps invoice email settings endpoints", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/settings/invoice-email")) {
        return jsonResponse({
          subjectTemplate: "Rēķins {invoice_number}",
          bodyTemplate: "Labdien!",
          replyTo: "hello@example.com",
          availablePlaceholders: ["{invoice_number}"],
        });
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(httpTransport.getInvoiceEmailSettings()).resolves.toEqual({
      subjectTemplate: "Rēķins {invoice_number}",
      bodyTemplate: "Labdien!",
      replyTo: "hello@example.com",
      availablePlaceholders: ["{invoice_number}"],
    });
    await expect(
      httpTransport.saveInvoiceEmailSettings({
        subjectTemplate: "",
        bodyTemplate: "",
        replyTo: "",
      })
    ).resolves.toEqual({
      subjectTemplate: "Rēķins {invoice_number}",
      bodyTemplate: "Labdien!",
      replyTo: "hello@example.com",
      availablePlaceholders: ["{invoice_number}"],
    });
  });

  it("maps invoice archive endpoint", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/invoice-archive")) {
        return jsonResponse({
          years: [
            {
              year: 2026,
              count: 4,
              expandedByDefault: true,
              months: [
                {
                  month: 6,
                  count: 4,
                  expandedByDefault: true,
                  invoices: [
                    {
                      invoiceId: 1001,
                      year: 2026,
                      month: 6,
                      number: "LS-202606-001",
                      studentName: "Archive Student",
                      recipientName: "Archive Parent",
                      total: 30,
                      status: "issued",
                      pdfStatus: "ready",
                      pdfUpdatedAt: "2026-06-15T12:00:00Z",
                      openUrl: "/api/invoice-archive/2026/06/LS-202606-001.pdf/open",
                      downloadUrl: "/api/invoice-archive/2026/06/LS-202606-001.pdf/download",
                    },
                    {
                      invoiceId: 1002,
                      year: 2026,
                      month: 6,
                      number: "LS-202606-002",
                      studentName: "Missing Student",
                      recipientName: "Missing Parent",
                      total: 40,
                      status: "issued",
                      pdfStatus: "missing",
                    },
                    {
                      invoiceId: 1003,
                      year: 2026,
                      month: 6,
                      number: "LS-202606-003",
                      studentName: "Outdated Student",
                      recipientName: "Outdated Parent",
                      total: 50,
                      status: "paid",
                      pdfStatus: "outdated",
                      pdfUpdatedAt: "2026-06-14T12:00:00Z",
                    },
                    {
                      invoiceId: 1004,
                      year: 2026,
                      month: 6,
                      number: "LS-202606-004",
                      studentName: "Error Student",
                      recipientName: "Error Parent",
                      total: 60,
                      status: "issued",
                      pdfStatus: "error",
                    },
                  ],
                },
              ],
            },
          ],
        });
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(httpTransport.listInvoiceArchive()).resolves.toEqual({
      years: [
        {
          year: 2026,
          count: 4,
          expandedByDefault: true,
          months: [
            {
              month: 6,
              count: 4,
              expandedByDefault: true,
              invoices: [
                {
                  invoiceId: 1001,
                  year: 2026,
                  month: 6,
                  number: "LS-202606-001",
                  studentName: "Archive Student",
                  recipientName: "Archive Parent",
                  total: 30,
                  status: "issued",
                  pdfStatus: "ready",
                  pdfUpdatedAt: "2026-06-15T12:00:00Z",
                  openUrl: "/api/invoice-archive/2026/06/LS-202606-001.pdf/open",
                  downloadUrl: "/api/invoice-archive/2026/06/LS-202606-001.pdf/download",
                },
                {
                  invoiceId: 1002,
                  year: 2026,
                  month: 6,
                  number: "LS-202606-002",
                  studentName: "Missing Student",
                  recipientName: "Missing Parent",
                  total: 40,
                  status: "issued",
                  pdfStatus: "missing",
                },
                {
                  invoiceId: 1003,
                  year: 2026,
                  month: 6,
                  number: "LS-202606-003",
                  studentName: "Outdated Student",
                  recipientName: "Outdated Parent",
                  total: 50,
                  status: "paid",
                  pdfStatus: "outdated",
                  pdfUpdatedAt: "2026-06-14T12:00:00Z",
                },
                {
                  invoiceId: 1004,
                  year: 2026,
                  month: 6,
                  number: "LS-202606-004",
                  studentName: "Error Student",
                  recipientName: "Error Parent",
                  total: 60,
                  status: "issued",
                  pdfStatus: "error",
                },
              ],
            },
          ],
        },
      ],
    });
  });

  it("creates backups and returns safe metadata", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ filename: "app-20260602.sqlite" }))
    );

    await expect(httpTransport.createBackup()).resolves.toEqual({
      filename: "app-20260602.sqlite",
    });
  });

  it("uses per-user locale endpoints", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/me/locale")) {
        return jsonResponse({ locale: "ru-RU" });
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(httpTransport.getLocale()).resolves.toBe("ru-RU");
    await expect(httpTransport.setLocale("ru-RU")).resolves.toBeUndefined();
  });

  it("throws readable error messages", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "boom" }, 400))
    );

    await expect(httpTransport.getStudent(1)).rejects.toThrow("boom");
  });

  it("surfaces 401 as auth errors", async () => {
    vi.stubGlobal("window", { dispatchEvent: vi.fn() } as unknown as Window);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "auth" }, 401))
    );

    await expect(httpTransport.getStudent(1)).rejects.toBeInstanceOf(AuthRequiredError);
  });

  it("surfaces 403 as authorization errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "forbidden" }, 403))
    );

    await expect(httpTransport.createBackup()).rejects.toBeInstanceOf(AuthorizationError);
  });
  it("uses account notice routes and forwards the account's cancellation signal", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith("/dismiss")
        ? new Response(null, { status: 204 })
        : jsonResponse({ serverNow: "2026-10-20T10:00:00Z", notice: null })
    );
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    await httpTransport.visitReleaseNotice(controller.signal);
    await httpTransport.dismissReleaseNotice("release-1", controller.signal);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/me/release-notices/current/visit",
      expect.objectContaining({ method: "POST", signal: controller.signal })
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/me/release-notices/release-1/dismiss",
      expect.objectContaining({ method: "POST", signal: controller.signal })
    );
  });
  it("does not expire a new login because an older announcement request returned 401", async () => {
    const dispatch = vi.fn();
    vi.stubGlobal("window", { dispatchEvent: dispatch });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "old session" }, 401))
    );
    await expect(httpTransport.visitReleaseNotice()).rejects.toBeInstanceOf(AuthRequiredError);
    await expect(httpTransport.dismissReleaseNotice("release-1")).rejects.toBeInstanceOf(
      AuthRequiredError
    );
    expect(dispatch).not.toHaveBeenCalled();
  });
});
