import { GAME_TYPES, SOCKET_EVENTS } from './socketEvents.js';
import { socketService } from './socketService.js';

const CLIENT_EVENTS = [
  SOCKET_EVENTS.ROOM_STATE,
  SOCKET_EVENTS.ROOM_CLOSED,
  SOCKET_EVENTS.MATCH_STARTED,
  SOCKET_EVENTS.MATCH_STATE,
  SOCKET_EVENTS.MATCH_ENDED,
  SOCKET_EVENTS.MATCH_RESET,
  SOCKET_EVENTS.MATCH_SOCIAL_EVENT,
  SOCKET_EVENTS.PLAYER_DISCONNECTED,
  SOCKET_EVENTS.PLAYER_RECONNECTED,
  SOCKET_EVENTS.PLAYER_LEFT,
  SOCKET_EVENTS.CHAT_MESSAGE,
  SOCKET_EVENTS.CHAT_TYPING_EVENT,
];
const pendingRoomLeaves = new WeakMap();

function cancelPendingRoomLeave(service, roomCode) {
  const pending = pendingRoomLeaves.get(service);
  const scheduled = pending?.get(roomCode);
  if (scheduled) {
    scheduled.cancelled = true;
    clearTimeout(scheduled.timer);
    pending.delete(roomCode);
  }
}

export class SocketRoomSession {
  constructor({
    game,
    mode,
    roomCode,
    minutes,
    service = socketService,
    onStatus = () => {},
    onJoined = () => {},
    onRoom = () => {},
    onMatchStarted = () => {},
    onMatchState = () => {},
    onMatchEnded = () => {},
    onMatchReset = () => {},
    onPlayer = () => {},
    onChat = () => {},
    onTyping = () => {},
    onSocial = () => {},
    onError = () => {},
  }) {
    this.game = game;
    this.mode = mode;
    this.roomCode = roomCode;
    this.minutes = minutes;
    this.service = service;
    this.callbacks = {
      onStatus,
      onJoined,
      onRoom,
      onMatchStarted,
      onMatchState,
      onMatchEnded,
      onMatchReset,
      onPlayer,
      onChat,
      onTyping,
      onSocial,
      onError,
    };
    this.active = false;
    this.myColor = null;
    this.enteredSocketId = null;
    this.enteringSocketId = null;
    this.enterPromise = null;
    this.unsubscribers = [];
  }

  start() {
    if (this.active) return this;
    cancelPendingRoomLeave(this.service, this.roomCode);
    this.active = true;
    this.unsubscribers.push(
      this.service.on('connect', ({ socketId }) => {
        this.callbacks.onStatus({ status: 'connected' });
        this._enterRoom(socketId);
      }),
      this.service.on('disconnect', ({ reason }) => {
        this.callbacks.onStatus({ status: 'reconnecting', reason });
      }),
      this.service.on('connect_error', (error) => {
        this.callbacks.onError(error);
      }),
      this.service.onStatusChange(({ status, error }) => {
        this.callbacks.onStatus({ status, error });
      }),
    );

    for (const event of CLIENT_EVENTS) {
      this.unsubscribers.push(
        this.service.on(event, (payload) => this._handleEvent(event, payload)),
      );
    }

    const status = this.service.getStatus();
    this.callbacks.onStatus(status);
    if (status.connected) this._enterRoom(this.service.getSocketId());
    return this;
  }

  stop({ leave = true } = {}) {
    if (!this.active) return;
    this.active = false;
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe();
    if (!leave || !this.roomCode || !this.service.isConnected()) return;

    let pending = pendingRoomLeaves.get(this.service);
    if (!pending) {
      pending = new Map();
      pendingRoomLeaves.set(this.service, pending);
    }
    const entering = this.enterPromise;
    const scheduled = { timer: null, cancelled: false };
    scheduled.timer = setTimeout(async () => {
      if (scheduled.cancelled) return;
      if (entering) await entering;
      if (scheduled.cancelled) return;
      if (pending.get(this.roomCode) === scheduled) pending.delete(this.roomCode);
      if (this.service.isConnected()) {
        await this.service.request(SOCKET_EVENTS.ROOM_LEAVE);
      }
    }, 0);
    pending.set(this.roomCode, scheduled);
  }

  async request(event, payload = {}) {
    if (!this.active) {
      return { ok: false, error: { code: 'SESSION_CLOSED', message: 'Room session is closed.' } };
    }
    const response = await this.service.request(event, payload);
    if (!response.ok && this.active) this.callbacks.onError(response.error || {});
    return response;
  }

  async _enterRoom(socketId) {
    if (!this.active || !socketId || this.enteredSocketId === socketId) return;
    if (this.enterPromise) {
      if (this.enteringSocketId === socketId) return this.enterPromise;
      await this.enterPromise;
      if (!this.active) return;
      return this._enterRoom(socketId);
    }

    this.enteringSocketId = socketId;
    this.enterPromise = (async () => {
      const creating = this.mode === 'create';
      const event = creating ? SOCKET_EVENTS.ROOM_CREATE : SOCKET_EVENTS.ROOM_JOIN;
      const payload = {
        game: this.game || GAME_TYPES.CHECKERS,
        roomCode: this.roomCode,
        ...(creating ? { minutes: this.minutes } : {}),
      };
      const response = await this.service.request(event, payload);
      if (!this.active) return;
      if (!response.ok) {
        this.callbacks.onError(response.error || {});
        return;
      }

      this.enteredSocketId = socketId;
      this.myColor = response.myColor;
      this.roomCode = response.room?.code || this.roomCode;
      this.callbacks.onJoined(response);
      if (response.room) this.callbacks.onRoom(response.room, this.myColor);
      if (response.match) {
        this.callbacks.onMatchState(response.match);
        if (response.match.status === 'ended') this.callbacks.onMatchEnded(response.match);
      }
    })();

    try {
      await this.enterPromise;
    } finally {
      this.enterPromise = null;
      this.enteringSocketId = null;
    }
  }

  _handleEvent(event, payload) {
    if (!this.active || !payload || typeof payload !== 'object') return;

    const eventRoomCode = payload.room?.code || payload.roomCode || payload.match?.roomCode;
    if (eventRoomCode && this.roomCode && eventRoomCode !== this.roomCode) return;

    switch (event) {
      case SOCKET_EVENTS.ROOM_STATE:
        if (payload.room) this.callbacks.onRoom(payload.room, this.myColor);
        break;
      case SOCKET_EVENTS.ROOM_CLOSED:
        this.callbacks.onError({
          code: 'ROOM_CLOSED',
          message: 'This room is no longer available.',
        });
        break;
      case SOCKET_EVENTS.MATCH_STARTED:
        this.callbacks.onMatchStarted(payload.match, payload.room);
        break;
      case SOCKET_EVENTS.MATCH_STATE:
        this.callbacks.onMatchState(payload.match);
        break;
      case SOCKET_EVENTS.MATCH_ENDED:
        this.callbacks.onMatchEnded(payload.match, payload.reason);
        break;
      case SOCKET_EVENTS.MATCH_RESET:
        this.callbacks.onMatchReset(payload.room);
        break;
      case SOCKET_EVENTS.MATCH_SOCIAL_EVENT:
        this.callbacks.onSocial(payload);
        break;
      case SOCKET_EVENTS.PLAYER_DISCONNECTED:
      case SOCKET_EVENTS.PLAYER_RECONNECTED:
      case SOCKET_EVENTS.PLAYER_LEFT:
        this.callbacks.onPlayer(event, payload);
        break;
      case SOCKET_EVENTS.CHAT_MESSAGE:
        this.callbacks.onChat(payload.message);
        break;
      case SOCKET_EVENTS.CHAT_TYPING_EVENT:
        this.callbacks.onTyping(payload);
        break;
      default:
        break;
    }
  }
}
