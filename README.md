# DRAUGHTS

DRAUGHTS is a React + Vite frontend for local and online Checkers and Chess. The Express + Socket.IO backend provides authentication, profiles, rooms, and authoritative online matches; it is a separate deployable service.

## Repository layout

- `src/`, `public/`: React application and static assets.
- `backend/`: Express, Socket.IO, Prisma schema, and backend tests.
- `tests/`: frontend and game-engine tests.

## Local development

Requirements: Node.js 22 or later and npm. PostgreSQL is required to run the backend.

```powershell
npm ci
npm run dev
```

Vite prefers port 5174 and uses the next available port if that port is occupied. Open the URL printed by Vite.

In another terminal:

```powershell
cd backend
npm ci
Copy-Item .env.example .env
# Set DATABASE_URL to a local PostgreSQL database before starting.
npm run dev
```

Do not commit `.env` files or real credentials. `backend/.env.example` contains placeholders only. See [backend/README.md](./backend/README.md) for database setup and backend configuration.

## Checks

```powershell
npm test
npm run lint
npm run build
cd backend
npm test
```

## Frontend deployment

The Vite frontend is rooted at the repository root. Build with `npm run build`; output is `dist/`. Vercel can deploy this frontend independently, but it does not host the Express backend or PostgreSQL database.

For a connected production application, first deploy the backend to a Node.js host that supports persistent WebSocket connections and configure PostgreSQL. Then set the frontend build variables to the real backend endpoints:

- `VITE_API_URL`: public API base URL ending in `/api`.
- `VITE_SOCKET_URL`: backend origin when Socket.IO is on a different origin; otherwise it can be omitted.

These `VITE_` values are public build-time settings, not secrets. Do not use placeholder endpoints for a production deployment. Configure backend secrets and exact HTTPS frontend origins in the backend host's environment.
