import test from 'node:test';
import assert from 'node:assert/strict';
import { DraughtsSocketService } from '../src/services/socketService.js';
import { SOCKET_EVENTS } from '../src/services/socketEvents.js';

class FakeSocket {
  constructor(onConnect = () => {}) {
    this.connected = false;
    this.id = 'socket-test';
    this.onConnect = onConnect;
    this.handlers = new Map();
    this.sent = [];
    this.ioHandlers = new Map();
    this.io = {
      on: (event, handler) => this.ioHandlers.set(event, handler),
      off: (event, handler) => {
        if (this.ioHandlers.get(event) === handler) this.ioHandlers.delete(event);
      },
    };
  }

  on(event, handler) {
    const handlers = this.handlers.get(event) || new Set();
    handlers.add(handler);
    this.handlers.set(event, handlers);
  }

  off(event, handler) {
    this.handlers.get(event)?.delete(handler);
  }

  trigger(event, payload) {
    for (const handler of [...(this.handlers.get(event) || [])]) handler(payload);
  }

  emit(event, payload, callback) {
    this.sent.push({ event, payload });
    if (callback) callback({ ok: true, payload });
  }

  connect() {
    this.connected = true;
    this.trigger('connect');
    this.onConnect();
  }

  disconnect() {
    this.connected = false;
    this.trigger('disconnect', 'io client disconnect');
  }
}

test('one connection is reused per auth mode and listeners can be removed', () => {
  const sockets = [];
  const service = new DraughtsSocketService({
    url: 'http://localhost:5000',
    ioFactory: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
  });
  let roomUpdates = 0;
  const off = service.on(SOCKET_EVENTS.ROOM_STATE, () => { roomUpdates += 1; });

  const first = service.connect({ mode: 'guest' });
  assert.equal(service.connect({ mode: 'guest' }), first);
  assert.equal(sockets.length, 1);
  assert.equal(first.connected, true);
  first.trigger(SOCKET_EVENTS.ROOM_STATE, {});
  assert.equal(roomUpdates, 1);

  off();
  first.trigger(SOCKET_EVENTS.ROOM_STATE, {});
  assert.equal(roomUpdates, 1);

  const registered = service.connect({ mode: 'registered' });
  assert.notEqual(registered, first);
  assert.equal(sockets.length, 2);
  assert.equal(first.connected, false);
  service.disconnect();
  assert.equal(registered.connected, false);
  assert.equal(service.getStatus().status, 'idle');
});

test('transport disconnect reports reconnecting and requests return protocol acknowledgements', async () => {
  const socket = new FakeSocket();
  const service = new DraughtsSocketService({
    url: 'http://localhost:5000',
    ioFactory: () => socket,
  });
  const statuses = [];
  service.onStatusChange(({ status }) => statuses.push(status));

  service.connect({ mode: 'guest' });
  socket.trigger('disconnect', 'transport close');
  assert.equal(service.getStatus().status, 'reconnecting');

  socket.connect();
  const response = await service.request('room:test', { value: 1 });
  assert.equal(response.ok, true);
  assert.equal(response.payload.value, 1);
  assert.deepEqual(statuses.slice(0, 3), ['connecting', 'connected', 'reconnecting']);
  service.disconnect();
});

test('server guest identity is received before room entry even when delivered during connect', () => {
  let socket;
  let receivedIdentity = null;
  const identity = {
    kind: 'guest',
    id: 'guest_00000000-0000-4000-8000-000000000001',
    guestToken: 'server-issued-guest-token',
  };
  const service = new DraughtsSocketService({
    url: 'http://localhost:5000',
    ioFactory: (_url, options) => {
      socket = new FakeSocket(() => socket.trigger(SOCKET_EVENTS.AUTH_IDENTITY, { identity }));
      if (options.autoConnect) socket.connect();
      return socket;
    },
  });
  service.on(SOCKET_EVENTS.AUTH_IDENTITY, payload => { receivedIdentity = payload.identity; });

  service.connect({ mode: 'guest' });

  assert.deepEqual(receivedIdentity, identity);
  service.disconnect();
});

test('default socket URL remains available outside the Vite browser runtime', () => {
  let targetUrl = null;
  const socket = new FakeSocket();
  const service = new DraughtsSocketService({
    ioFactory: (url) => {
      targetUrl = url;
      return socket;
    },
  });

  service.connect({ mode: 'guest' });

  assert.equal(targetUrl, 'http://localhost:5000');
  service.disconnect();
});
