import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, validateSettings, updateSettings, getSettings, SETTINGS_KEY } from '../src/platform/settings/settingsStore.js';
import { messages, translate, displayLabel } from '../src/platform/i18n/i18n.js';
import { AudioManager } from '../src/platform/audio/audioEngine.js';

test('settings validate types, ranges and unsupported languages', () => {
  assert.deepEqual(validateSettings(null), defaultSettings);
  const result = validateSettings({ language: 'unknown', musicEnabled: 'yes', gameVolume: -2,
    musicVolume: 9, notificationsVolume: NaN, masterEnabled: false });
  assert.equal(result.language, 'en');
  assert.equal(result.musicEnabled, false);
  assert.equal(result.gameVolume, 0);
  assert.equal(result.musicVolume, 1);
  assert.equal(result.notificationsVolume, defaultSettings.notificationsVolume);
  assert.equal(result.masterEnabled, false);
});

test('settings persist and recover from invalid storage', async () => {
  const values = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  } });
  try {
    updateSettings({ language: 'uz', gameEnabled: false, musicVolume: .2, notificationsVolume: .8 });
    assert.equal(JSON.parse(values.get(SETTINGS_KEY)).language, 'uz');
    const reloaded = await import('../src/platform/settings/settingsStore.js?reload');
    assert.deepEqual(reloaded.getSettings(), getSettings());
    values.set(SETTINGS_KEY, '{invalid');
    const recovered = await import('../src/platform/settings/settingsStore.js?invalid');
    assert.deepEqual(recovered.getSettings(), defaultSettings);
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});

test('all supported catalogs have identical keys and interpolation parameters', () => {
  const keys = Object.keys(messages.en).sort();
  const variables = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  for (const [language, catalog] of Object.entries(messages)) {
    assert.deepEqual(Object.keys(catalog).sort(), keys, language);
    for (const key of keys) {
      assert.ok(catalog[key].trim(), language + ':' + key);
      assert.deepEqual(variables(catalog[key]), variables(messages.en[key]), language + ':' + key);
    }
    assert.notEqual(translate(language, 'settings'), '…');
  }
  assert.equal(displayLabel('es', 'Player 1\'s turn.'), 'Turno de Jugador 1.');
  assert.equal(displayLabel('ru', 'Connected — Joined room ABC123. Confirm Ready and wait for Host.'),
    'Подключено — вы вошли в комнату ABC123. Подтвердите готовность и ждите хоста.');
});

test('match prompts, guest controls and legacy connection messages are localized', () => {
  for (const language of Object.keys(messages)) {
    for (const key of ['continueGuest', 'signIn', 'signUp', 'flipBoard', 'leaveMatchQuestion',
      'stayInMatch', 'leaveMatch', 'roomMissing']) {
      assert.ok(translate(language, key));
      assert.notEqual(translate(language, key), '…');
    }
    assert.equal(displayLabel(language, 'Комната уже занята другим игроком.'),
      translate(language, 'roomBusy'));
    assert.ok(translate(language, 'profileFor', { name: 'Alex' }).includes('Alex'));
  }
});

test('audio channels apply immediately and music does not restart for unrelated changes', () => {
  const created = [];
  const manager = new AudioManager(url => {
    const audio = { url, volume: 1, paused: true, plays: 0, currentTime: 0,
      play() { this.plays++; this.paused = false; this.onplaying?.(); return Promise.resolve(); },
      pause() { this.paused = true; this.onpause?.(); },
      removeAttribute() {}, load() {} };
    created.push(audio);
    return audio;
  });
  let settings = { ...defaultSettings, musicEnabled: true, musicVolume: .4, masterVolume: .5 };
  manager.applySettings(settings);
  const music = created[0];
  assert.equal(music.volume, .2);
  manager.applySettings({ ...settings, language: 'es' });
  assert.equal(music.plays, 1);
  manager.play('checkers.move');
  manager.play('message');
  const game = created[1], notification = created[2];
  assert.equal(game.volume, .275);
  assert.equal(notification.volume, .275);
  settings = { ...settings, gameEnabled: false, notificationsVolume: .2 };
  manager.applySettings(settings);
  assert.equal(game.paused, true);
  assert.equal(notification.volume, .1);
  assert.equal(notification.paused, false);
  manager.applySettings({ ...settings, notificationsEnabled: false, musicEnabled: false });
  assert.equal(notification.paused, true);
  assert.equal(music.paused, true);
  manager.dispose();
});
