import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { AudioManager, SOUND_URLS } from '../src/platform/audio/audioEngine.js';
import { MUSIC_TRACKS, createMusicController } from '../src/platform/audio/musicController.js';

function fakeAudio(url) {
  return {
    url, volume: 1, muted: false, paused: true, currentTime: 0,
    play() { this.paused = false; this.onplaying?.(); return Promise.resolve(); },
    pause() { this.paused = true; this.onpause?.(); },
    removeAttribute() { this.released = true; },
    load() {},
  };
}

test('all configured audio assets exist locally', async () => {
  for (const url of new Set([...Object.values(SOUND_URLS), ...MUSIC_TRACKS.map(track => track.url)])) {
    await access(new URL('../public' + url, import.meta.url));
  }
});

test('music starts on request, loops, switches without overlap and respects mute', async () => {
  const instances = [];
  const music = createMusicController(url => {
    const audio = fakeAudio(url);
    instances.push(audio);
    return audio;
  });
  assert.equal(instances.length, 0);
  music.play();
  assert.equal(instances[0].loop, true);
  assert.equal(music.getSnapshot().playing, 0);
  music.select(1);
  assert.equal(instances[0].paused, true);
  assert.equal(instances[0].released, true);
  assert.equal(music.getSnapshot().playing, 1);
  music.setVolume(0.2);
  music.setMuted(true);
  assert.equal(instances[1].volume, 0.2);
  assert.equal(instances[1].muted, true);
  music.pause();
  music.select(2);
  assert.equal(instances.length, 2);
  assert.equal(music.getSnapshot().playing, null);
  music.dispose();
  await Promise.resolve();
});

test('effects reuse audio and global mute stops effects', () => {
  const instances = [];
  const manager = new AudioManager(url => {
    const audio = fakeAudio(url);
    instances.push(audio);
    return audio;
  });
  manager.play('checkers.capture');
  manager.play('chess.capture');
  assert.notEqual(instances[0].url, instances[1].url);
  manager.play('checkers.capture');
  assert.equal(instances.length, 2);
  manager.setMuted(true);
  assert.ok(instances.every(audio => audio.paused));
  manager.play('click');
  assert.equal(instances.length, 2);
  manager.dispose();
});

test('rejected playback leaves music paused with a recoverable error', async () => {
  const music = createMusicController(url => ({
    ...fakeAudio(url),
    play: () => Promise.reject(new Error('Playback blocked')),
  }));
  music.play();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(music.getSnapshot().playing, null);
  assert.ok(music.getSnapshot().error);
  music.dispose();
});
