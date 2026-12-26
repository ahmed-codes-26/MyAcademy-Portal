# MyAcademy security review

Scope covers the finished academy modules in the working tree. References are FYP v1.6 printed pages 48, 50 and 51 and the supplied hardening brief. No AI routes or live services were assessed.

## Findings before hardening

| Priority | Source | Control to implement |
|---|---|---|
| Critical | server/package-lock.json, client/package-lock.json | Update MongoDB dependencies and frontend tooling, verify with npm audit and regression tests. |
| High | server/routes/notes.js | Restrict teacher reads to uploadedBy and deny admins. Keep assigned teacher, class and archive checks for students. |
| High | server/routes/teacher.js, server/services/fees.js | Require the current fee permission for reads and hide dashboard totals without it. |
| High | server/middleware/session.js, server/utils/tokens.js | Retain HttpOnly cookies and CORS. Add signed CSRF tokens and bounded idle and absolute expiry to seven-day rolling sessions. |
| High | server/middleware/uploads.js | SEC-05 requires genuine PDFs. Replace 10 MB multi-format note uploads with parsed PDFs up to 20 MB. Profile images remain a separate feature. |
| High | server/models and server/middleware/validation.js | Raise the six-character minimum to eight and exclude password fields from default queries. |
| Medium | server/app.js, server/routes/teacher.js | Centralize access policy, restrict extra query/body keys and frame embedding. |
| Medium | server/services/fees.js | Require a unique request ID for standalone payments as well as split collections. |
| Operational | Hosting and storage | Verify production TLS, proxy, sender, restricted database access and REL-05 restore. |

Existing controls include a fresh database account lookup, forced temporary password replacement before sign-in, revocation, persistent lockout, transactional payments and corrections, unique reversal index, password reset hashes, role checks and private storage grants.

## Route inventory and target policy

All paths are relative to /api. A, T and S mean admin, teacher and student. Own means the session account or its private records. Academy, requests and audit are admin-wide. Roster means the assigned teacher and their records. Consent also requires an eligible absence and guardian consent for delivery. Ledger means academy-wide for admins and own roster with fee permission for teachers. Materials means uploader or matching active teacher and class for students. Upload means own class and permitted subject. Public recovery routes validate the indicated credential or receipt. GET /admin/profile returns only the caller's profile for legacy clients. GET /auth/csrf is new.

The table describes intended validation, not a claim of exhaustive test coverage. All named path parameters require ObjectIds. A dash means no query fields. Body schemas are supplemented by service-specific checks.

| Method | Route | Roles | Scope | Query | Body validation |
|---|---|---|---|---|---|
| GET | `/health` | public | health | — | Empty |
| POST | `/auth/login` | public | credentials | — | Field rules |
| POST | `/auth/forgot-password` | public | assistance | — | Field rules |
| POST | `/auth/request-reset` | public | email | — | Field rules |
| GET | `/auth/reset-status` | public | receipt | role,requestId | Empty |
| POST | `/auth/reset-password` | public | reset | — | Field rules |
| POST | `/auth/verify-backup-code` | public | code | — | Field rules |
| POST | `/auth/reset-with-code` | public | ticket | — | Field rules |
| GET | `/auth/csrf` | public | browser | — | Empty |
| GET | `/auth/backup-codes` | A | own | — | Empty |
| POST | `/auth/backup-codes` | A | own | — | Field rules |
| POST | `/auth/logout` | ATS | own | — | Empty |
| POST | `/auth/refresh` | ATS | own | — | Empty |
| PUT | `/auth/change-password` | TS | own | — | Field rules |
| GET | `/admin/profile` | ATS | own | — | Empty |
| PUT | `/admin/profile` | A | own | — | Field rules |
| POST | `/admin/profile/picture` | A | picture | — | Multipart |
| GET | `/admin/activity` | A | audit | category,q,day,page | Empty |
| GET | `/admin/password-requests` | A | requests | page | Empty |
| PUT | `/admin/password-requests/:id/resolve` | A | requests | — | Field rules |
| PUT | `/admin/password-requests/:id/reject` | A | requests | — | Empty |
| DELETE | `/admin/password-requests/:id` | A | requests | — | Empty |
| GET | `/students` | A | academy | page | Empty |
| POST | `/students` | A | academy | — | Field rules |
| PUT | `/students/:id` | A | academy | — | Field rules |
| DELETE | `/students/:id` | A | academy | — | Empty |
| PATCH | `/students/:id/status` | A | academy | — | Field rules |
| GET | `/teachers` | A | academy | page | Empty |
| POST | `/teachers` | A | academy | — | Field rules |
| PUT | `/teachers/:id` | A | academy | — | Field rules |
| DELETE | `/teachers/:id` | A | academy | — | Empty |
| PATCH | `/teachers/:id/status` | A | academy | — | Field rules |
| GET | `/student/dashboard` | S | own | viewMode,month,year | Empty |
| GET | `/me/fees` | S | own | — | Empty |
| GET | `/teacher/dashboard` | T | roster | — | Empty |
| GET | `/teacher/attendance` | T | roster | date | Empty |
| POST | `/teacher/attendance` | T | roster | — | Field rules |
| DELETE | `/teacher/attendance` | T | roster | date | Empty |
| GET | `/teacher/attendance-dates` | T | roster | — | Empty |
| GET | `/teacher/attendance/alerts` | T | consent | date | Empty |
| POST | `/teacher/attendance/alerts` | T | consent | — | Field rules |
| GET | `/teacher/stats/students` | T | roster | page | Empty |
| GET | `/teacher/stats/overview` | T | roster | studentId,month,year | Empty |
| GET | `/teacher/stats/class` | T | roster | month,year,studentClass | Empty |
| POST | `/teacher/whatsapp/status` | T | own | — | Empty |
| POST | `/teacher/whatsapp/connect` | T | own | — | Empty |
| POST | `/teacher/whatsapp/disconnect` | T | own | — | Empty |
| GET | `/teacher/fee` | T | ledger | month,year,page | Empty |
| POST | `/teacher/fee/pay` | T | ledger | — | Field rules |
| GET | `/fees` | AT | ledger | month,year,page | Empty |
| POST | `/fees/generate` | AT | ledger | — | Field rules |
| POST | `/fees/charges` | AT | ledger | — | Field rules |
| POST | `/fees/payments` | AT | ledger | — | Field rules |
| POST | `/fees/:chargeId/payments` | AT | ledger | — | Field rules |
| POST | `/fees/:chargeId/reversals` | AT | ledger | — | Field rules |
| GET | `/notes` | TS | materials | includeArchived,page | Empty |
| GET | `/notes/:id/download` | TS | materials | — | Empty |
| GET | `/notes/classes` | T | roster | — | Empty |
| POST | `/notes` | T | upload | — | Multipart |
| PATCH | `/notes/:id/archive` | T | own | — | Field rules |
| DELETE | `/notes/:id` | T | own | — | Empty |
| GET | `/test-notes` | T | own | q,date,page | Empty |
| POST | `/test-notes` | T | own | — | Field rules |
| PUT | `/test-notes/:id` | T | own | — | Field rules |
| DELETE | `/test-notes/:id` | T | own | — | Empty |
