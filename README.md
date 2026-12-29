# Enterprise Project & Team Management Platform

The project has separate frontend and backend applications:

```text
Enterprise-Project/
  backend/            Express API and MongoDB models
  frontend/           React frontend
```

## Backend setup

Install MongoDB and start it, then create `backend/.env` from `backend/.env.example`. Set a unique `JWT_SECRET` of at least 32 characters. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` to send employee registration emails, password-reset codes, and password-change confirmations. Without SMTP, reset codes are written to the backend console in development only; employee registration requires SMTP. Password resets in development can complete without SMTP, but a confirmation email cannot be sent; production password resets require SMTP.

Set `SUPERADMIN_EMAIL` and `SUPERADMIN_PASSWORD` in `backend/.env` to configure the built-in superadmin sign-in. Use a unique, strong password and keep these credentials private. Employee registration requires SMTP and sends a welcome email; new employee accounts are not automatically signed in and should continue from the login page. Employee accounts are created without an organization assignment.

### Gmail SMTP

For Gmail or Google Workspace, enable 2-Step Verification on the sender account, then create an App Password in the Google Account security settings. Add these values to `backend/.env` (use the sender's email and its 16-character App Password, not the normal account password):

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-address@gmail.com
SMTP_PASS=your-16-character-app-password
SMTP_FROM="Enterprise Project <your-address@gmail.com>"
```

Keep `.env` private and restart the backend after saving it. The forgot-password page will say when it is using the development console instead of email.

### Shared storage and real-time scaling

Local development stores uploads and report files under `UPLOAD_DIR` and `EXPORT_DIR`. For multiple backend instances, configure all of the following before scaling out: every instance must use the same MongoDB database and JWT/session secrets; set `STORAGE_DRIVER=s3`, `S3_BUCKET`, and `S3_REGION` to use one private shared S3-compatible bucket; provide credentials through `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` or the hosting environment's role credentials; set `S3_ENDPOINT` for S3-compatible services such as MinIO; and set `REDIS_URL` to a shared Redis service for cross-instance Socket.IO events. Keep Redis and the storage bucket private to the backend, use TLS where supported, and grant the backend only the required bucket permissions. Configure the load balancer to route `/api` to healthy backend instances and expose the existing health endpoint for readiness checks. Do not use local file storage for uploads in a multi-instance deployment. Redis and S3 must be provisioned by the deployment environment; the app reads these settings but cannot create the services or credentials.

Organization admins can enable **Email monthly performance reports** in Organization Settings. The backend sends the previous month's task summary to active organization admins. Delivery retries automatically after a failed run.

From the project root, start both applications together:

```sh
npm run dev
```

This waits for the backend health check before opening the frontend, proxies `/api` requests to the backend, and stops both processes with Ctrl+C. The backend retries MongoDB connections automatically while it is running. Keep MongoDB available and configure `backend/.env` before starting; the backend needs a MongoDB URI and a JWT secret of at least 32 characters. The frontend is at `http://127.0.0.1:5173` and the API is proxied from port `5000` by default. For production, route `/api` through the same origin or set `VITE_API_URL` to the API base URL.

### Authentication API

All endpoints are under `/api/auth` and use JSON request/response bodies. Login sets a signed JWT in an HttpOnly `accessToken` cookie and a rotating refresh token in an HttpOnly cookie; frontend API requests include credentials, and protected API routes should use the backend `requireAuth` middleware. It verifies the token and active session family, so logout and other session revocations invalidate copied access tokens immediately. Refresh sessions have a fixed absolute lifetime. The `/me` endpoint requires authentication. Registration creates the employee account, sends a welcome email, and returns to the login page without signing the user in.

| Method | Path | Request body | Purpose |
| --- | --- | --- | --- |
| `POST` | `/register` | `{ "fullName", "email", "password" }` | Create an employee account and send a welcome email |
| `POST` | `/login` | `{ "email", "password" }` | Sign in as an employee or configured superadmin |
| `POST` | `/refresh` | `{}` (or `refreshToken` cookie) | Rotate the refresh token and issue a fresh access cookie within the session's absolute lifetime |
| `POST` | `/forgot-password` | `{ "email" }` | Send a six-digit password reset code |
| `POST` | `/verify-reset-code` | `{ "email", "code" }` | Verify the code and return a short-lived reset token |
| `POST` | `/reset-password` | `{ "token", "password" }` | Set a new password using the verified reset token |
| `GET` | `/csrf-token` | — | Create a CSRF token for browser state-changing requests |
| `GET` | `/me` | — | Return the current signed-in user |
| `POST` | `/logout` | — | Revoke the session family and clear auth cookies |

Passwords must be at least 8 characters and no more than 72 UTF-8 bytes. Reset codes expire after 10 minutes and allow up to five attempts. A verified reset token expires after 15 minutes. The health endpoint is `GET /api/health`. Browser state-changing requests include a double-submit CSRF token.

**Session upgrade and security notes:** Legacy access tokens issued without a session-family `sid` claim return `401 SESSION_UPGRADE_REQUIRED` without clearing the refresh cookie so browser clients can transparently refresh once via `POST /api/auth/refresh`. Sessions that are revoked (logout, refresh reuse, password reset, admin restriction/role change/deletion) or exceed their fixed `absoluteExpiresAt` require signing in again, and connected Socket.IO sessions disconnect automatically. `HttpOnly` prevents frontend JavaScript from reading cookies, but it does not hide a live cookie from the browser owner or DevTools; a copied live cookie remains a bearer credential until revoked or expired.

## Frontend setup

To run only the frontend during development, open a terminal in `frontend` and run:

```sh
npm install
npm run dev
```

Do not put MongoDB credentials or JWT secrets in the client.

## Build order

1. Sign in and employee account access
2. Blank superadmin dashboard and shared role-aware navigation
3. Admin dashboard and organization pages
4. Project pages
5. Task list, task details, and Kanban board
6. Manager review pages
7. Employee workspace
8. Collaboration, notifications, reports, and administration
