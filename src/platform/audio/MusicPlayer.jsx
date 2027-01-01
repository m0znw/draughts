import { useState, useSyncExternalStore } from 'react';
import { AudioLines, Music2, Pause, Play, SkipForward } from 'lucide-react';
import { audioManager } from './audioEngine';
import { MUSIC_TRACKS } from './musicController';
import { updateSettings, useSettings } from '../settings/settingsStore';
import { useI18n } from '../i18n/i18n';
import './MusicPlayer.css';

export default function MusicPlayer() {
  const music = audioManager.music;
  const state = useSyncExternalStore(music.subscribe, music.getSnapshot);
  const settings = useSettings();
  const [otherTab, setOtherTab] = useState(false);
  const { t } = useI18n();
  return <aside className="music-player" aria-label={t('musicLounge')} data-audio-control>
    <div className="music-player__main">
      <span className="music-player__mark" aria-hidden="true">
        {state.playing !== null ? <AudioLines size={20} /> : <Music2 size={20} />}
      </span>
      <div className="music-player__track">
        <span className="music-player__eyebrow">{state.playing !== null ? t('nowPlaying') : t('musicLounge')}</span>
        <strong>{MUSIC_TRACKS[state.selected].title}</strong>
      </div>
      <button type="button" className="music-player__play"
        onClick={() => {
          if (settings.musicEnabled && state.playing === null && settings.masterEnabled) {
            setOtherTab(audioManager.requestMusic() === false);
          } else {
            setOtherTab(false);
            updateSettings({ musicEnabled: !settings.musicEnabled });
          }
        }} aria-label={state.playing !== null ? t('pauseMusic') : t('playMusic')}>
        {settings.musicEnabled && state.playing !== null ? <Pause size={17} /> : <Play size={17} />}
      </button>
      <button type="button" onClick={() => music.select((state.selected + 1) % MUSIC_TRACKS.length)}
        aria-label={t('nextTrack')}><SkipForward size={17} /></button>
    </div>
    {otherTab && settings.musicEnabled && state.playing === null
      ? <p role="status">{t('onlineMusicOtherTab')}</p>
      : state.error && <p role="status">{t('musicGesture')}</p>}
  </aside>;
}
