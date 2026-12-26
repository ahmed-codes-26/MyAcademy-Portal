# MyAcademy security hardening report

## Release decision

Local implementation and disposable test evidence only. Production release checks remain open. See [route inventory and initial findings](SECURITY_AUDIT.md) and [project status](PROJECT-STATUS.md). Scope covers completed academic features. No AI or paper-generation endpoints were added.

## Controls reviewed and changed

- **Access** — A central allowlist covers 65 method and path combinations. The 56 protected entries require a session and a permitted role. Other routes return 404. Existing handlers still check ownership and changed assignments. Teachers see their own materials and need the current canRecordFees grant for fee reads, writes and dashboard totals. The legacy GET /admin/profile endpoint returns only the caller’s profile for each role.
- **Sessions** — Retained signed cookies with database-backed revocation and credential checks. New login creates a new session ID. Each renewal lasts at most two hours and ends no later than 12 hours after login. The browser renews on activity. Production requires secure host-only cookies and an allowed Origin for writes. The signed csrf-csrf double-submit token is bound to the current session cookie. Anonymous login and recovery writes also require it. Existing sessions must sign in again.
- **Credentials** — Default queries exclude password hashes. Passwords use bcrypt cost 12 with an eight-character minimum for new passwords and a 72-byte maximum. Unknown and locked accounts perform password-comparison work and return the same message as incorrect credentials. A lock still returns HTTP 429 and retry information. The demo now gives generic email recovery responses. Temporary-password holders receive no session until replacement. The existing hashed, single-use reset links and backup codes remain in place. See [first-admin setup](docs/ADMIN-ACCOUNTS.md).
- **Validation and data integrity** — Reject unknown query fields, invalid IDs and unexpected nested attendance and payment fields. Strict schema queries and boundary sanitization preserve server-generated database operators. Account edits cannot post payments. Standalone and split payments require a request ID. Existing transactions, unique payment reversal indexes and duplicate-message controls were retained. Billing catch-up runs through account changes and scheduled processing. Read requests no longer generate charges or persist delivery-state changes. WhatsApp status uses POST because it can initialize a connection.
- **Lists** — Student, teacher, password request, material, fee roster and teacher student-selection queries use pages of at most 100. The client follows pages to retain search and roster behavior. Notebook and activity history have separate bounds. Complete attendance registers, dashboard histories and aggregate reports can still grow with the academy. Load-test those before large deployments.
- **Files** — FYP v1.6 FR-23 and SEC-05 supersede the older multi-format note uploader. New notes require a PDF signature, parseable document and at least one page within 20 MiB. Profile pictures retain a separate 5 MiB image policy. Storage keys are server-generated. New download grants last one minute. Legacy public identifiers are refused until migrated. Existing private files were preserved. Parsing does not establish that a file is malware-free. Provider response headers remain unverified.
- **Deployment** — Added frame denial, restricted referrer handling, stricter production configuration checks, TLS for production MongoDB connections and updated dependency lockfiles. The MongoDB changes include Mongoose 9 and updated test tooling. Use Node 24 as tested. The production server and offline checker share required-setting checks. The local configuration is intentionally left in development mode.
- **Verification approach** — Kept the existing Node test runner, real local HTTP requests and disposable MongoDB replica sets. Provider calls are mocked. The route matrix is generated from the policy and supplemented by separate ownership and permission scenarios. This does not prove all possible application behavior.

## Local verification

The final npm test run reported

```text
ℹ tests 129
ℹ suites 0
ℹ pass 129
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 48386.3626
```

Both npm run lint and npm run build exited successfully. Each final npm audit command for client and server returned `found 0 vulnerabilities`. The suite includes a separate-process lockout check, concurrent payments, role denials, CSRF binding, upload policy, one-time first-admin setup and an isolated restore rehearsal.

A targeted check of 28 local Git commits for environment files, private-key markers, connection strings with credentials and selected secret assignments found no matches in the scanned paths. The browser build contained no source maps or matches for the checked server-secret markers. These checks do not establish that every credential has remained private.

## Release work still open

1. **Hosting and identity — NOT TESTED live.** Deploy frontend and API together, preferably on one origin. Configure NODE_ENV=production, CLIENT_URL, CORS_ORIGINS, EMAIL_FROM and provider credentials in the host secret store. Run npm run check:deployment --prefix server there. The local check flagged those first four settings. Trust only the actual proxy network or verified hop count. Verify HTTPS, forwarded client addresses and rate limits on staging.
2. **Atlas and media — NOT TESTED live.** Use a dedicated least-privilege database user, TLS and restricted network access. Verify the target before running npm run db:indexes --prefix server. Check private storage migration, signed URL expiry, attachment filenames, Content-Type and nosniff on provider responses. Check multi-instance rate limiting because IP and general user counters are process-local.
3. **REL-05 — NOT CONFIGURED or tested with live providers.** Enable daily Atlas snapshots and independent daily backups of private Cloudinary assets and metadata. Restrict backup access and alert on missed runs. Restore a matching pair to an isolated cluster and private storage environment with outbound messaging and billing disabled. Confirm attendance ownership, the fee balance and reversal history, PDF contents, private grants and unique indexes. Record restore time and results. The local BSON rehearsal used synthetic records and a fixture PDF only. It does not verify provider backups.
4. **Credentials.** No specific exposed production key was confirmed. Replace any shared, demo or previously disclosed database credentials, JWT or session secret, Resend key and Cloudinary secret before rollout. JWT secret rotation signs everyone out. Preserve the WhatsApp encryption key separately and plan re-encryption or relinking before rotating it to avoid losing access to stored sessions.
5. **Browser and delivery — NOT TESTED live.** Walk through all three roles on desktop and mobile, with multi-tab login, renewal, password changes, logout, blocked cookies, restricted fee screens and file uploads. Verify reset mail with separate test inboxes and WhatsApp with a consenting test recipient. No live sends, hosting changes or production database writes were performed.
