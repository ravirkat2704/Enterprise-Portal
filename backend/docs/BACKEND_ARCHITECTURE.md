# Backend Architecture & Integration Guide

## 1. Setup & Bootstrapping

1. Copy `backend/.env.example` to `backend/.env` and configure:
   - `MONGODB_URI`: MongoDB connection URI
   - `JWT_SECRET` & `JWT_REFRESH_SECRET`: Unique random secrets (>= 32 characters)
   - `SUPERADMIN_EMAIL` & `SUPERADMIN_PASSWORD`: Initial platform superadmin credentials
   - `FRONTEND_URL` & `CORS_ORIGINS`: Allowed browser origins
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
2. Install dependencies & build:
   ```sh
   cd backend
   npm install
   npm run build
   ```
3. Bootstrap the platform Superadmin (one-time or idempotent deployment command):
   ```sh
   npm run bootstrap:superadmin
   ```
4. Optional local development sample dataset (non-production only):
   ```sh
   npm run seed:dev
   ```
5. Start the API server (`npm run dev` for watch mode, `npm start` for compiled `dist/`).

## 2. Role-Permission Matrix

| Capability | Superadmin | Organization Admin | Manager | Employee |
|---|---|---|---|---|
| Create / archive / reactivate Organizations | Yes | No | No | No |
| Manage Plans, Subscriptions & Platform Settings | Yes | No | No | No |
| View Platform Audit Logs & Users | Yes | No | No | No |
| Invite Organization Admin | Yes | Yes (own org) | No | No |
| Invite Manager | No | Yes (own org) | No | No |
| Invite Employee | No | Yes (own org) | Yes (direct report only) | No |
| Manage Departments & Teams | No (explicit platform ops only) | Yes (own org) | Read only | Read only |
| Restrict / Unrestrict Direct-Report Employee | Yes (user level) | Yes (own org) | Yes (direct reports only) | No |
| Block / Remove Org Membership | Yes (user level) | Yes (own org) | No | No |
| Create / Update Projects | No | Yes (own org) | Assigned projects | No |
| Delete / Archive Projects | No | Yes (own org) | No | No |
| Create / Assign / Reassign Tasks & Deadlines | No | Yes (own org) | Assigned projects | No |
| Start Work / Submit Task for Review | No | Yes (own org) | Yes (assigned projects) | Own assigned tasks only |
| Approve Task (`completed`) or Request Changes | No | Yes (own org) | Assigned project / reviewer | No |
| Cancel Task (with reason) | No | Yes (own org) | Assigned project | No |
| Comment & Upload Task Attachments | No | Yes (own org) | Assigned projects | Own assigned tasks |
| View & Edit Own Profile | N/A | Yes | Yes | Yes |
| Export Reports (PDF/CSV/XLSX/DOCX/TXT) | Platform scope | Org scope | Managed scope | Own tasks only |

## 3. Task Workflow State Machine

```text
todo ──► in_progress ──► review ──► completed
                             │
                             ▼
                     changes_requested ──► in_progress

(Admin or assigned Project Manager may transition non-terminal tasks to `cancelled` with a mandatory `reason`.)
```

- Predecessor dependencies in `taskDependencies` block transitioning a dependent task into `in_progress` or `completed` until all predecessors reach `completed`.
- Dependency creation enforces same-organization + same-project membership and runs BFS cycle detection.

## 4. Database Collections, Indexes & Retention Policy

| Collection | Purpose | Key Unique / Query Indexes | Retention / Soft-Delete Policy |
|---|---|---|---|
| `users` | Global identity & auth credentials | `email` (unique), `isSuperadmin`, `accountStatus + createdAt` | Soft-deleted via `deletedAt` + `accountStatus: 'deleted'` |
| `organizations` | Tenant root entities & org settings | `slug` (unique), `status + createdAt` | Archived via `status: 'archived'`, `archivedAt` |
| `memberships` | Source of truth for org role & manager link | `organizationId + userId` (unique), `organizationId + role + status`, `organizationId + managerMembershipId + status` | Soft-removed via `status: 'removed'` |
| `departments` | Org departments & lead assignment | `organizationId + name` (unique), `organizationId + status` | Archived via `status: 'archived'` |
| `teams` | Org teams under departments | `organizationId + name` (unique), `organizationId + departmentId + status` | Archived via `status: 'archived'` |
| `invitations` | Single-use hashed invite tokens | `tokenHash` (unique), `organizationId + email + status`, `expiresAt` | Status lifecycle (`pending`, `accepted`, `revoked`, `expired`) |
| `projects` | Org projects & metadata | `organizationId + status + deletedAt + createdAt`, `organizationId + managerMembershipId` | Soft-deleted via `deletedAt` |
| `projectmembers` | Project participation | `projectId + membershipId` (unique), `organizationId + membershipId` | Hard-removed on unassignment |
| `tasks` | Project tasks & review metadata | `organizationId + projectId + status + deletedAt`, `organizationId + assigneeMembershipId + status`, `deadline` | Soft-deleted via `deletedAt` |
| `taskdependencies` | Directed DAG edges (single source of truth) | `predecessorTaskId + dependentTaskId` (unique), `organizationId + dependentTaskId` | Hard-deleted when dependency removed |
| `comments` | Task/project plain-text comments | `organizationId + taskId + deletedAt + createdAt` | Soft-deleted via `deletedAt` |
| `attachments` | Private file upload metadata | `organizationId + taskId + deletedAt` | Soft-deleted via `deletedAt`; files live in private `UPLOAD_DIR` |
| `notifications` | User notifications & read tracking | `recipientUserId + readAt + createdAt` | Retained per org policy |
| `activityevents` | User-facing workspace activity feed | `organizationId + createdAt`, `scope + createdAt` | Retained per org policy |
| `auditlogs` | Append-only security & admin audit trail | `scope + createdAt`, `organizationId + createdAt`, `actorUserId + createdAt` | Append-only; retained per `PlatformSettings.auditRetentionMonths` |
| `refreshsessions` | Hashed rotating refresh tokens | `tokenHash` (unique), `familyId`, `userId + revokedAt + expiresAt` | Family revocation invalidates access tokens; refresh lifetime is absolute and capped from session creation |
| `passwordresetotps` | Hashed 6-digit OTPs & single-use reset tokens | `email + consumedAt + expiresAt`, `resetTokenHash` | Single-use, 10m OTP expiry, 5 max attempts, 15m reset token |
| `exportjobs` | Authorized async/sync report exports | `requestedByUserId + createdAt`, `organizationId + createdAt` | Short-lived download token (1 hour `expiresAt`) |
| `plans` & `subscriptions` | Platform plans & org subscription status | `plans.code` (unique), `subscriptions.organizationId` (unique) | Retained for billing/audit history |
| `platformsettings` | Singleton (`key: 'default'`) platform config | `key` (unique) | Singleton |

## 5. Analytics Formulas & Timezone Rules

- All date filters and timestamps are evaluated in **UTC ISO-8601**.
- **Project Progress %**: `round(completedNonDeletedTasks / (totalNonDeletedTasks - cancelledTasks) * 100)`
- **Completion Rate %**: `round(completedTasks / activeNonCancelledTasks * 100)`
- **On-Time Rate %**: `round(completedOnOrBeforeDeadline / completedTasksWithDeadline * 100)` (100% when zero completed tasks have deadlines)
- **Average Cycle Time (hours)**: `mean((completedAt - (startedAt ?? createdAt)) / 3_600_000)` across completed tasks
- Employee metrics are strictly personal and non-ranking (no cross-employee comparisons or leaderboards).

## 6. Endpoint Summary

All routes are mounted under `/api`:

- **Auth**: `GET /auth/csrf-token`, `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/forgot-password`, `POST /auth/verify-reset-code`, `POST /auth/reset-password`
- **Invitations**: `GET /invitations/verify?token=...`, `POST /invitations/accept`
- **Platform (Superadmin)**: `/platform/*` (also aliased at `/superadmin/*`): `GET /overview`, `GET/POST /organizations`, `PATCH /organizations/:id`, `POST /organizations/:id/{archive,reactivate}`, `POST /organizations/:id/admin-invitations`, `GET /users`, `POST /users/:id/access`, `DELETE /users/:id`, `GET /hierarchy`, `GET /invitations`, `POST /invitations/:orgId/:invId/{resend,revoke}`, `GET /audit-logs`, `GET/PATCH /settings`, `GET/POST /plans`, `PUT /organizations/:id/subscription`, `POST /reports`
- **Organization**: `/organizations/:organizationId/{members,departments,teams,projects,tasks,invitations,reports,settings,activity}`
- **Projects & Tasks**: `/projects/:projectId`, `/projects/:projectId/members`, `/projects/:projectId/tasks`, `/tasks/:taskId`, `/tasks/:taskId/status`, `/tasks/:taskId/dependencies`, `/tasks/:taskId/comments`, `/tasks/:taskId/attachments`, `/tasks/:taskId/history`, `/attachments/:attachmentId/download`
- **Manager Scope**: `/manager/{dashboard,team,team/:membershipId/access,projects,tasks,invitations,reports,activity}`
- **Employee Scope**: `/employee/{dashboard,tasks,projects,reports,activity,profile}`
- **Notifications & Exports**: `/notifications`, `/notifications/:id/read`, `/exports`, `/exports/:id/download`
- **Realtime (Socket.IO)**: Authenticates via `accessToken` cookie or `handshake.auth.token`, auto-joins user, organization, and session-family rooms, and authorizes `subscribe:project` against MongoDB membership/task ownership. Sockets disconnect on session revocation or access-token expiry.

## 7. Frontend Integration Notes (Action Items for Frontend Teammate)

Do **not** keep sample records once connected. Recommended frontend updates:
1. **Invitation Setup Page (`/accept-invitation`)**: Invitation email includes the invitee email, a temporary password, and a single-use setup link. The page verifies the temporary password and submits the invitee name and chosen new password to `POST /api/invitations/accept`.
2. **Token Refresh Handling**: On `401` from protected routes (including `SESSION_UPGRADE_REQUIRED` for legacy access tokens lacking `sid`), call `POST /api/auth/refresh` (with `X-CSRF-Token` and `credentials: 'include'`) and retry once before redirecting to `/login`. Sessions that are revoked or exceed their fixed `absoluteExpiresAt` cannot be refreshed and require re-login; connected sockets disconnect automatically.
3. **`superadminService.ts` Alignment**:
   - Migrate base paths from `/superadmin/...` to `/platform/...` (temporary `/api/superadmin/*` aliases are mounted for backwards compatibility).
   - Paginated list endpoints return `{ items, pagination: { page, limit, total, totalPages } }` instead of raw arrays.
   - `inviteUser` accepts `{ email, firstName, lastName, designation }` at `POST /api/platform/organizations/:organizationId/admin-invitations` (Superadmin invites Admins; Org Admins/Managers invite Managers/Employees via `/api/organizations/:organizationId/invitations`).
4. **Dashboards & Workspace Wiring**:
   - Connect `AdminDashboardPage.tsx` to `/api/organizations/:organizationId/*`, `/api/projects/*`, and `/api/tasks/*`.
   - Connect `ManagerDashboardPage.tsx` to `/api/manager/*` and `/api/tasks/:taskId/status`.
   - Connect `EmployeeDashboardPage.tsx` to `/api/employee/*`, `/api/tasks/:taskId/{status,comments,attachments}`.
   - Connect `socket.io-client` with `withCredentials: true` and subscribe to `notification:new`, `activity:new`, `task:created`, `task:updated`, `task:status_changed`, `task:commented`.
5. **Public Registration Note**: By default `PlatformSettings.organizationSignup` is `'invite-only'` (`DEFAULT_ORGANIZATION_SIGNUP=invite-only`). Update `RegisterPage.tsx` to accept an invitation token or enable `open` signup in Platform Settings if open unassigned employee signup is desired.

