import { createServer } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { attachSocketServer } from './socket/index.js';

let io = null;

export const app = createApp({
  authDependencies: {
    onSessionRevoked: (sessionId) => io?.revokeSession(sessionId),
  },
  profileDependencies: {
    onOtherSessionsRevoked: (userId, keepSessionId) =>
      io?.revokeOtherUserSessions(userId, keepSessionId),
  },
});

export const server = createServer(app);
io = attachSocketServer(server);
server.on('error', (error) => {
  console.error(`Server error: ${error.message}`);
  process.exitCode = 1;
});

server.listen(env.port, () => {
  console.log(`DRAUGHTS Backend listening on port ${env.port}`);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const deadline = setTimeout(() => {
    server.closeAllConnections();
    process.exitCode = 1;
  }, 10000);
  deadline.unref();
  // Socket.IO closes the attached HTTP server after closing its connections.
  io.close((error) => {
    clearTimeout(deadline);
    if (error) process.exitCode = 1;
  }).catch((error) => {
    clearTimeout(deadline);
    console.error(`Socket.IO shutdown error: ${error.message}`);
    process.exitCode = 1;
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
