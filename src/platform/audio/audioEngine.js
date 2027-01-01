import { createMusicController } from './musicController.js';
import { getSettings, subscribeSettings } from '../settings/settingsStore.js';
import { createMusicFocus } from './musicFocus.js';

export const SOUND_URLS = Object.freeze({
  click: '/audio/sfx/ui/click1.ogg',
  menu: '/audio/sfx/ui/click2.ogg',
  modalOpen: '/audio/sfx/ui/click3.ogg',
  modalClose: '/audio/sfx/ui/mouserelease1.ogg',
  settings: '/audio/sfx/ui/click4.ogg',
  action: '/audio/sfx/ui/click5.ogg',
  mouse: '/audio/sfx/ui/mouseclick1.ogg',
  hover: '/audio/sfx/ui/rollover1.ogg',
  tab: '/audio/sfx/ui/switch35.ogg',
  'checkers.move': '/audio/sfx/ui/mouseclick1.ogg',
  'checkers.capture': '/audio/sounds/checker-capture.mp3',
  'chess.move': '/audio/sfx/ui/click2.ogg',
  'chess.capture': '/audio/sounds/chess-capture.wav',
  message: '/audio/notification/mixkit-message-pop-alert-2354.mp3',
  connected: '/audio/notification/mixkit-message-pop-alert-2354.mp3',
  disconnected: '/audio/notification/mixkit-message-pop-alert-2354.mp3',
  ready: '/audio/notification/mixkit-message-pop-alert-2354.mp3',
  started: '/audio/notification/mixkit-message-pop-alert-2354.mp3',
  over: '/audio/notification/mixkit-message-pop-alert-2354.mp3',
  drawOffer: '/audio/notification/mixkit-message-pop-alert-2354.mp3',
  drawAccepted: '/audio/notification/mixkit-message-pop-alert-2354.mp3',
  rematch: '/audio/notification/mixkit-message-pop-alert-2354.mp3',
});

const clamp = value => Math.max(0, Math.min(1, Number(value) || 0));
const notificationSounds = new Set(['message', 'connected', 'disconnected', 'ready', 'started',
  'over', 'drawOffer', 'drawAccepted', 'rematch']);

export class AudioManager {
  constructor(makeAudio = url => new Audio(url)) {
    this.makeAudio = makeAudio;
    this.effects = new Map();
    this.soundVolume = 0.55;
    this.muted = false;
    this.music = createMusicController(makeAudio);
    this.requestMusic = this.music.play;
    this.stopMusic = this.music.pause;
    this.lastEffect = null;
    this.listeners = new Set();
    this.settings = { muted: false, soundVolume: this.soundVolume };
    this.channels = { gameEnabled: true, gameVolume: 0.55, notificationsEnabled: true,
      notificationsVolume: 0.55, masterEnabled: true, masterVolume: 1 };
    this.activeByChannel = new Map();
  }

  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  getSnapshot = () => this.settings;
  publish() {
    this.settings = { muted: this.muted, soundVolume: this.soundVolume };
    this.listeners.forEach(listener => listener());
  }

  play(name) {
    const url = SOUND_URLS[name];
    const channel = notificationSounds.has(name) ? 'notifications' : 'game';
    const volume = this.channels[channel + 'Volume'] * this.channels.masterVolume;
    if (!url || this.muted || !this.channels.masterEnabled || !this.channels[channel + 'Enabled'] || !volume) return;
    const now = Date.now();
    if (this.lastEffect?.url === url && now - this.lastEffect.time < 80) return;
    this.lastEffect = { url, time: now };
    try {
      let audio = this.effects.get(url);
      if (!audio) {
        audio = this.makeAudio(url);
        this.effects.set(url, audio);
      }
      const active = this.activeByChannel.get(channel);
      if (active && active !== audio) active.pause();
      this.activeByChannel.set(channel, audio);
      audio.volume = volume;
      audio.currentTime = 0;
      const result = audio.play();
      result?.catch(() => {});
    } catch { /* Audio may be unavailable before a user gesture. */ }
  }

  applySettings(next) {
    const previous = this.channels;
    this.channels = next;
    for (const [channel, audio] of this.activeByChannel) {
      const volume = next[channel + 'Volume'] * next.masterVolume;
      if (!next.masterEnabled || !next[channel + 'Enabled'] || !volume) audio.pause();
      audio.volume = volume;
    }
    if (previous.masterVolume !== next.masterVolume || previous.musicVolume !== next.musicVolume) {
      this.music.setVolume(next.musicVolume * next.masterVolume);
    }
    this.music.setGlobalMuted(!next.masterEnabled || !next.musicEnabled);
    const wasEnabled = previous.masterEnabled && previous.musicEnabled;
    const enabled = next.masterEnabled && next.musicEnabled;
    if (enabled && !wasEnabled) this.requestMusic();
    if (!enabled && wasEnabled) this.stopMusic();
  }

  setSoundVolume(value) {
    this.soundVolume = clamp(value);
    for (const audio of this.effects.values()) audio.volume = this.soundVolume;
    this.publish();
  }

  setMuted(value) {
    this.muted = Boolean(value);
    if (this.muted) for (const audio of this.effects.values()) audio.pause();
    this.music.setGlobalMuted(this.muted);
    this.publish();
  }

  dispose() {
    for (const audio of this.effects.values()) {
      audio.pause();
      audio.removeAttribute?.('src');
      audio.load?.();
    }
    this.effects.clear();
    this.activeByChannel.clear();
    this.activeEffect = null;
    this.music.dispose();
    this.listeners.clear();
  }
}

// A single instance lives outside route components for the application lifetime.
export const audioManager = new AudioManager();
const musicFocus = createMusicFocus(audioManager.music);
audioManager.requestMusic = musicFocus.play;
audioManager.stopMusic = musicFocus.pause;
audioManager.applySettings(getSettings());
subscribeSettings(() => audioManager.applySettings(getSettings()));

