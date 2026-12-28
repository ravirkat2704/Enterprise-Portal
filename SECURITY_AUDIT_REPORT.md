# Enterprise Portal Security and Production Readiness Audit

**Audit date:** 2026-12-26  
**Scope:** `frontend/`, `backend/`, root scripts, configuration, manifests, lockfiles, documentation, and tracked data files in this repository.

## A. Executive Summary

- **Project:** Enterprise Project workforce and organization portal.
- **Architecture:** React 19 + Vite frontend; Express 5 + TypeScript backend; MongoDB/Mongoose; cookie sessions and Socket.IO; optional Redis and S3.
- **Tracked repository inventory:** 145 files, including 113 frontend/backend source files. Cross-cutting searches and configuration review covered the tracked tree; high-risk paths received focused source review. This report does not claim a manual line-by-line review of every large UI/service file.
- **Findings:** 16 consolidated findings: 3 confirmed high-severity code-level issues, 1 high-severity production blocker whose live database state is unverified, 7 medium findings, and 5 low findings. Counts use this report's severity judgment rather than copying the supplied report's totals verbatim.
- **Production decision:** **NOT READY FOR PRODUCTION** until the confirmed access-control and availability findings are fixed and verified, the committed datasets are handled, and production database/index and deployment assumptions are proven.

### Verification performed

- Backend TypeScript build: passed.
- Frontend production build: passed.
- Backend and frontend ESLint: passed.
- Backend tests: 6 unit/security tests passed. Four integration tests were blocked because `mongodb-memory-server` could not download its MongoDB binary in this network-restricted environment. They are not counted as passing.
- Frontend test suite: none is configured in `frontend/package.json`.
- Online `npm audit --json` could not reach `registry.npmjs.org` (DNS resolution failed). The earlier offline command returned an empty advisory result and is not treated as evidence that the dependencies are vulnerability-free. Lockfile versions were checked against available GitHub advisories; see ERP-010.
- No live production endpoint, production database, or hosted deployment was accessed.

## B. Detailed Issue Register

| ID | Severity | Status | Title |
|---|---|---|---|
| ERP-001 | HIGH | Confirmed (code-level) | Organization room broadcasts project/task activity to every organization member |
| ERP-002 | HIGH | Confirmed (code-level) | Malformed request path can crash the custom frontend server |
| ERP-003 | MEDIUM | Confirmed | User and membership datasets are committed to Git |
| ERP-004 | MEDIUM | Potential | Production rate limits are process-local and can be explicitly disabled |
| ERP-005 | HIGH | Potential | Production index creation is not managed for most models |
| ERP-006 | HIGH | Confirmed | Managers can unblock admin-blocked direct reports |
| ERP-007 | MEDIUM | Confirmed (code-level) | Existing Socket.IO sessions keep stale authorization state |
| ERP-008 | MEDIUM | Potential | Large requests and report queries can consume unbounded resources |
| ERP-009 | MEDIUM | Potential | General API routes have no baseline rate limit |
| ERP-010 | MEDIUM | Confirmed dependency versions; limited exploitability | Vulnerable transitive packages are present under ExcelJS |
| ERP-011 | MEDIUM | Potential | Multi-document workflows lack transactions and complete cascades |
| ERP-012 | LOW | Confirmed (defense-in-depth) | Inline PDF iframe lacks a client-side sandbox attribute |
| ERP-013 | LOW | Confirmed | Superadmin logout leaves a short-lived cached user in the frontend service |
| ERP-014 | LOW | Confirmed | Access tokens remain valid until expiry after logout or password reset |
| ERP-015 | LOW | Confirmed | Configured session duration is not applied to issued sessions |
| ERP-016 | LOW | Confirmed | Expired OTP, invitation, and export records lack TTL cleanup indexes |

### ERP-001 — Organization room broadcasts project/task activity to every organization member

- **Category:** Authorization / real-time data isolation
- **Evidence:** [`backend/src/realtime/socketServer.ts:95`](backend/src/realtime/socketServer.ts:95) automatically joins authenticated organization users to `org:<organizationId>`. [`backend/src/services/auditService.ts:108`](backend/src/services/auditService.ts:108) emits every organization activity event to that room with action, entity type/ID, summary, actor name, and timestamp. Task summaries include task titles (for example, [`backend/src/services/taskService.ts:301`](backend/src/services/taskService.ts:301)). The same socket server uses project-specific membership checks for project rooms, but the organization activity room does not apply project or role filtering.
- **Root cause:** The broadcast scope is the whole organization although the event payload can identify project/task activity.
- **Scenario and impact:** An authenticated employee who is not a member of a project can inspect organization room events and learn project names, task titles, actor names, and status changes. This bypasses the narrower project room access check and can reveal confidential work information across departments.
- **Recommended remediation:** Remove the blanket organization-room subscription for project-scoped activity, or emit a minimal non-sensitive event that only triggers an authorized reload. Route detailed events to project rooms after checking the same project access rules used by the REST service. Add tests for a same-organization non-member and a cross-department employee.
- **Verification procedure:** With two users in one organization and only one assigned to a private project, capture the second user's Socket.IO events while the first creates or updates a task. Confirm the unauthorized user receives no project/task identifying fields.

### ERP-002 — Malformed request path can crash the custom frontend server

- **Category:** Availability / input handling
- **Evidence:** [`frontend/server.mjs:54`](frontend/server.mjs:54) calls `decodeURIComponent` directly inside the HTTP request handler. Invalid percent-encoding causes `decodeURIComponent` to throw; there is no local error handling around the call.
- **Root cause:** Untrusted URL input is decoded synchronously without guarding malformed encodings.
- **Scenario and impact:** An unauthenticated client sends a malformed encoded path (for example, a lone `%` escape). The thrown exception can escape the request callback and terminate the Node process, taking the frontend service offline until its process manager restarts it.
- **Recommended remediation:** Parse and decode paths in a guarded block, return HTTP 400 for malformed encodings, and ensure request-handler exceptions cannot terminate the server. Add a regression test that sends malformed percent-encoding and confirms the process remains available.
- **Verification procedure:** Start the frontend server in an isolated child process, request a malformed encoded path, then verify a subsequent ordinary request succeeds and the child remains running.

### ERP-003 — User and membership datasets are committed to Git

- **Category:** Privacy / repository data hygiene
- **Evidence:** [`seed-users.json:1`](seed-users.json:1) contains 31 user records with email addresses, names, account states, timestamps, privilege-related fields, and a `passwordHash` field. [`admin-memberships.json:1`](admin-memberships.json:1) and [`manager-memberships.json:1`](manager-memberships.json:1) contain role and organization membership records. All three files are tracked by Git. No runtime references to these root datasets were found in the tracked source. Hash values are intentionally omitted from this report.
- **Root cause:** Seed or working datasets were placed in the repository root and committed.
- **Scenario and impact:** Anyone with repository access, including historical clones, can retrieve the personal and organizational data. The dataset may be synthetic; that could not be established from code alone. Privilege and membership metadata can still aid targeted social engineering.
- **Recommended remediation:** Confirm whether the records are synthetic. If they are not explicitly approved for source control, remove them from the repository and its history, rotate any associated credentials, and move reproducible seed data to sanitized fixtures with clearly synthetic values. Review repository access and backups.
- **Verification procedure:** Inspect the sanitized replacement fixtures and the repository's reachable history to confirm the records and any credentials are absent. Do not publish the data in issue trackers or logs.

### ERP-004 — Production rate limits are process-local and can be explicitly disabled

- **Category:** Abuse protection / deployment configuration
- **Evidence:** [`backend/src/middleware/rateLimiters.ts:3`](backend/src/middleware/rateLimiters.ts:3) configures `express-rate-limit` without a shared store, so the default in-memory store is used. [`backend/src/middleware/rateLimiters.ts:9`](backend/src/middleware/rateLimiters.ts:9) skips every limiter when `DISABLE_RATE_LIMIT=true`; startup validation does not reject that setting in production. The README documents multi-instance deployment support.
- **Root cause:** Rate-limit state is local to each process, with a global environment-variable bypass that has no production guard.
- **Scenario and impact:** In a multi-instance deployment, requests distributed across instances receive a separate allowance at each instance. A production environment misconfigured with the disable flag removes protections for login, OTP, invitation, export, and upload routes. Brute-force and resource-abuse exposure increases.
- **Recommended remediation:** Use a shared rate-limit store for multi-instance production, reject or ignore the disable flag in production, and validate proxy/IP configuration. Add deployment checks that confirm limits are shared and effective across instances.
- **Verification procedure:** In a staging multi-instance deployment, exceed a configured limit while varying backend instances and verify the shared limit blocks further attempts. Confirm production startup rejects the disable flag.

### ERP-005 — Production index creation is not managed for most models

- **Category:** Data integrity / performance / deployment readiness
- **Evidence:** [`backend/src/config/database.ts:12`](backend/src/config/database.ts:12) disables Mongoose `autoIndex` in production. Startup explicitly calls `createIndexes()` only for CourseRequest, DiscussionMessage, and MonthlyReportRun in [`backend/src/server.ts:27`](backend/src/server.ts:27). Other models declare indexes, including the unique user email index at [`backend/src/models/User.ts:43`](backend/src/models/User.ts:43) and unique organization/user membership index at [`backend/src/models/Membership.ts:52`](backend/src/models/Membership.ts:52). No migration/index deployment mechanism is present in the tracked tree.
- **Root cause:** Production automatic index creation is disabled, but the repository does not provide a complete explicit index migration path for the remaining models.
- **Scenario and impact:** On a new or partially provisioned production database, declared indexes may be missing. Unique constraints can fail to protect user and membership identities, and query performance can degrade as records grow. Existing hosted database index state was not available for verification.
- **Recommended remediation:** Add a versioned migration or deployment step that creates and verifies all declared indexes, including unique constraints, before serving traffic. Document safe rollout behavior for existing duplicate data and production index builds.
- **Verification procedure:** Compare `listIndexes` output in a staging database against every model schema, then test duplicate user email and duplicate organization/user membership writes and inspect query plans for key scoped list queries.

### ERP-006 — Managers can unblock admin-blocked direct reports

- **Category:** Authorization / role escalation
- **Evidence:** [`backend/src/routes/organizations.ts:191`](backend/src/routes/organizations.ts:191) permits both `admin` and `manager` roles for the member access route. The request schema accepts `unblock`. In [`backend/src/services/organizationService.ts:285`](backend/src/services/organizationService.ts:285), manager-specific checks reject `block` and `remove` but omit `unblock`; the final `else` branch at line 322 sets the membership to `active`.
- **Root cause:** The service's manager allowlist is expressed as a denylist and omits the sensitive `unblock` action.
- **Scenario and impact:** A manager can reactivate their direct report after an organization admin has blocked that membership, bypassing the admin's access decision.
- **Recommended remediation:** Explicitly permit managers only `restrict` and `unrestrict`; reject `block`, `unblock`, and `remove`. Preserve the service-level check even if the route schema changes.
- **Verification procedure:** In the isolated RBAC integration suite, have an admin block an employee and verify a manager receives 403 for `unblock`, while the admin can unblock.

### ERP-007 — Existing Socket.IO sessions keep stale authorization state

- **Category:** Real-time session management / access control
- **Evidence:** [`backend/src/realtime/socketServer.ts:74`](backend/src/realtime/socketServer.ts:74) authenticates once during handshake and stores the resulting auth context in `socket.data.auth`. Project-room subscription and subsequent event delivery use that captured context. Blocking/removing a membership revokes database refresh sessions, but does not disconnect existing sockets; access tokens are also not rechecked for already connected sockets.
- **Root cause:** Socket authorization is established only at connection time and is not invalidated when account, membership, or session access changes.
- **Scenario and impact:** A blocked or removed user who already has an open websocket may continue receiving project, discussion, and organization activity events until the connection closes. This compounds ERP-001.
- **Recommended remediation:** Disconnect sockets in the affected `user:<id>` room when access is blocked/removed or sessions are revoked; validate membership and project access for each sensitive subscription and define a maximum socket lifetime.
- **Verification procedure:** Keep a socket open, block/remove its user, then confirm it is disconnected and receives no later project events.

### ERP-008 — Large requests and report queries can consume unbounded resources

- **Category:** Availability / performance
- **Evidence:** [`backend/src/routes/organizations.ts:113`](backend/src/routes/organizations.ts:113) accepts an unbounded `participantMembershipIds` array; [`backend/src/services/projectService.ts:271`](backend/src/services/projectService.ts:271) iterates validated participants with sequential database writes. [`backend/src/services/exportService.ts:238`](backend/src/services/exportService.ts:238) reads all attachments for selected projects without a result cap. [`backend/src/services/analyticsService.ts:92`](backend/src/services/analyticsService.ts:92) loads all matching tasks into process memory, and [`backend/src/services/platformService.ts:590`](backend/src/services/platformService.ts:590) loads all organizations and memberships for the platform hierarchy.
- **Root cause:** Several administrative/reporting paths lack explicit result bounds or aggregate/paginate large collections.
- **Scenario and impact:** A large tenant or repeated authorized requests can create long sequential write chains, large in-memory query results, and synchronous report-generation work, increasing latency and memory pressure.
- **Recommended remediation:** Cap participant arrays, use bulk writes where appropriate, paginate hierarchy APIs, aggregate task metrics in MongoDB, cap or paginate attachment lookups, and move large exports to a bounded background job with per-user concurrency limits.
- **Verification procedure:** Load test representative large datasets in staging while measuring query duration, heap use, and response time; verify request caps reject oversized participant arrays.

### ERP-009 — General API routes have no baseline rate limit

- **Category:** API abuse / availability
- **Evidence:** [`backend/src/app.ts:56`](backend/src/app.ts:56) mounts the route groups without a general API limiter. Route-specific limiters exist for authentication, invitations, exports, and uploads, but ordinary list, detail, comment, and reporting routes are not covered by a shared baseline limiter.
- **Impact:** Authenticated or unauthenticated callers can make high-volume requests to endpoints that do not have a route-specific limit, increasing database and service load. This is separate from the cross-instance limiter issue in ERP-004.
- **Recommended remediation:** Add a measured general API limit (with stricter route-specific limits retained), use a shared store when deployed across instances, and set safe proxy trust so client IP attribution cannot be spoofed.
- **Verification procedure:** In staging, issue repeated requests against read-heavy and write-heavy endpoints and confirm the baseline limit returns 429 without blocking normal use.

### ERP-010 — Vulnerable transitive packages are present under ExcelJS

- **Category:** Dependency security
- **Evidence:** The backend lockfile resolves `exceljs@4.4.0` to `unzipper@0.10.14` and `uuid@8.3.2`. The GitHub advisory for [unzipper GHSA-2756-j7rr-9464](https://github.com/advisories/GHSA-2756-j7rr-9464) affects versions through 0.12.4 and fixes the Zip Slip issue in 0.12.5. The GitHub advisory for [uuid GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq) affects versions below 11.1.1 for the described v3/v5/v6 buffer API behavior.
- **Root cause:** The locked transitive dependency versions fall in advisory-affected ranges.
- **Impact:** `unzipper` can write archive entries outside an extraction root if vulnerable extraction behavior is exercised. The reviewed application uses ExcelJS for report generation and no untrusted workbook/ZIP parsing path was established, so direct exploitability through this application is currently unverified and appears limited. The UUID advisory concerns specific API usage that was not observed in application code.
- **Recommended remediation:** Update/override the vulnerable transitive versions to patched compatible versions when possible, or replace the dependency path. Run an online advisory scan in CI and inspect the actual dependency call paths before assigning exploitability.
- **Verification procedure:** Confirm the lockfile resolves patched versions, rerun online `npm audit`, and test report generation plus any workbook import path if one is introduced.

### ERP-011 — Multi-document workflows lack transactions and complete cascades

- **Category:** Data integrity / recovery
- **Evidence:** A source search found no Mongoose `startSession` or `withTransaction` use. Some workflows write related records in sequence. For example, project creation persists the project before validating and adding all participant memberships ([`backend/src/services/projectService.ts:236`](backend/src/services/projectService.ts:236)); failure during later participant writes can leave a partially provisioned project. Project and task deletion are soft deletes and do not mark all related child documents as deleted.
- **Root cause:** Related multi-collection changes are not consistently atomic and cleanup semantics are not defined for every relationship.
- **Impact:** Database errors or process termination can leave partially applied membership, project, task, comment, dependency, or attachment state. Existing read filters mitigate some exposure, but the full behavior across every service was not runtime-tested.
- **Recommended remediation:** Define transaction boundaries for related writes where the production MongoDB topology supports them; otherwise add compensating cleanup and idempotency. Specify and implement child-record retention/cascade behavior for project/task deletion.
- **Verification procedure:** Inject failures between related writes in isolated integration tests and verify either full rollback or documented, recoverable state.

### ERP-012 — Inline PDF iframe lacks a client-side sandbox attribute

- **Category:** Defense-in-depth / browser content isolation
- **Evidence:** [`frontend/src/components/dashboard/TaskStructurePanel.tsx:354`](frontend/src/components/dashboard/TaskStructurePanel.tsx:354) renders an iframe for inline document preview without a `sandbox` attribute. The backend attachment route adds a sandbox CSP for inline PDF/text/CSV responses, which reduces the immediate risk.
- **Impact:** The browser element itself does not impose an additional sandbox boundary if response headers regress or another same-origin document type is later permitted.
- **Recommended remediation:** Add an appropriately restrictive `sandbox` attribute and retain the backend `Content-Security-Policy` and `nosniff` headers.
- **Verification procedure:** Confirm supported PDF preview still works with the selected sandbox restrictions and that active content cannot access the parent origin.

### ERP-013 — Superadmin logout leaves a short-lived cached user in the frontend service

- **Category:** Frontend session state
- **Evidence:** [`frontend/src/services/authService.ts:48`](frontend/src/services/authService.ts:48) caches the current user for 10 seconds and its `logout()` clears the cache. [`frontend/src/services/superadminService.ts:281`](frontend/src/services/superadminService.ts:281) has a separate logout method that calls the same endpoint without clearing that cache.
- **Impact:** A subsequent UI auth-state read during that cache window can reuse stale superadmin identity data. Backend authorization still applies, so this is primarily a client state consistency issue.
- **Recommended remediation:** Use `authService.logout()` for all logout flows or export a shared cache invalidation function.

### ERP-014 — Access tokens remain valid until expiry after logout or password reset

- **Category:** Session revocation
- **Evidence:** [`backend/src/services/sessionService.ts:20`](backend/src/services/sessionService.ts:20) issues stateless access JWTs with the configured expiry. Logout/password-reset paths revoke refresh sessions, but `authenticateTokenString` does not check a token revocation timestamp or session record for access JWTs.
- **Impact:** A previously copied access token remains usable until its configured expiry even after the user logs out or resets their password. The default access token TTL is 15 minutes; deployments may configure another duration.
- **Recommended remediation:** Keep the access-token lifetime short and consider a user-level `tokensValidAfter` timestamp or a denylist/session check for high-risk actions.
- **Verification procedure:** Capture an access token in an isolated test, log out or reset the password, and confirm the documented residual validity window.

### ERP-015 — Configured session duration is not applied to issued sessions

- **Category:** Configuration consistency
- **Evidence:** `PlatformSettings.sessionDurationHours` is accepted and persisted by the platform settings routes/services, but session issuance uses `ACCESS_TOKEN_TTL` and `REFRESH_TOKEN_TTL_DAYS` in [`backend/src/services/sessionService.ts:20`](backend/src/services/sessionService.ts:20) and does not read the platform setting.
- **Impact:** Administrators can change a setting that appears to control session duration without changing actual access or refresh token lifetimes.
- **Recommended remediation:** Wire the setting into session issuance with clearly defined bounds and refresh behavior, or remove/rename the setting so the UI does not imply it is enforced.
- **Verification procedure:** Change the setting in staging and inspect issued access/refresh expiration times.

### ERP-016 — Expired OTP, invitation, and export records lack TTL cleanup indexes

- **Category:** Data lifecycle / storage growth
- **Evidence:** [`backend/src/models/RefreshSession.ts:33`](backend/src/models/RefreshSession.ts:33) declares a TTL index for refresh sessions. The `PasswordResetOtp`, `Invitation`, and `ExportJob` schemas have expiry fields but no `expireAfterSeconds` index.
- **Impact:** Expired records remain in MongoDB unless separately removed, increasing storage and the size of collections queried by auth and administration workflows.
- **Recommended remediation:** Add TTL indexes where retention requirements permit, or schedule explicit cleanup jobs that preserve required audit history.
- **Verification procedure:** Check declared indexes in staging and verify expired records are removed only after the intended retention interval.

## C. Architecture and Code Quality Assessment

- The repository has a clear frontend/backend split and uses service modules, Mongoose models, strict Zod request schemas, and central error handling.
- Authentication uses short-lived access tokens, HTTP-only cookies, hashed refresh tokens, refresh rotation, CSRF checks, and server-side role/organization context. Route-level authorization is broadly applied in the reviewed route groups.
- No database migration framework is present in the tracked tree. Production index handling needs a complete, explicit mechanism (ERP-005).
- Several service operations span multiple collections without transactions or full cascade semantics (ERP-011). Some are recoverable/idempotent, but failure-injection verification is missing.
- Root seed datasets are not referenced by application source and should not be part of a production source repository unless sanitized and intentionally maintained.
- The large dashboard page modules create maintainability and review complexity. This is a maintainability concern, not a standalone confirmed vulnerability.

## D. Performance Assessment

- Uploads use bounded Multer memory storage with one file per request and configurable size limits. At the maximum configured size and under concurrent uploads, memory use can still scale with concurrent requests; production concurrency and limits were not measured.
- Rate limiting uses a local in-memory store (ERP-004), which is insufficient for consistent abuse control across multiple backend instances.
- No definite infinite loop or unbounded recursive path was established by the focused static scan. Runtime load, query plans, and heap behavior were not measured.
- The platform hierarchy and some analytics/export attachment queries can return all matching records into application memory (ERP-008).
- Missing production indexes remain a potential query bottleneck (ERP-005).

## E. Backdoor and Suspicious Code Assessment

- Static searches found ordinary development process spawning in `scripts/dev.mjs`, normal upload and export file handling, and no `eval()` or `new Function()` usage in tracked application source.
- No hidden administrator credential or undocumented authentication bypass was established in the reviewed source.
- This is not proof that the repository or dependencies are free of backdoors. Dependency provenance, hosted configuration, Git history beyond the current accessible repository state, and production runtime behavior were not independently validated.

## F. Dependency and Third-Party Review

- Online `npm audit` could not connect to the npm advisory endpoint. The local offline response was empty and was not treated as a clean advisory result.
- Lockfile review confirmed vulnerable transitive versions under ExcelJS (ERP-010). The advisory paths appear limited in the application because the reviewed code generates spreadsheets and does not parse untrusted workbook archives.
- No package upgrades were made.
- The project includes runtime dependencies for PDF, spreadsheet, Word, file upload, S3, Redis, authentication, and realtime behavior. Their production use and transitive supply-chain provenance were not independently exercised.

## G. Testing and Production Readiness

- Builds and lint checks passed for both applications.
- The six backend unit/security tests passed, covering password policy, spreadsheet formula escaping, upload signature checks, pagination bounds, role guard behavior, and token hashing.
- Four integration tests did not execute because the MongoDB test binary download failed with DNS resolution blocked. Therefore tenant isolation, invitation flows, session replay, export behavior, and Socket.IO authorization remain unverified by integration tests in this run.
- Production deployment topology, secret configuration, SMTP transport, hosted database indexes, TLS/reverse proxy behavior, backups/restores, and monitoring were not available for verification.

## H. Remediation Roadmap

1. **Immediate / before handover:** Fix ERP-006 (manager `unblock` authorization), ERP-001 (project/task activity broadcast), and ERP-002 (malformed-path crash). Confirm the production indexes required by ERP-005 exist before accepting traffic.
2. **Before handover:** Remove the committed seed datasets from reachable repository history if they contain non-synthetic data, rotate seeded credentials, and implement the complete index migration path. Add shared rate-limit storage and reject the disable flag in production.
3. **Short term:** Address stale sockets and large/unbounded workloads, add API baseline throttling, resolve the transitive advisories, add the iframe sandbox, and test transaction/error recovery paths.
4. **Ongoing:** Run online dependency scans in CI, exercise backup/restore and deployment rollback, and measure representative production query plans.

## Remediation Status (2026-12-28)

TypeScript no-output checks and ESLint passed for both applications, and the six backend unit/security tests passed. MongoDB integration tests and hosted-production checks were not run.

- **Implemented:** ERP-001 organization-room project/task and activity notifications now contain only a generic refresh signal; details remain in project and superadmin rooms. ERP-002 malformed frontend paths return HTTP 400. ERP-005 startup creates declared indexes for every exported Mongoose model. ERP-009 adds a baseline API limiter. ERP-012 adds an iframe sandbox. ERP-014 ties access tokens to active refresh-session records. ERP-015 applies the configured session duration to newly created refresh sessions. Password-reset OTP TTL cleanup was added for ERP-016.
- **Implemented and dependency-verified:** ERP-010 pins patched `unzipper` 0.12.5 and `uuid` 11.1.1 under ExcelJS in the backend lockfile. `npm audit` reported zero vulnerabilities after the lockfile update, and the installed dependency tree resolves to those pinned versions.
- **Already fixed in this checkout:** ERP-006 manager block/unblock/remove actions are rejected and the route is admin-only. ERP-013 superadmin logout uses the shared cache-clearing auth logout method.
- **Partially addressed:** ERP-004 production startup rejects the rate-limit bypass, but limiter state remains process-local. ERP-007 session revocation disconnects sockets and invalidates associated access tokens, but needs integration verification. ERP-008 participant arrays are capped, organization analytics aggregate in MongoDB, and exports cap records/attachments; manager dashboards and platform hierarchy still load unbounded results. ERP-016 invitation and export cleanup needs retention and file-storage policy.
- **Still open:** ERP-003 repository datasets/history handling; ERP-011 transaction and compensation design; live database index verification; MongoDB integration tests; browser verification of PDF previews; and production topology checks.

## I. Production Readiness Decision

**NOT READY FOR PRODUCTION.** Code-level evidence shows a manager can reverse an admin block, organization members can receive project/task identifying realtime events without project-level authorization, and malformed request paths can crash the custom frontend server. The committed user dataset includes password hashes and personal/role data. Production index state and multi-instance abuse controls need explicit verification. Integration tests and a complete online dependency audit remain unavailable in this environment.
