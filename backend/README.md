# DRAUGHTS Backend

Separate HTTP backend foundation for DRAUGHTS. The health endpoint reports HTTP service availability. Database access is available through the reusable Prisma client.

## Structure

```text
src/
  database/prisma.js
  config/env.js
  middleware/{errorHandler,notFound,requestLogger}.js
  routes/{health,auth}.routes.js
  auth/passwords.js
  utils/AppError.js
  app.js
  server.js
tests/{health,auth}.test.js
```

The application exports an Express app. The server creates one HTTP server and handles shutdown signals.

## Requirements and setup

Use Node.js 22 or later and npm. From the `backend` directory run

```sh
npm ci
```

Copy `.env.example` to `.env` if the local file is absent. Set `NODE_ENV` to development, test, or production, `PORT` to an integer from 1 to 65535, and `FRONTEND_URL` to the primary frontend origin. `FRONTEND_ORIGINS` optionally accepts a comma-separated list of additional exact frontend origins. Environment variables supplied by the process take precedence over the local file.

The frontend uses the same-origin `/api` path by default; Vite proxies `/api` and `/socket.io` to `http://localhost:5000` during development, prefers port 5174, and selects the next available port if it is occupied. The example origin allowlist includes the configured development fallback port. Set `VITE_API_URL` to the full API base URL when the frontend and backend are deployed separately, and set `VITE_SOCKET_URL` only when Socket.IO uses a different origin. In development, each configured origin and its `localhost`/`127.0.0.1` equivalent (same scheme and port) are accepted. Production accepts only the explicitly configured origins, which must use HTTPS. Set `COOKIE_SAME_SITE=none` only when the frontend and API are cross-site; this also requires `COOKIE_SECURE=true` and HTTPS. Production always requires HTTPS and secure cookies.

For production, set `GUEST_TOKEN_SECRET` to a stable, randomly generated secret so guest identity tokens remain verifiable after process restarts. Never reuse the example value or commit the real secret.

## Commands

```sh
npm run dev
npm start
npm test
```

Development mode watches source files. For production, set `NODE_ENV=production` and `PORT` in the process environment before running `npm start`. Tests use temporary local HTTP listeners and require no database.

On local Windows installations that do not keep a database password in `.env`, use `.\scripts\start-backend.ps1`. It prompts for the PostgreSQL password with masked input, passes the URL only to the backend process, and does not persist the password.

## PostgreSQL and Prisma

The Prisma 7 client is available from `src/database/prisma.js`. The schema shares match records between chess and checkers through `GameType`. Game rules remain in the independent engines.

For the local Windows PostgreSQL 19 installation, run the following from the backend directory in PowerShell. The script prompts for the database user and password securely, creates `draughts_dev` if absent, applies the committed migration, and verifies the connection and six application tables. It does not save the password.

```powershell
.\scripts\setup-database.ps1
```

For other commands, supply `DATABASE_URL` in the process environment or configure your local, Git-ignored `.env`. The checked-in example contains a placeholder. URL-encode special characters in credentials. The local `.env` created for this setup contains no password, so authenticated connections require a supplied URL.

```sh
npm run db:validate
npm run db:generate
npm run db:migrate
npm run db:verify
```

The Prisma 7 documentation lists PostgreSQL versions through 18. PostgreSQL 19 is outside that published list, so verify the migration and client against the local server.

## Authentication

The authentication API exposes `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, and `GET /api/auth/me`. Registration stores an Argon2id password hash, not the password. Login creates a database-backed session; only a SHA-256 digest of its random token is stored. The raw token is sent only in an HTTP-only cookie and is never returned in JSON or saved by the frontend.

Normal sessions last 24 hours; selecting “Remember me” extends the session and cookie to 30 days. Logout revokes the database session. State-changing authentication requests require the exact configured Origin and the `X-Requested-With` header. Authentication routes are rate-limited per client IP in each backend process.

The authentication migration adds nullable password-hash and session-token-hash columns so existing rows are preserved. Existing users without a password hash cannot log in until a password recovery flow is provided; registration will not overwrite their account.

The frontend restores the current user from the cookie on initial load and protects the salon, game, and room routes. Tests use an in-memory Prisma substitute and do not connect to a production database.

To check migration status and run a real PostgreSQL-backed authentication verification using a random disposable account, run `.\scripts\verify-auth-integration.ps1` from PowerShell. It asks for the PostgreSQL password with masked input, runs only against `draughts_dev`, and deletes only the account and sessions created by that verification.

## Health

Send `GET http://localhost:5000/api/health` when using the default port. The response is

```json
{
  "success": true,
  "status": "healthy",
  "service": "DRAUGHTS Backend"
}
```
