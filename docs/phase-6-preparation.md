# DRAUGHTS Phase 6 multiplayer status

## Architecture

- Both online games use the shared Socket.IO client in `src/services/socketService.js` and room lifecycle in `src/services/socketRoomSession.js`.
- The backend owns socket authentication, player identity, room membership, match state and authoritative move validation through `backend/src/socket`.
- Checkers keeps its existing rules and local mode in `src/pages/Game.jsx`.
- Chess keeps its existing engine and local mode in `src/games/chess`; online rooms use the shared Socket.IO lifecycle.
- Local gameplay does not require a socket connection.
- Obsolete PeerJS transport code and its dependency have been removed. No PeerJS imports or references remain in application source, tests or package manifests.
- No Prisma schema or migration changes were made for this work.

## Verification

### Automated

| Check | Result |
| --- | --- |
| Frontend lint | PASS |
| Frontend tests | PASS — 42/42 |
| Frontend production build | PASS |
| Backend tests | PASS — 33/33 |
| PeerJS reference search in source, tests and manifests | PASS — no matches |

The production build reports existing `lottie-web` eval, mixed static/dynamic import and large-chunk warnings; the build completes successfully.

### Browser and runtime

- Backend health endpoint and frontend root both returned HTTP 200. Backend listened on port 5000 and Vite on port 5174.
- Guest vs Guest Chess and Checkers sessions were tested in two independent browser sessions. Room creation/joining, seat assignment, readiness/start, bidirectional ordinary moves and active-match reload/reconnect were observed.
- Chess checkmate, resignation and rematch were observed in the earlier two-browser run. Temporary disconnect and continued play after reconnect were also observed for both games.
- Checkers resignation was observed. The browser showed that a capture was mandatory, but a capture sequence, multi-capture and king promotion were not played through in the browser.
- Local Chess was manually played through `e4` and `e5`. Local Checkers was manually played through one alternating move by each player.
- The browser reported an unauthorized response during the guest session check (`/api/auth/me`); this is expected for an unauthenticated guest. No passwords, cookies or tokens were recorded.
- Registered-vs-registered and registered-vs-guest browser sessions were not tested. Backend tests cover registered/guest socket identity and authorization; no persistent manual test accounts were created.

Backend tests verify server-side mandatory-capture rejection and acceptance. The browser-only Checkers capture, multi-capture and promotion cases remain unverified.

## Remaining acceptance checks

Phase 6 is **not complete** until the following are verified:

1. Run browser multiplayer with registered-vs-registered and registered-vs-guest identities, including restored registered sessions.
2. Verify Checkers capture, multi-capture and king promotion through two independent browsers.
3. Recheck browser console and backend logs during those scenarios; distinguish expected guest-session 401s from actual errors.
