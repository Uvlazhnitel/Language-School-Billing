# LangSchool

Web-only billing and operations system for a small language school.

LangSchool helps a school administrator manage students, enrollments, attendance, invoices, payments, debt follow-up, and backups from a browser-based interface.

## Features

- students with adult/minor handling and payer contact fields
- courses and teachers
- enrollments with billing mode and discounts
- attendance for `per_lesson` students
- shared monthly lesson counts for `subscription` courses
- invoice draft generation, issuing, reopening, PDF generation, and PDF download
- payments and debtor tracking
- role-based browser login with persistent sessions
- database and invoice-file backups

## Stack

- Backend: Go
- HTTP server: Go `net/http`
- Frontend: React + Vite + TypeScript
- ORM: ent
- Database: SQLite
- PDF invoices: `go-pdf/fpdf`
- Deployment: Docker Compose

## Repository Layout

- [cmd/web/main.go](/Users/uvlazhnitel/Documents/coding/langschool/langschool/cmd/web/main.go) — web server entrypoint
- [cmd/backupctl/main.go](/Users/uvlazhnitel/Documents/coding/langschool/langschool/cmd/backupctl/main.go) — backup and restore CLI for deployed environments
- [internal/](/Users/uvlazhnitel/Documents/coding/langschool/langschool/internal) — business logic, auth, runtime, PDF, and HTTP handlers
- [ent/](/Users/uvlazhnitel/Documents/coding/langschool/langschool/ent) — schema and generated ORM
- [frontend/](/Users/uvlazhnitel/Documents/coding/langschool/langschool/frontend) — React application
- [compose.yaml](/Users/uvlazhnitel/Documents/coding/langschool/langschool/compose.yaml) — primary deployment entrypoint

## Runtime Storage

The server runtime is configured through environment variables:

- `APP_BASE_URL`
- `APP_DATA_DIR`
- `INVOICES_DIR`
- `BACKUPS_DIR`
- `LS_FONTS_DIR`
- `ADMIN_USERNAME`
- `ADMIN_PASSWORD`
- `SESSION_SECRET`

The included Docker setup uses these paths:

- `/var/lib/langschool/data`
- `/var/lib/langschool/invoices`
- `/var/lib/langschool/backups`
- `/app/fonts`

The SQLite database file is stored at `${APP_DATA_DIR}/app.sqlite`.

## Backups and Safety

- startup creates a pre-migration backup before schema changes
- startup stops if that backup cannot be created
- manual backups are available in the web UI for authorized users
- `backupctl` can create and restore DB/full backups from the server side

Backup formats:

- `app-YYYYMMDD-HHMMSS.sqlite` — database only
- `full-YYYYMMDD-HHMMSS.tar.gz` — database plus invoice files

## Requirements

- Go 1.24+
- Node.js 22+
- npm
- Docker and Docker Compose

## Local Development

Install dependencies:

```bash
go mod download
cd frontend
npm install
cd ..
```

Run the backend:

```bash
go run ./cmd/web
```

Run the frontend dev server in another terminal:

```bash
cd frontend
npm run dev
```

Vite proxies `/api` and `/healthz` to `http://127.0.0.1:8080` by default.

## Docker-First Run

Create `.env` from [.env.example](/Users/uvlazhnitel/Documents/coding/langschool/langschool/.env.example), then start the app:

```bash
docker build -t langschool:local .
docker compose build
docker compose up -d
```

The compose file publishes the app on `http://localhost:8082`.

## Published Docker Images

Release tags publish multi-platform images for `linux/amd64` and `linux/arm64` to GitHub Container Registry:

```bash
docker pull ghcr.io/uvlazhnitel/language-school-billing:1.2.3
```

Run a published image with persistent storage:

```bash
docker run -d --name langschool --restart unless-stopped -p 8082:8080 --env-file .env \
  -v langschool-data:/var/lib/langschool/data \
  -v langschool-invoices:/var/lib/langschool/invoices \
  -v langschool-backups:/var/lib/langschool/backups \
  ghcr.io/uvlazhnitel/language-school-billing:1.2.3
```

A stable Git tag such as `v1.2.3` publishes image tags `1.2.3`, `1.2`, `1`, and `latest`. A prerelease such as `v1.2.3-beta.1` publishes only `1.2.3-beta.1` and never updates `latest`.

## Testing

Backend:

```bash
go test ./...
```

Frontend:

```bash
cd frontend
npm test
```

## Billing Model

### `per_lesson`

- each student is billed from their own attendance for the selected month
- attendance is editable per enrollment
- issued / paid / canceled invoices lock attendance until the invoice is returned to draft

### `subscription`

- invoice totals depend on the number of lessons actually held for the course in that month
- that lesson count is shared at the course level
- subscription amount is calculated as:

```text
lesson_price × lessons_held × (1 - total_discount_pct / 100)
```

## Smart Journal Import

Only administrators can import journals, review import history, or confirm
teacher compensation. The workflow is available in Attendance → Import journal.

### 1. Excel journals

Select the teacher and reporting month, choose an `.xlsx` workbook, and open the
preview. The workbook may contain multiple worksheets and both Latvian group
(`Grupa`) and individual (`Vārds:`) blocks. The parser reads original lesson
columns and quarter-hour values, including repeated dates. Empty attendance cells
under valid dates count as zero. Named students remain visible even with zero
hours. Excel formulas and macros are never executed. Review any missing dates,
invalid values or unexpected content before proceeding.

### 2. Paper journals and AI recognition

Select the photo source, teacher and reporting period. Upload clear, complete
JPEG or PNG pages in order (up to 10 pages per recognition session). Compare the
transcription to each visible page, correct names, dates, cells and structure,
and save corrections before marking pages reviewed. Retry an affected page or
explicitly exclude unreadable/duplicate material with a reason. Resolve potential
overlap warnings before continuing. Recognition is a draft transcription and
requires human review.

### 3. Configure OpenAI recognition


Excel journal imports work without AI configuration. To enable JPEG/PNG photo
recognition for administrators, supply these server environment variables (for
Compose, use the existing private `.env` file):

- `JOURNAL_AI_ENABLED=true`
- `JOURNAL_AI_MODEL=gpt-5.4-mini` (optional configurable model that supports
  OpenAI Responses image input and structured text output)
- `OPENAI_API_KEY` (the private OpenAI project key)

Restart the application after configuring the environment. The photo source
appears in Attendance → Import journal. The key stays on the server. Keep it
out of version control, client configuration and logs.

Recognition sends only the selected journal page image and transcription
instructions to the OpenAI Responses API. Images are validated and re-encoded
to remove metadata. Requests use `store: false`, no tools, and strict structured
output. School administrators should use the feature in accordance with their
external data-processing and retention arrangements, especially for student
information. OpenAI's [API data controls](https://developers.openai.com/api/docs/guides/your-data)
describe separate provider retention, including default abuse monitoring.

Original photos remain in the open browser review. The server retains only
structured temporary recognition state for two hours (and discards it on
cancellation/restart). Prepared and applied import plans retain reviewed
normalized data, photo fingerprints, exclusions, corrections and AI usage
metadata with the existing JournalImport records. No original photo bytes are
persisted in those records.

An explicit recognition action makes one request per page. Retries affect
only the selected page, and editing, matching, reviewing billing and applying
an already prepared plan make no additional AI requests. Usage is shown in the
review and retained as aggregate audit metadata. Automated tests use mock
providers and synthetic data.

### 4. Match students and courses

Check the suggested identities and course for every block. The matching engine
uses the selected teacher's courses and valid active enrollments, with name
suggestions and manual student/course selection. Similar names can be ambiguous.
Resolve missing or inactive associations in the existing management screens, or
exclude the affected source rows with a reason. The import does not automatically
create students, courses or enrollments. Subject names on worksheets are not
used to guess course identity.

### 5. Review and confirm attendance

The final review lists each included student/course pair, its existing monthly
quantity, the hours read from the journal, the proposed billable quantity and
invoice changes. Explicitly confirm that the journal represents the complete
monthly quantity for each included pair. Confirm zero quantities, overlapping
lesson evidence and subscription billable quantities when applicable. A
subscription quantity is entered separately from the actual recorded hours.
Refresh the review after changes, then confirm Apply import. The server
revalidates matches, attendance and invoice state and applies the changes in one
transaction. A stale review must be refreshed before applying.

### 6. Monthly attendance replacement

A confirmed import replaces the monthly quantities of its explicitly included
student/course pairs and rebuilds affected draft invoices. Attendance for pairs
outside the confirmed review is retained, including pairs excluded for a reason.
Issued, paid or canceled invoices and invoices with linked payments protect
existing records. Resolve the protection through the existing billing workflow
where appropriate, or explicitly exclude the affected pair. The import never
creates a payment. A failed transaction leaves the previous records intact.

### 7. Teacher hours

Finance → Teacher Hours reads successfully applied journal evidence. A group
lesson contributes the maximum recorded attendance among its listed students in
that original lesson column. An individual lesson contributes its recorded
hours. One listed student is individual, while a group stays group when only
one student attends a lesson. Hours are measured in quarter-hour increments.
Teacher hours are calculated from journal lessons independently of subscription
billable quantities. A missing journal, invalid lesson or ambiguous exclusion
requires review before confirmation.

### 8. Monthly teacher compensation

Open Finance → Teacher Hours, select month and teacher, review the source
journals, course totals and lesson evidence, and resolve exclusions/overlaps.
The current rate defaults to EUR 12.50/hour and can be edited in the teacher's
detail. Confirm the monthly calculation to retain the selected source IDs,
hours, rate and amount. Reopen explicitly to make a revised calculation; the
original confirmed rate is selected by default. Confirmation records calculated
compensation only; teacher payments and payroll taxes are outside this feature.

### 9. Duplicate and corrected journals

An identical confirmed outcome is replay-safe. A corrected journal goes through
the entire matching and final confirmation workflow, with prior mappings and
current quantities reviewed where applicable. A different file covering the same
month can legitimately replace included monthly quantities. Teacher Hours requires
explicit source selection when several suitable imports exist. Identical source
fingerprints cannot be combined, and potentially overlapping lessons must be
resolved with acknowledgement or reasoned exclusion. Newly applied sources flag
an already confirmed teacher month for review while preserving its confirmed
amount. Review and reopen the month if the correction affects compensation.

### 10. Import history

Open Attendance → Import History. The screen defaults to applied imports in the
selected reporting month. Filters include period (or all periods), teacher,
source type and status. Prepared entries are saved final reviews awaiting
application. Uploads or recognition attempts that never reached a ready final
review may have no history record. Open a row to inspect the saved normalized
blocks, recorded matches, exclusions, warnings, before/after attendance and draft
invoice results, provisional teacher hours and available photo recognition usage.
The confirmed teacher-hours badge identifies the exact selected import source.
History is read-only and contains saved historical snapshots; corrections follow
the ordinary import workflow.

### Limitations and retention

- Original workbook and photo bytes are not retained in the import database.
  History shows normalized evidence and saved review data. Old records lacking
  specific information display unavailable fields. Earlier recognition attempts
  may be absent from history.
- Photo review sessions are temporary (two hours) and are discarded on
  cancellation or application restart. An expired session must be restarted and
  the photos selected again; an already prepared durable import remains
  independently applicable through its existing confirmation flow. Save
  corrections and review promptly. Input sizes and processing limits apply.
- The current implementation does not guarantee handwriting recognition
  accuracy. Administrators must compare the transcription to the source before
  applying financially significant changes. AI history and compensation use
  saved records and never trigger new recognition requests.
- A confirmed teacher month uses only selected applied journal evidence; manual
  attendance changes and journals with incomplete evidence require administrator
  review. The calculation does not infer a subject or invent missing durations.
- Keep the private OpenAI key server-side. Do not copy it into client/Vite
  environment variables or commit it. Provider-side data retention depends on
  the school's OpenAI data controls and arrangements.

### Deployment checks

Use the normal release procedure: verify the current backup and restore plan, run
backend and frontend tests and build, configure the optional AI environment on the
server, and deploy the binary and frontend assets together. On startup, confirm
the existing additive schema migration and pre-migration backup succeed, then
log in as an administrator and verify Attendance, Import History, Teacher Hours
and billing on an authorized test period. A disabled or missing AI key must not
prevent Excel imports. Confirm the administrator-only access restrictions before
using real journals.
