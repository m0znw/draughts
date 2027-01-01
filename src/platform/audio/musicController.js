export const MUSIC_TRACKS = Object.freeze([
  ['Ambient', 'audio_3d697c0d1f.mp3'],
  ['Overworld Melody', 'ayitsmatt-overworld-melody-199744.mp3'],
  ['Neon City', 'begench_begenjov-neon-city-synthwave-190879.mp3'],
  ['Puzzle Strategy', 'denis-pavlov-music-game-music-puzzle-strategy-arcade-technology-301226.mp3'],
  ['Forgotten City', 'htb-music-forgotten-city-419714.mp3'],
  ['The Art of Synths', 'lucadialessandro-the-art-of-synths-149325.mp3'],
  ['Peaceful Area', 'sonic289-game-music_-soundtrack_exploration-_-peaceful-area-372769.mp3'],
  ['Village Theme', 'sonic289-gametown-_-village-theme-373822.mp3'],
  ['Strategist II', 'syouki_takahashi-strategist-2-250338.mp3'],
  ['The Farewell', 'thefealdoproject-enveloped-mission-9-and-10-the-farewell-and-end-titles-261884.mp3'],
  ['Background', 'u_ng6e91f4wa-bg-499851.mp3'],
].map(([title, file]) => Object.freeze({ title, url: '/audio/music/bg_music/' + file })));

export function createMusicController(makeAudio) {
  let audio = null;
  let globalMuted = false;
  let generation = 0;
  const listeners = new Set();
  let state = { selected: 0, playing: null, volume: 0.35, muted: false, error: '' };
  const update = patch => {
    state = { ...state, ...patch };
    listeners.forEach(listener => listener());
  };
  const release = () => {
    generation++;
    if (!audio) return;
    audio.onended = null;
    audio.onerror = null;
    audio.onpause = null;
    audio.onplaying = null;
    audio.pause();
    audio.removeAttribute?.('src');
    audio.load?.();
    audio = null;
  };
  const play = () => {
    const index = state.selected;
    if (!audio) {
      try {
        audio = makeAudio(MUSIC_TRACKS[index].url);
      } catch {
        update({ playing: null, error: 'Music is unavailable.' });
        return;
      }
      audio.loop = true;
      audio.onplaying = () => update({ playing: index, error: '' });
      audio.onpause = () => update({ playing: null });
      audio.onerror = () => update({ playing: null, error: 'Could not load this track.' });
    }
    audio.volume = state.volume;
    audio.muted = globalMuted || state.muted;
    const token = ++generation;
    try {
      const promise = audio.play();
      promise?.then(() => {
        if (token === generation) update({ playing: index, error: '' });
      }).catch(() => {
        if (token === generation) update({ playing: null, error: 'Press Play to try again.' });
      });
    } catch {
      update({ playing: null, error: 'Music is unavailable.' });
    }
  };
  const pause = () => {
    generation++;
    audio?.pause();
    update({ playing: null });
  };
  const select = index => {
    if (!Number.isInteger(index) || !MUSIC_TRACKS[index] || index === state.selected) return;
    const wasPlaying = state.playing !== null;
    release();
    update({ selected: index, playing: null, error: '' });
    if (wasPlaying) play();
  };
  return {
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => state,
    play, pause, select,
    setVolume: value => {
      const volume = Math.max(0, Math.min(1, Number(value) || 0));
      if (audio) audio.volume = volume;
      update({ volume });
    },
    setMuted: muted => {
      if (audio) audio.muted = globalMuted || Boolean(muted);
      update({ muted: Boolean(muted) });
    },
    setGlobalMuted: muted => {
      globalMuted = muted;
      if (audio) audio.muted = globalMuted || state.muted;
    },
    dispose: () => { release(); listeners.clear(); update({ playing: null }); },
  };
}

