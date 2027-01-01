import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { io as createClient } from '../../node_modules/socket.io-client/build/esm/index.js';
import { digestToken } from '../src/routes/auth.routes.js';
import { attachSocketServer } from '../src/socket/index.js';
import { ERROR_CODES, EVENTS } from '../src/socket/events.js';
import { DraughtsSocketService } from '../../src/services/socketService.js';
import { SOCKET_EVENTS } from '../../src/services/socketEvents.js';
import { SocketRoomSession } from '../../src/services/socketRoomSession.js';
import { ChessMatch } from '../../src/games/chess/logic/chessMatch.js';

function createMockPrisma() {
  const users = new Map();
  const sessions = new Map();
  return {
    addUser(username, displayName = username) {
      const user = { id: randomUUID(), username, displayName, avatarUrl: null, createdAt: new Date() };
      users.set(user.id, user);
      return user;
    },
    addSession(user) {
      const token = randomBytes(32).toString('base64url');
      const session = {
        id: randomUUID(),
        userId: user.id,
        tokenHash: digestToken(token),
        expiresAt: new Date(Date.now() + 3600_000),
        user,
      };
      sessions.set(session.id, session);
      return { token, session };
    },
    session: {
      findUnique: async ({ where, include }) => {
        for (const s of sessions.values()) {
          if ((where.id && s.id === where.id) || (where.tokenHash && s.tokenHash === where.tokenHash)) {
            return include?.user ? { ...s, user: users.get(s.userId) } : { ...s };
          }
        }
        return null;
      },
      delete: async ({ where }) => sessions.delete(where.id),
    },
    $transaction: async () => { throw new Error('skip db'); },
  };
}

function connect(url, options) {
  return new Promise((resolve, reject) => {
    const sock = createClient(url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      ...options,
    });
    let identityPayload = null;
    sock.once(EVENTS.AUTH_IDENTITY, (data) => {
      identityPayload = data;
    });
    sock.once('connect', () => {
      sock.waitForIdentity = () => identityPayload
        ? Promise.resolve(identityPayload)
        : new Promise((res) => sock.once(EVENTS.AUTH_IDENTITY, res));
      resolve(sock);
    });
    sock.once('connect_error', reject);
  });
}

function once(socket, event) {
  return new Promise((resolve) => socket.once(event, resolve));
}

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

test('E2E Socket.IO: disconnect, reconnect mid-match, opponent move while away, grace timeout forfeit, chat, and security', async () => {
  const prisma = createMockPrisma();
  const alice = prisma.addUser('alice', 'Alice Pro');
  const { token: aliceToken } = prisma.addSession(alice);

  const httpServer = createServer();
  const io = attachSocketServer(httpServer, {
    prisma,
    config: { nodeEnv: 'test', frontendUrl: 'http://localhost:5173', cookieSameSite: 'lax', cookieSecure: false },
    reconnectGraceMs: 250,
    roomIdleTtlMs: 5000,
  });

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${httpServer.address().port}`;

  try {
    // Host (registered Alice) vs Guest (issued guestToken)
    const host = await connect(url, { extraHeaders: { cookie: `draughts_session=${aliceToken}` } });
    const guest = await connect(url, { auth: { mode: 'guest' } });
    const guestIdentity = (await guest.waitForIdentity()).identity;

    const created = await emitAck(host, EVENTS.ROOM_CREATE, {
      requestId: 'create-1', game: 'chess', roomCode: 'RCV001',
    });
    assert.equal(created.ok, true);
    assert.equal(created.room.players.white.identity.displayName, 'Alice Pro');

    const joined = await emitAck(guest, EVENTS.ROOM_JOIN, {
      requestId: 'join-1', roomCode: 'RCV001', game: 'chess',
    });
    assert.equal(joined.ok, true);
    assert.equal(joined.myColor, 'black');
    assert.equal(joined.room.players.black.identity.displayName, 'Guest');

    // Cross-room unauthorized intruder cannot move or read state
    const intruder = await connect(url, { auth: { mode: 'guest' } });
    const intruderMove = await emitAck(intruder, EVENTS.MATCH_MOVE, {
      requestId: 'int-1', matchId: 'fake', move: { from: 'e2', to: 'e4' },
    });
    assert.equal(intruderMove.ok, false);
    assert.equal(intruderMove.error.code, ERROR_CODES.NOT_IN_ROOM);

    // Ready & start
    await emitAck(host, EVENTS.LOBBY_READY, { requestId: 'r1', ready: true });
    await emitAck(guest, EVENTS.LOBBY_READY, { requestId: 'r2', ready: true });
    const started = await emitAck(host, EVENTS.MATCH_START, { requestId: 's1' });
    assert.equal(started.ok, true);
    const matchId = started.match.matchId;

    // Chat works and persists in room history for reconnect
    const chatDelivered = once(host, EVENTS.CHAT_MESSAGE);
    const chatAck = await emitAck(guest, EVENTS.CHAT_SEND, { requestId: 'ch-1', id: 'msg-1', text: 'Good luck!' });
    assert.equal(chatAck.ok, true);
    assert.equal((await chatDelivered).message.text, 'Good luck!');

    // Guest disconnects temporarily
    const hostSawDisconnect = once(host, EVENTS.PLAYER_DISCONNECTED);
    guest.disconnect();
    const discEvent = await hostSawDisconnect;
    assert.equal(discEvent.color, 'black');

    // Host makes a move WHILE guest is disconnected
    const hostMove = await emitAck(host, EVENTS.MATCH_MOVE, {
      requestId: 'hm-1', matchId, stateVersion: 1, move: { from: 'e2', to: 'e4' },
    });
    assert.equal(hostMove.ok, true);
    assert.equal(hostMove.match.stateVersion, 2);

    // Stranger CANNOT claim the disconnected guest's seat
    const hijack = await emitAck(intruder, EVENTS.ROOM_JOIN, {
      requestId: 'hijack-1', roomCode: 'RCV001', game: 'chess',
    });
    assert.equal(hijack.ok, false);
    assert.equal(hijack.error.code, ERROR_CODES.ROOM_FULL);

    // Guest reconnects with valid signed guestToken BEFORE grace expiry
    const hostSawReconnect = once(host, EVENTS.PLAYER_RECONNECTED);
    const guest2 = await connect(url, { auth: { mode: 'guest', guestToken: guestIdentity.guestToken } });
    const rejoined = await emitAck(guest2, EVENTS.ROOM_JOIN, {
      requestId: 'rejoin-1', roomCode: 'RCV001', game: 'chess',
    });
    assert.equal(rejoined.ok, true);
    assert.equal(rejoined.reconnected, true);
    assert.equal(rejoined.myColor, 'black');
    assert.equal(rejoined.match.stateVersion, 2); // synced host's move!
    assert.equal(rejoined.chat.length, 1); // synced chat history!
    assert.equal(rejoined.chat[0].text, 'Good luck!');
    assert.equal((await hostSawReconnect).color, 'black');

    // Guest plays their response after reconnect
    const guestMove = await emitAck(guest2, EVENTS.MATCH_MOVE, {
      requestId: 'gm-1', matchId, stateVersion: 2, move: { from: 'e7', to: 'e5' },
    });
    assert.equal(guestMove.ok, true);
    assert.equal(guestMove.match.stateVersion, 3);

    // Rate limiting works
    let limited = false;
    for (let i = 0; i < 40; i += 1) {
      const res = await emitAck(guest2, EVENTS.CHAT_SEND, { requestId: `rl-${i}`, id: `m-${i}`, text: 'spam' });
      if (!res.ok && res.error.code === ERROR_CODES.RATE_LIMITED) {
        limited = true;
        break;
      }
    }
    assert.equal(limited, true);

    // Disconnect exceeding grace timeout forfeits the match
    const matchEnded = once(host, EVENTS.MATCH_ENDED);
    guest2.disconnect();
    const forfeit = await matchEnded;
    assert.equal(forfeit.reason, 'disconnect');
    assert.equal(forfeit.match.winner, 'white');

    host.close();
    intruder.close();
  } finally {
    await new Promise((resolve) => io.close(() => httpServer.close(resolve)));
  }
});

test('E2E Checkers room creation, joining, server membership and duplicate reconnect stay idempotent', async () => {
  const prisma = createMockPrisma();
  const httpServer = createServer();
  const io = attachSocketServer(httpServer, {
    prisma,
    config: { nodeEnv: 'test', frontendUrl: 'http://localhost:5173', cookieSameSite: 'lax', cookieSecure: false },
    reconnectGraceMs: 2000,
    roomIdleTtlMs: 5000,
  });

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${httpServer.address().port}`;
  let host;
  let guest;
  let resumedGuest;

  try {
    host = await connect(url, { auth: { mode: 'guest' } });
    guest = await connect(url, { auth: { mode: 'guest' } });
    const guestIdentity = (await guest.waitForIdentity()).identity;

    const created = await emitAck(host, EVENTS.ROOM_CREATE, {
      requestId: 'checkers-create',
      game: 'checkers',
      roomCode: 'CHK001',
    });
    assert.equal(created.ok, true);
    assert.equal(created.room.code, 'CHK001');
    assert.equal(created.myColor, 'white');
    assert.equal(created.room.players.white.connected, true);
    assert.equal(created.room.players.black, null);

    const duplicateCreate = await emitAck(host, EVENTS.ROOM_CREATE, {
      requestId: 'checkers-create-again',
      game: 'checkers',
      roomCode: 'CHK001',
    });
    assert.equal(duplicateCreate.ok, true);
    assert.equal(duplicateCreate.room.code, created.room.code);
    assert.equal(io.roomManager.getStats().rooms, 1);
    assert.equal(io.roomManager.getStats().mappedSockets, 1);

    const hostSawGuest = once(host, EVENTS.ROOM_STATE);
    const joined = await emitAck(guest, EVENTS.ROOM_JOIN, {
      requestId: 'checkers-join',
      game: 'checkers',
      roomCode: created.room.code,
    });
    const roomUpdate = await hostSawGuest;
    assert.equal(joined.ok, true);
    assert.equal(joined.room.code, created.room.code);
    assert.equal(joined.myColor, 'black');
    assert.equal(roomUpdate.room.players.white.connected, true);
    assert.equal(roomUpdate.room.players.black.connected, true);
    assert.equal(io.roomManager.getStats().mappedSockets, 2);

    const duplicateJoin = await emitAck(guest, EVENTS.ROOM_JOIN, {
      requestId: 'checkers-join-again',
      game: 'checkers',
      roomCode: created.room.code,
    });
    assert.equal(duplicateJoin.ok, true);
    assert.equal(duplicateJoin.reconnected, true);
    assert.equal(duplicateJoin.room.code, created.room.code);
    assert.equal(io.roomManager.getStats().rooms, 1);
    assert.equal(io.roomManager.getStats().mappedSockets, 2);

    const hostSawResume = once(host, EVENTS.PLAYER_RECONNECTED);
    resumedGuest = await connect(url, {
      auth: { mode: 'guest', guestToken: guestIdentity.guestToken },
    });
    const resumed = await emitAck(resumedGuest, EVENTS.ROOM_JOIN, {
      requestId: 'checkers-rejoin',
      game: 'checkers',
      roomCode: created.room.code,
    });
    assert.equal(resumed.ok, true);
    assert.equal(resumed.reconnected, true);
    assert.equal(resumed.myColor, 'black');
    assert.equal((await hostSawResume).roomCode, created.room.code);
    assert.equal(io.roomManager.getStats().rooms, 1);
    assert.equal(io.roomManager.getStats().mappedSockets, 2);

    const serverRoom = io.roomManager.getRoom(created.room.code);
    assert.equal(serverRoom.slots.white.identity.kind, 'guest');
    assert.equal(serverRoom.slots.black.identity.id, guestIdentity.id);
    assert.equal(serverRoom.slots.black.socketId, resumedGuest.id);
  } finally {
    host?.close();
    guest?.close();
    resumedGuest?.close();
    await new Promise((resolve) => io.close(() => httpServer.close(resolve)));
  }
});

test('E2E frontend room session performs Checkers create, join, ready, start and authoritative moves', async () => {
  const prisma = createMockPrisma();
  const registeredHost = prisma.addUser('socket_room_host', 'Socket Host');
  const { token: hostSessionToken } = prisma.addSession(registeredHost);
  const httpServer = createServer();
  const io = attachSocketServer(httpServer, {
    prisma,
    config: { nodeEnv: 'test', frontendUrl: 'http://localhost:5173', cookieSameSite: 'lax', cookieSecure: false },
  });
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${httpServer.address().port}`;
  const makeService = (sessionToken = null) => new DraughtsSocketService({
    url,
    ioFactory: (target, options) => createClient(target, {
      ...options,
      ...(sessionToken ? { extraHeaders: { cookie: `draughts_session=${sessionToken}` } } : {}),
      forceNew: true,
      reconnection: false,
      transports: ['websocket'],
    }),
  });
  const hostService = makeService(hostSessionToken);
  const guestService = makeService();
  const priorWindow = globalThis.window;
  const hostMatchVersions = [];
  const makeHostSession = (onJoined) => new SocketRoomSession({
    game: 'checkers',
    mode: 'create',
    roomCode: 'CKR002',
    service: hostService,
    onJoined,
    onMatchState: (match) => {
      if (match) hostMatchVersions.push(match.stateVersion);
      if (match?.stateVersion >= 3) resolveHostGuestMove(match);
    },
    onMatchEnded: (match) => resolveHostMatchEnd(match),
  });
  const guestMatchVersions = [];
  let host;
  let resolveHostJoined;
  let resolveGuestJoined;
  let resolveGuestRejoined;
  let resolveGuestMove;
  let resolveHostGuestMove;
  let resolveHostMatchEnd;
  const hostJoined = new Promise((resolve) => { resolveHostJoined = resolve; });
  const guestJoined = new Promise((resolve) => { resolveGuestJoined = resolve; });
  const guestRejoined = new Promise((resolve) => { resolveGuestRejoined = resolve; });
  const guestSawMove = new Promise((resolve) => { resolveGuestMove = resolve; });
  const hostSawGuestMove = new Promise((resolve) => { resolveHostGuestMove = resolve; });
  const hostSawMatchEnd = new Promise((resolve) => { resolveHostMatchEnd = resolve; });
  const guest = new SocketRoomSession({
    game: 'checkers',
    mode: 'join',
    roomCode: 'CKR002',
    service: guestService,
    onJoined: (response) => {
      if (!resolveGuestJoined) return;
      resolveGuestJoined(response);
      resolveGuestJoined = null;
    },
    onMatchStarted: (match) => {
      if (match) guestMatchVersions.push(match.stateVersion);
    },
    onMatchState: (match) => {
      if (!match) return;
      guestMatchVersions.push(match.stateVersion);
      if (match.stateVersion >= 2) resolveGuestMove(match);
    },
  });

  try {
    const storage = new Map();
    globalThis.window = {
      sessionStorage: {
        getItem: (key) => storage.get(key) || null,
        setItem: (key, value) => storage.set(key, String(value)),
        removeItem: (key) => storage.delete(key),
      },
    };
    hostService.connect({ mode: 'registered' });
    guestService.connect({ mode: 'guest' });
    host = makeHostSession(resolveHostJoined);
    host.start();
    await hostJoined;
    host.stop();
    let resolveHostReplay;
    const hostReplayed = new Promise((resolve) => { resolveHostReplay = resolve; });
    host = makeHostSession(resolveHostReplay);
    host.start();
    const hostRoom = await hostReplayed;
    assert.equal(hostRoom.reconnected, true);
    guest.start();
    const guestRoom = await guestJoined;

    assert.equal(hostRoom.room.code, guestRoom.room.code);
    assert.equal(hostRoom.myColor, 'white');
    assert.equal(guestRoom.myColor, 'black');
    assert.equal(hostService.getStatus().identity.kind, 'registered');
    assert.equal(guestService.getStatus().identity.kind, 'guest');
    assert.notEqual(hostService.getStatus().identity.id, guestService.getStatus().identity.id);
    assert.equal(io.roomManager.getStats().rooms, 1);
    assert.equal(io.roomManager.getStats().mappedSockets, 2);

    const duplicateCreate = await host.request(SOCKET_EVENTS.ROOM_CREATE, {
      game: 'checkers',
      roomCode: 'CKR002',
    });
    assert.equal(duplicateCreate.ok, true);
    assert.equal(duplicateCreate.room.code, hostRoom.room.code);
    assert.equal(io.roomManager.getStats().mappedSockets, 2);

    assert.equal((await host.request(SOCKET_EVENTS.LOBBY_READY, { ready: true })).ok, true);
    assert.equal((await guest.request(SOCKET_EVENTS.LOBBY_READY, { ready: true })).ok, true);
    const started = await host.request(SOCKET_EVENTS.MATCH_START);
    assert.equal(started.ok, true);
    assert.equal(started.match.status, 'playing');
    assert.equal(started.match.stateVersion, 1);

    const firstMove = await host.request(SOCKET_EVENTS.MATCH_MOVE, {
      matchId: started.match.matchId,
      stateVersion: 1,
      move: { from: { row: 5, col: 0 }, to: { row: 4, col: 1 } },
    });
    assert.equal(firstMove.ok, true);
    assert.equal(firstMove.match.stateVersion, 2);
    const guestState = await guestSawMove;
    assert.deepEqual(guestState.state.board, firstMove.match.state.board);
    assert.equal(guestState.state.activeTurn, 'black');
    assert.ok(guestMatchVersions.includes(1));
    assert.ok(guestMatchVersions.includes(2));

    guest.callbacks.onJoined = (response) => resolveGuestRejoined(response);
    guestService.disconnect();
    guestService.connect({ mode: 'guest' });
    const resumedRoom = await guestRejoined;
    assert.equal(resumedRoom.reconnected, true);
    assert.equal(resumedRoom.myColor, 'black');
    assert.equal(resumedRoom.match.stateVersion, 2);
    assert.equal(io.roomManager.getStats().mappedSockets, 2);

    const illegalMove = await guest.request(SOCKET_EVENTS.MATCH_MOVE, {
      matchId: started.match.matchId,
      stateVersion: 2,
      move: { from: { row: 2, col: 1 }, to: { row: 5, col: 4 } },
    });
    assert.equal(illegalMove.ok, false);
    assert.equal(illegalMove.error.match.stateVersion, 2);

    const secondMove = await guest.request(SOCKET_EVENTS.MATCH_MOVE, {
      matchId: started.match.matchId,
      stateVersion: 2,
      move: { from: { row: 2, col: 1 }, to: { row: 3, col: 0 } },
    });
    assert.equal(secondMove.ok, true);
    assert.equal(secondMove.match.stateVersion, 3);
    const hostState = await hostSawGuestMove;
    assert.deepEqual(hostState.state.board, secondMove.match.state.board);
    assert.equal(hostState.state.activeTurn, 'white');
    assert.ok(hostMatchVersions.includes(2));
    assert.ok(hostMatchVersions.includes(3));

    const resigned = await guest.request(SOCKET_EVENTS.MATCH_RESIGN, {
      matchId: started.match.matchId,
    });
    assert.equal(resigned.ok, true);
    assert.equal(resigned.match.status, 'ended');
    const finalState = await hostSawMatchEnd;
    assert.equal(finalState.endReason, 'resignation');
    assert.equal(finalState.winner, 'white');
  } finally {
    host?.stop();
    guest.stop();
    hostService.disconnect();
    guestService.disconnect();
    await new Promise((resolve) => io.close(() => httpServer.close(resolve)));
    if (typeof priorWindow !== 'undefined') globalThis.window = priorWindow;
    else delete globalThis.window;
  }
});

test('E2E frontend room session performs Chess lifecycle, reconnect, authoritative moves, checkmate, rematch and resignation', async () => {
  const prisma = createMockPrisma();
  const registeredHost = prisma.addUser('chess_socket_host', 'Chess Host');
  const { token: hostSessionToken } = prisma.addSession(registeredHost);
  const httpServer = createServer();
  const io = attachSocketServer(httpServer, {
    prisma,
    config: { nodeEnv: 'test', frontendUrl: 'http://localhost:5174', cookieSameSite: 'lax', cookieSecure: false },
    reconnectGraceMs: 3000,
    roomIdleTtlMs: 5000,
  });
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${httpServer.address().port}`;
  const makeService = (sessionToken = null) => new DraughtsSocketService({
    url,
    ioFactory: (target, options) => createClient(target, {
      ...options,
      ...(sessionToken ? { extraHeaders: { cookie: `draughts_session=${sessionToken}` } } : {}),
      forceNew: true,
      reconnection: false,
      transports: ['websocket'],
    }),
  });
  const hostService = makeService(hostSessionToken);
  const guestService = makeService();
  const priorWindow = globalThis.window;
  const hostMatches = createMatchCollector();
  const guestMatches = createMatchCollector();
  const guestSocial = createMatchCollector();
  const guestResets = createMatchCollector();
  const hostPlayers = createMatchCollector();
  let hostSession;
  let guestSession;

  try {
    const guestTokens = new Map();
    globalThis.window = {
      sessionStorage: {
        getItem: key => guestTokens.get(key) || null,
        setItem: (key, value) => guestTokens.set(key, String(value)),
        removeItem: key => guestTokens.delete(key),
      },
    };

    hostService.connect({ mode: 'registered' });
    guestService.connect({ mode: 'guest' });

    let resolveHostJoined;
    let resolveGuestJoined;
    const hostJoined = new Promise(resolve => { resolveHostJoined = resolve; });
    const guestJoined = new Promise(resolve => { resolveGuestJoined = resolve; });
    hostSession = new SocketRoomSession({
      game: 'chess',
      mode: 'create',
      roomCode: 'CHS001',
      service: hostService,
      onJoined: resolveHostJoined,
      onMatchStarted: match => hostMatches.publish(match),
      onMatchState: match => hostMatches.publish(match),
      onMatchEnded: match => hostMatches.publish(match),
      onPlayer: event => hostPlayers.publish(event),
    });
    guestSession = new SocketRoomSession({
      game: 'chess',
      mode: 'join',
      roomCode: 'CHS001',
      service: guestService,
      onJoined: resolveGuestJoined,
      onMatchStarted: match => guestMatches.publish(match),
      onMatchState: match => guestMatches.publish(match),
      onMatchEnded: match => guestMatches.publish(match),
      onMatchReset: room => guestResets.publish(room),
    });
    hostSession.start();
    guestSession.start();

    const [hostRoom, guestRoom] = await Promise.all([hostJoined, guestJoined]);
    assert.equal(hostRoom.room.code, guestRoom.room.code);
    assert.equal(hostRoom.myColor, 'white');
    assert.equal(guestRoom.myColor, 'black');
    assert.equal(hostRoom.room.players.white.identity.displayName, 'Chess Host');
    assert.equal(guestRoom.room.players.black.identity.kind, 'guest');
    assert.equal(guestRoom.room.players.black.identity.displayName, 'Guest');
    assert.equal(hostService.getStatus().identity.kind, 'registered');
    assert.equal(guestService.getStatus().identity.kind, 'guest');
    assert.equal(hostRoom.room.players.white.identity.username, 'chess_socket_host');
    assert.equal(io.roomManager.getStats().rooms, 1);
    assert.equal(io.roomManager.getStats().mappedSockets, 2);

    const duplicateCreate = await hostSession.request(SOCKET_EVENTS.ROOM_CREATE, {
      game: 'chess',
      roomCode: 'CHS001',
    });
    assert.equal(duplicateCreate.ok, true);
    assert.equal(io.roomManager.getStats().rooms, 1);
    assert.equal(io.roomManager.getStats().mappedSockets, 2);

    assert.equal((await hostSession.request(SOCKET_EVENTS.LOBBY_READY, { ready: true })).ok, true);
    assert.equal((await guestSession.request(SOCKET_EVENTS.LOBBY_READY, { ready: true })).ok, true);
    const started = await hostSession.request(SOCKET_EVENTS.MATCH_START);
    assert.equal(started.ok, true);
    assert.equal(started.match.game, 'chess');
    assert.equal(started.match.status, 'playing');
    assert.equal(started.match.stateVersion, 1);
    const matchId = started.match.matchId;
    await Promise.all([
      hostMatches.wait(match => match.matchId === matchId && match.stateVersion === 1),
      guestMatches.wait(match => match.matchId === matchId && match.stateVersion === 1),
    ]);

    const invalidMove = await hostSession.request(SOCKET_EVENTS.MATCH_MOVE, {
      matchId,
      stateVersion: 1,
      move: { from: 'e2', to: 'e5' },
    });
    assert.equal(invalidMove.ok, false);
    assert.equal(invalidMove.error.code, ERROR_CODES.ILLEGAL_MOVE);

    const whiteMovePayload = {
      matchId,
      stateVersion: 1,
      move: { from: 'f2', to: 'f3' },
    };
    const whiteMove = await hostService.request(SOCKET_EVENTS.MATCH_MOVE, whiteMovePayload, {
      requestId: 'chess-white-f3',
    });
    assert.equal(whiteMove.ok, true);
    assert.equal(whiteMove.match.stateVersion, 2);
    const duplicateWhiteMove = await hostService.request(SOCKET_EVENTS.MATCH_MOVE, whiteMovePayload, {
      requestId: 'chess-white-f3',
    });
    assert.equal(duplicateWhiteMove.ok, true);
    assert.equal(duplicateWhiteMove.duplicate, true);
    assert.equal(duplicateWhiteMove.match.stateVersion, 2);
    const blackSawWhite = await guestMatches.wait(match =>
      match.matchId === matchId && match.stateVersion === 2);
    assert.equal(blackSawWhite.state.turn, 'black');

    const blackMove = await guestSession.request(SOCKET_EVENTS.MATCH_MOVE, {
      matchId,
      stateVersion: 2,
      move: { from: 'e7', to: 'e5' },
    });
    assert.equal(blackMove.ok, true);
    assert.equal(blackMove.match.stateVersion, 3);
    await hostMatches.wait(match => match.matchId === matchId && match.stateVersion === 3);

    const hostSawDisconnect = hostPlayers.wait(event => event === SOCKET_EVENTS.PLAYER_DISCONNECTED);
    guestService.disconnect();
    await hostSawDisconnect;
    const whiteMoveWhileGuestAway = await hostSession.request(SOCKET_EVENTS.MATCH_MOVE, {
      matchId,
      stateVersion: 3,
      move: { from: 'g2', to: 'g4' },
    });
    assert.equal(whiteMoveWhileGuestAway.ok, true);
    assert.equal(whiteMoveWhileGuestAway.match.stateVersion, 4);
    await hostMatches.wait(match => match.matchId === matchId && match.stateVersion === 4);

    let resolveGuestRejoined;
    const guestRejoined = new Promise(resolve => { resolveGuestRejoined = resolve; });
    guestSession.callbacks.onJoined = resolveGuestRejoined;
    guestService.connect({ mode: 'guest' });
    const resumed = await guestRejoined;
    assert.equal(resumed.reconnected, true);
    assert.equal(resumed.myColor, 'black');
    assert.equal(resumed.match.stateVersion, 4);
    const restoredGuest = await guestMatches.wait(match =>
      match.matchId === matchId && match.stateVersion === 4);
    const restoredMatch = new ChessMatch();
    restoredMatch.restore(restoredGuest.state);
    assert.equal(restoredMatch.snapshot().fen, whiteMoveWhileGuestAway.match.state.fen);
    assert.equal(io.roomManager.getStats().mappedSockets, 2);

    const checkmate = await guestSession.request(SOCKET_EVENTS.MATCH_MOVE, {
      matchId,
      stateVersion: 4,
      move: { from: 'd8', to: 'h4' },
    });
    assert.equal(checkmate.ok, true);
    assert.equal(checkmate.match.status, 'ended');
    assert.equal(checkmate.match.state.status.isCheck, true);
    assert.equal(checkmate.match.state.status.isCheckmate, true);
    assert.equal(checkmate.match.endReason, 'checkmate');
    const hostSawMate = await hostMatches.wait(match =>
      match.matchId === matchId && match.stateVersion === 5);
    const restoredHost = new ChessMatch();
    restoredHost.restore(hostSawMate.state);
    assert.equal(restoredHost.snapshot().status.isCheckmate, true);

    const rematchId = 'chess-rematch-offer';
    guestSession.callbacks.onSocial = event => guestSocial.publish(event);
    const offerPromise = guestSocial.wait(event => event.id === rematchId);
    assert.equal((await hostSession.request(SOCKET_EVENTS.MATCH_SOCIAL, {
      matchId,
      action: 'request',
      kind: 'rematch',
      id: rematchId,
    })).ok, true);
    assert.equal((await offerPromise).action, 'request');
    const resetPromise = guestResets.wait(room => room?.code === 'CHS001');
    assert.equal((await guestSession.request(SOCKET_EVENTS.MATCH_SOCIAL, {
      matchId,
      action: 'accept',
      kind: 'rematch',
      id: rematchId,
    })).ok, true);
    await resetPromise;
    assert.equal(io.roomManager.getRoom('CHS001').status, 'waiting');

    assert.equal((await hostSession.request(SOCKET_EVENTS.LOBBY_READY, { ready: true })).ok, true);
    assert.equal((await guestSession.request(SOCKET_EVENTS.LOBBY_READY, { ready: true })).ok, true);
    const restarted = await hostSession.request(SOCKET_EVENTS.MATCH_START);
    assert.equal(restarted.ok, true);
    assert.notEqual(restarted.match.matchId, matchId);
    const resigned = await guestSession.request(SOCKET_EVENTS.MATCH_RESIGN, {
      matchId: restarted.match.matchId,
    });
    assert.equal(resigned.ok, true);
    assert.equal(resigned.match.status, 'ended');
    assert.equal(resigned.match.endReason, 'resignation');
    assert.equal(resigned.match.winner, 'white');
  } finally {
    hostSession?.stop();
    guestSession?.stop();
    hostService.disconnect();
    guestService.disconnect();
    await new Promise((resolve) => io.close(() => httpServer.close(resolve)));
    if (typeof priorWindow !== 'undefined') globalThis.window = priorWindow;
    else delete globalThis.window;
  }
});

function createMatchCollector() {
  const values = [];
  const waiters = [];
  return {
    publish(value) {
      if (value === undefined || value === null) return;
      values.push(value);
      for (let index = waiters.length - 1; index >= 0; index -= 1) {
        const waiter = waiters[index];
        if (!waiter.predicate(value)) continue;
        clearTimeout(waiter.timer);
        waiters.splice(index, 1);
        waiter.resolve(value);
      }
    },
    wait(predicate, timeoutMs = 5000) {
      const previous = [...values].reverse().find(predicate);
      if (previous !== undefined) return Promise.resolve(previous);
      return new Promise((resolve, reject) => {
        const waiter = { predicate, resolve, timer: null };
        waiter.timer = setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index >= 0) waiters.splice(index, 1);
          reject(new Error('Timed out waiting for a Socket.IO match event.'));
        }, timeoutMs);
        waiters.push(waiter);
      });
    },
  };
}
