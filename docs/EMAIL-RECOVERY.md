# Email recovery

## Local demo

Run `npm run dev:reset` from the repository root. It builds the client and serves the portal and API together at [the demo login](http://127.0.0.1:5187/login). Restart this command after source changes. Regular `npm run dev` uses the normal database and a different origin.

Demo recovery shows the same confirmation for known and unknown IDs. The demo connects to the cluster in server/.env with the database name overridden to `myacademy_reset_demo`. It uses the Resend test sender. Open the email on the same machine. Keep the demo running while testing. Never share a reset link.

The five accounts are already seeded. Only for a new empty demo database on a test cluster, run `node server/scripts/reset-demo.js --seed YOUR_RESEND_ACCOUNT_EMAIL`. This requires MongoDB transactions. It refuses to overwrite accounts.

1. Choose Admin or Teacher and use the shared email address. For Student use DEMO-01, DEMO-02 or DEMO-03.
2. Select Forgot Password and request a link. Each account starts with a random password. The first reset sets a known password.
3. Check the role or registration number in the email subject. Open the link, enter the password twice and sign in on the same role tab.
4. A link expires after 30 minutes. A new request after the one-minute cooldown replaces the earlier link. Reopen the email if you refresh the password form because the browser clears the link fragment after loading it.
5. After a successful reset the matching resend tab returns to sign-in when it becomes visible or within a few seconds while open. The tab checks completion with the server using its request ID, even when the email opens in another browser. Other requests and unsuccessful attempts leave it open. Only an opaque request ID is shared between tabs.
6. Teachers and students can still request help from the admin. Use Add/Edit Student to maintain a recovery address. Older records without one use the admin fallback.

## Configuration and testing

Keep RESEND_API_KEY only in server/.env or the server secret store. For production configure CLIENT_URL as the portal's HTTPS origin and EMAIL_FROM as a verified Resend sender. Disable link tracking for recovery emails. The demo overrides both values locally. Give real users separate verified mailboxes before deployment.

Both the local demo and regular API respond before delivery. A 202 response does not confirm delivery. Check the provider dashboard if no message arrives. Requests are processed in memory and need to be repeated if the server stops during dispatch.

Run `npm run build` then `npm test` for the full suite. Recovery integration tests use disposable MongoDB and mocked email. They cover role separation, duplicate redemption, expiry, failed delivery, address changes, previous-session invalidation and sign-in with the new password.


## Admin backup codes

1. Sign in as admin, open Account Settings and select Generate backup codes. Confirm the current password. Generating a new set replaces every older code immediately.
2. Save the ten codes privately before closing the list. Download creates a plain-text file. Print only on a trusted printer. The portal retains hashes and shows the remaining count after the list closes.
3. When email is unavailable, choose Admin → Forgot Password → Use a backup code. Enter only one unused code and select Verify code. Enter and confirm a different password within 10 minutes. No email is needed. Verifying another code replaces the pending verification.
4. A successful reset consumes that code, invalidates outstanding email links and old sessions, and returns you to sign-in. Other unused codes remain available. Five failed code attempts from the same IP in 15 minutes trigger a temporary limit. Admin password attempts retain their own account limit. If the list is lost, use email recovery to regain access and generate a replacement set.

## Admin-assisted recovery for students and teachers

1. From the correct login tab, open Forgot Password and choose Ask the admin. Use the student registration number or the teacher email. Do not put a password in the message. Repeated submissions update the same pending request.
2. In the admin dashboard, open Password Requests and select Refresh. Independently verify the person against academy records before acting. Reject a request you cannot verify. Older unlinked requests require resubmission.
3. Choose Set temporary password, confirm verification, enter the temporary password twice and select Set and resolve. For students with a saved address, review the displayed recipient. Set and email password sends the temporary password through Resend after the transaction commits. Uncheck the option if the student cannot access the mailbox. For private handoff, share it directly with the verified person. History shows the email status without the password. Accepted means the provider accepted the message. If unconfirmed, the temporary password is still active and must be shared privately. Resolution and the password update use a single MongoDB transaction, which requires a replica set or a transaction-capable cluster.
4. The user has 24 hours to sign in with the temporary password. The portal prompts for a different new password and confirmation. Only a successful change opens the dashboard. If the user leaves the page before saving, sign in again with the temporary password. After expiry, use email recovery or request a new temporary password.
5. Account edits that replace an existing teacher or student password also require a change at next sign-in. Passwords used when first creating accounts follow the existing registration workflow.
