# MyAcademy Portal — progress and remaining work

**Snapshot · 26 December 2026**  
**Scope** · Academy management, FR-01 through FR-24, and related security requirements.  
**Reference** · [FYP report v1.6](MyAcademy_Portal_FYP_Report_v1.6.pdf), printed pages 46–48 and 51.

The admin dashboard, account management and recovery workflows are ready for a local demonstration. Teachers can manage a mixed-class batch, mark attendance, record full and partial payments with permission and share materials. Students can view their own attendance and fee summaries and download class notes.

**Recommended next milestone** — complete security and deployment checks. RAG, textbooks, question bank and paper generation are a separate workstream excluded from this assessment.

## How the academy works

- Each student belongs to one teacher and retains an individual class from 6 to 12. A batch can contain several classes. No timetable or subject-based attendance groups are planned.
- Teacher subject selections limit new material uploads. An empty selection allows all subjects.
- The admin manages accounts, assignments, guardian consent and fee permissions. The portal issues monthly fees automatically. Admins and authorized teachers can record and reverse payments.
- Deactivation keeps history and ends access. Deactivating a teacher with active students requires a replacement. Moving the batch preserves registration numbers and historical attendance and payments.

## Requirement tracker

**All 24 academy requirements have their core workflows implemented.** Each requirement counts once regardless of its development effort.

**Implemented** means the core workflow is present in the code. **Partial** identifies a specific gap. **Pending** means the required workflow is missing. These labels describe functional coverage, not release approval.

### Accounts and dashboards

| FYP | Status | Working today | Remaining work |
| --- | --- | --- | --- |
| FR-01 | Implemented | Separate login panels for active admins, teachers and students. Students use their registration number. | Retest all roles on the deployment domain. |
| FR-02 | Implemented | Role and ownership checks cover academy records. Student note lists and downloads require the assigned active teacher and matching class. | Retest after changes to student assignments. |
| FR-03 | Implemented | Admin creates, edits, deactivates, reactivates and reassigns teacher and student accounts. | Keep historical records intact during future changes. |
| FR-04 | Implemented | Admins change passwords in Account Settings. Teachers use the sidebar and students use the dashboard header to verify their current password and choose a new one. Temporary passwords require replacement before dashboard access. | Verify the dialogs on mobile. |
| FR-05 | Implemented | Resend email recovery for all roles. Single-use links expire after 30 minutes. A new link replaces the previous one. | Verify production sender and delivery to separate mailboxes. |
| FR-06 | Implemented | Teachers and students can request admin help. Admin can review, reject or resolve a request and see its history. | Verify identity before each manual reset. |
| FR-07 | Implemented | Admin generates ten one-use backup codes. Recovery verifies a code first, then asks for a new password and confirmation. | Store unused codes privately. Regeneration replaces the previous set. |
| FR-08 | Implemented | Classes 6–12, email fields, batch-based registration numbers, teacher subjects and one assigned teacher per student. | Check older student profiles for missing recovery email addresses. |
| FR-09 | Implemented | Guardian name, WhatsApp number and revocable consent are stored separately from the student phone. | Confirm consent with the guardian before enabling alerts. |
| FR-10 | Implemented | All roles have dashboards. Admin sees active students, active teachers, inactive accounts and pending requests, with search and status filters. | Verify updated layouts on mobile before release. |

**Recovery details.** The resend cooldown is one minute. After a successful reset, the waiting tab checks completion and returns to login. An admin-issued temporary password expires after 24 hours. Admins can optionally email it to a student's saved address or use private handoff. Provider acceptance does not guarantee inbox delivery.

### Attendance and guardian messaging

| FYP | Status | Working today | Remaining work |
| --- | --- | --- | --- |
| FR-11 | Implemented | New rows start as Not marked. Only changed marks are saved. Mark remaining present preserves existing marks. | Check the partial register on mobile. |
| FR-12 | Implemented | One record per student and date. Corrections store the old and new status, actor and time. | Retain this behavior when adding unmarked rows. |
| FR-13 | Implemented | Confirmed day deletion removes attendance, corrections and linked message attempts together. The summary keeps actor, date and count. | Deletion cannot recall sent messages. |
| FR-14 | Implemented | History and trends use Present ÷ (Present + Absent) × 100. Leave is separate. | Preserve empty and leave-only period handling. |
| FR-15 | Implemented | Monthly overview filters the active batch by class. Individual statistics retain their period filters. | Retest with a mixed-class demo batch. |
| FR-16 | Implemented | Send WhatsApp messages defaults to Yes for new absences. No saves without sending and allows manual selection later. The server checks the roster, absence and guardian consent again. | Verify a controlled send with an approved test contact. |
| FR-17 | Implemented | Each attempt shows queued, sent, delivered, failed or unknown. Late receipts can update previous attempts. | Verify live receipts after reconnect. |
| FR-18 | Implemented | A stored attempt blocks duplicate sends. Only failed or unknown attempts can be retried with confirmation. Sent and delivered messages cannot be resent. | Previous automatic alerts had no history. Check WhatsApp before messaging about older dates. |

### Fees and study materials

| FYP | Status | Working today | Remaining work |
| --- | --- | --- | --- |
| FR-19 | Implemented | Recurring monthly fees from enrollment, previous dues and dated collections allocated oldest first. | Reconcile any undated historical amounts before posting them. |
| FR-20 | Implemented | Integer paisa balances, four payment states and overdue checks by Pakistan date. Invalid or excess payments are rejected. | Fees are due at month end in Pakistan. |
| FR-21 | Implemented | A reasoned reversal references the original payment and restores the balance. A unique index prevents double reversal. | Verify indexes during deployment. |
| FR-22 | Implemented | Students see their own balances, payments and reversals. Private reasons and staff identities are excluded. | Repeat the walkthrough on mobile. |
| FR-23 | Implemented | Teachers upload PDF notes to active roster classes within their subject permissions. Only the uploader can archive, restore or delete a file. | Verify live storage delivery after restore. |
| FR-24 | Implemented | Students see unarchived notes from their assigned active teacher for their class. Downloads use the same checks. | Previously issued download links can remain valid for up to one minute. |

**Other completed work.** The portal has a public homepage, responsive role-based navigation, admin profile editing and picture upload, and a private teacher notebook with search, date filters, pinning and editing. The notebook is separate from student study materials and the question bank.

## Security, audit and deployment

| Area | Current behavior | Remaining work |
| --- | --- | --- |
| Sessions · SEC-01–03 | Two-hour renewable HttpOnly cookies capped at 12 hours, Secure and __Host- prefixed in production. Writes require a signed CSRF token and a custom header. Production requires a trusted Origin. Logout revokes the session and its refreshes. | Verify cross-tab behavior, password changes and sign-out in deployed browsers. |
| Login limits · SEC-04 | MongoDB stores a 15-minute lock from the fifth failure in a rolling 15-minute window. Tests verify expiry boundaries and persistence in a new process. Backup-code limits remain separate. | Verify indexes and trusted proxy configuration on deployment. |
| Uploads · SEC-05 | Upload validation, size checks and signed material downloads exist. | New notes require a parsed PDF up to 20 MiB. Verify provider delivery and legacy file migration. |
| Activity log · SEC-08 | Admin-only search, category, UTC date and pagination. Captures account changes, recovery actions, attendance corrections and deletions, charges, payments and reversals. | Paper approval belongs to the separate paper module. No historical backfill. |
| Recovery · SEC-09 | Reset tokens and backup codes are hashed. Regular recovery uses a generic response. The demo uses the same generic response. | Verify the production sender, HTTPS links and mailbox delivery. |

The local demo accepts both loopback hostnames. A previous origin mismatch returned HTTP 403 for JavaScript, fonts and CSS on localhost. The login page now has a startup fallback. Sessions require cookies. Local storage carries a non-secret signal for cross-tab updates.

## Next work in suggested order

1. [x] **Finish account access.** Teachers and students can change their own password. A student cannot list or download another teacher's material even when both teach the same class. Archived files are hidden.
2. [x] **Finish attendance.** An untouched row stays unmarked. Class statistics exclude other classes in the same batch. Corrections and day deletion retain the required history.
3. [x] **Finish guardian messages.** Teachers choose recipients, review delivery status and deliberately resend. Revoked consent prevents sending. Day deletion removes linked message history.
4. [x] **Build the fee ledger.** Tested a charge, partial payment, settlement, overpayment rejection, overdue balance and reversal. No historic receipts were fabricated or migrated.
5. [ ] **Complete release checks.** Run `npm run check:deployment --prefix server` in the target environment. Verify HTTPS and production email delivery, test backup restoration, then walk through each role on desktop and mobile, including multi-tab sign-in and logout.

## Run and verify

From the repository root, run `npm run dev:reset` to build and start the existing local demo. Use [localhost login](http://localhost:5187/login) or [127.0.0.1 login](http://127.0.0.1:5187/login). Use one hostname consistently because the browser stores each origin's session separately.

| Environment | Data and startup |
| --- | --- |
| Reset demo, port 5187 | Uses the dedicated `myacademy_reset_demo` database. The original demo included one admin, one teacher and three students sharing a test inbox. Starting the demo does not reseed it. |
| Normal development, port 5173 | `npm run dev` starts Vite and the API on port 5000. The API uses the database selected by the configured connection string. Demo accounts may be absent. |

MongoDB Atlas or a replica set is required for transaction-backed writes. Keep all connection strings, API keys, passwords and recovery codes out of this document.

| Check | Latest recorded result |
| --- | --- |
| `npm test` | 129 of 129 automated tests passed. Includes 56 protected routes, lockout persistence, permission changes and a synthetic restore rehearsal. |
| Deployment configuration | Local development settings lack production NODE_ENV, CLIENT_URL, EMAIL_FROM and explicit CORS_ORIGINS. Offline validation passed with example overrides. Live settings are unverified. |
| Demo restart on 26 December 2026 | After restarting on port 5187, the API reported healthy and `/admin/fees` returned HTTP 200. The user confirmed the demo was working. |
| `npm run lint` and `npm run build` | Passed. |
| Earlier fee browser check | Disposable accounts showed a PKR 5,000 charge, PKR 3,000 installment and PKR 2,000 remaining across all three roles. |
| Demo browser checks | Login form rendered in Chrome. Both origins returned HTTP 200 for the stylesheet, script, font and health endpoint. Blocked-storage rendering also passed in a separate fixture. |

These checks do not establish live email or WhatsApp delivery, production readiness or complete coverage of every role on every device.

## Supporting documentation

- [Security hardening report and release checks](SECURITY_REPORT.md)
- [API route inventory](SECURITY_AUDIT.md)

- [Fee ledger and historical records](docs/FEE-LEDGER.md)

- [Admin accounts, permissions and audit history](docs/ADMIN-ACCOUNTS.md)
- [Email recovery, backup codes and temporary passwords](docs/EMAIL-RECOVERY.md)
- [Batch registration numbering](docs/REGISTRATION-NUMBERING.md)
- [Session and WhatsApp verification](docs/SESSION-AND-WHATSAPP-VERIFICATION.md)
- [Portal feature verification](docs/PORTAL-FEATURES-VERIFICATION.md)
- [Public launch checklist](docs/PUBLIC-LAUNCH.md)
