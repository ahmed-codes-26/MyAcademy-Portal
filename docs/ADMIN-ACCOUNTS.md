# Admin account management

For a new empty installation, supply MONGODB_URI, NODE_ENV, FIRST_ADMIN_NAME, FIRST_ADMIN_EMAIL and FIRST_ADMIN_PASSWORD through the local process environment. Run `node server/scripts/first-admin.js` once and remove the three FIRST_ADMIN variables afterward. This script uses transactions, records creation and refuses existing admins. Keep the password out of command history. Demo seeding is separate.

## Students and teachers

Use the status filter in User Management to find active or inactive accounts. The person icon next to Edit opens a confirmation dialog. Older clients calling the delete endpoint also deactivate the account. Deactivation preserves the account and linked records, invalidates existing sign-ins and pending email links, and removes the student from active rosters. Reactivation requires a fresh login. Accounts without an explicit status are active.

Before deactivating a teacher with active students, choose another active teacher to take over the batch. The portal transfers active assignments and deactivates the teacher in one MongoDB transaction. Registration numbers and previous attendance and payment records keep their original values. Reactivation does not undo reassignment. Inactive students need an active assigned teacher to be reactivated. Edit the assignment first if necessary.

## Batch and permissions

Each student has one teacher and a class from 6 to 12. The teacher can have a mixed-class batch. All subjects is the default, represented by an empty subject list. Select individual subjects in Edit Teacher to limit new study material uploads. Existing materials remain unchanged. Subjects do not split attendance or fees.

Fee access is off by default, including for existing teachers without an explicit grant. Select Allow this teacher to view fees and record payments to enable it. The API checks the current permission on each request. Reload an open teacher page after permission changes to refresh the controls.

## Guardian messages

Add the guardian name and WhatsApp number separately from the student's phone. Only enable messages with consent. Uncheck to revoke. Changing the contact in the form clears the checkbox. Existing students without recorded consent receive no alerts. Send WhatsApp messages defaults to Yes on the attendance page. Saving queues newly marked absences with guardian consent, including on a selected past date. The server processes these messages after the save and shows progress below the register. Choosing No skips automatic messages. To send skipped alerts later, select eligible students under Guardian messages and confirm Send selected. Keep the page open during manual sends. Sent and delivered messages have no Resend action. A disconnected attempt is marked failed. Connect WhatsApp and use Resend to try again. If the status is unknown, check the chat first. The portal stores message attempts without phone numbers or message text. Resetting a day removes the linked history and cannot recall sent messages. Older automatic sends have no history in the portal.

## Activity log

Open Activity log at the top of the admin dashboard. Search by actor, account name, roll number, changed field or action. The date filter uses the UTC time of the event. To find a correction for a particular attendance date, type YYYY-MM-DD in the search field. Search YYYY-MM for a billing period.

History starts when this version is deployed. It includes account administration, completed password changes, recovery decisions, backup code generation, attendance corrections, day deletions and payment submissions. Initial attendance and repeated payment submissions do not create entries. Deleting a day removes individual corrections for that teacher and date. Account edits record field names without their values.

Use MongoDB Atlas or a replica set. Audited changes and their history entries commit in one transaction. A standalone MongoDB instance cannot run these writes. The tests start a disposable single-node replica set.

Logout revokes the current session, including its refreshed tokens. Other devices stay signed in. If the server cannot be reached, the portal warns the user that the session may still be active. Retry sign-out when connected.

## Verification

Run npm run build, npm run lint and npm test from the repository root. The automated tests use disposable databases and a mock WhatsApp sender. For a manual handover test on the demo, create a second teacher with a distinct email before deactivating the first teacher.
