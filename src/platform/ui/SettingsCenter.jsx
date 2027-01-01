import { Check, Music2, Gamepad2, Bell, Volume2, Globe } from 'lucide-react';
import { createElement } from 'react';
import { LANGUAGES, updateSettings, useSettings } from '../settings/settingsStore';
import { useI18n } from '../i18n/i18n';
import './SettingsCenter.css';

function Flag({ code }) {
  return <svg className="settings-flag" viewBox="0 0 60 40" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
    {code === 'gb' && <>
      <path fill="#21468b" d="M0 0h60v40H0z" />
      <path stroke="#fff" strokeWidth="9" d="M0 0l60 40M60 0L0 40" />
      <path stroke="#c8102e" strokeWidth="4" d="M0 0l60 40M60 0L0 40" />
      <path stroke="#fff" strokeWidth="14" d="M30 0v40M0 20h60" />
      <path stroke="#c8102e" strokeWidth="8" d="M30 0v40M0 20h60" />
    </>}
    {code === 'ru' && <><path fill="#fff" d="M0 0h60v14H0z" /><path fill="#2454a4" d="M0 13h60v14H0z" /><path fill="#d52b1e" d="M0 26h60v14H0z" /></>}
    {code === 'uz' && <>
      <path fill="#1eb4d4" d="M0 0h60v13H0z" /><path fill="#fff" d="M0 13h60v14H0z" />
      <path fill="#1eb53a" d="M0 27h60v13H0z" /><path stroke="#ce1126" strokeWidth="1.2" d="M0 13h60M0 27h60" />
      <circle fill="white" cx="10" cy="6.5" r="4.5" /><circle fill="#1eb4d4" cx="12" cy="5.7" r="4" />
      {[0, 1, 2].map(row => Array.from({ length: 3 + row }, (_, col) =>
        <circle key={row + '-' + col} fill="white" cx={17 + col * 2.5} cy={3 + row * 3} r=".7" />))}
    </>}
    {code === 'es' && <><path fill="#aa151b" d="M0 0h60v40H0z" /><path fill="#f1bf00" d="M0 10h60v20H0z" />
      <path fill="#aa151b" stroke="#986b28" strokeWidth="1" d="M16 16h6v7l-3 3-3-3z" />
      <path fill="#986b28" d="M16 14l1 2h4l1-2-3 1z" /></>}
  </svg>;
}

export default function SettingsCenter() {
  const settings = useSettings();
  const { t } = useI18n();
  const channels = [
    ['music', 'backgroundMusic', Music2], ['game', 'gameSounds', Gamepad2],
    ['notifications', 'notificationSounds', Bell], ['master', 'globalAudio', Volume2],
  ];
  return <div className="settings-center" data-audio-control>
    <section aria-labelledby="settings-language">
      <h3 id="settings-language"><Globe size={18} /> {t('language')}</h3>
      <div className="settings-languages">
        {LANGUAGES.map(language => <button type="button" key={language.code}
          className={'settings-language ' + (settings.language === language.code ? 'is-selected' : '')}
          aria-pressed={settings.language === language.code}
          onClick={() => updateSettings({ language: language.code })}>
          <Flag code={language.flag} /><span lang={language.code}>{language.name}</span>
          {settings.language === language.code && <Check size={16} />}
        </button>)}
      </div>
    </section>
    <section aria-labelledby="settings-audio">
      <h3 id="settings-audio"><Volume2 size={18} /> {t('audio')}</h3>
      <div className="settings-channels">
        {channels.map(([channel, key, Icon]) => {
          const enabled = settings[channel + 'Enabled'];
          const volume = settings[channel + 'Volume'];
          return <div className="settings-channel" key={channel}>
            <div className="settings-channel__top">
              <span>{createElement(Icon, { size: 17 })} {t(key)}</span>
              <button type="button" className="settings-toggle" role="switch" aria-checked={enabled}
                aria-label={t(key)} onClick={() => updateSettings({ [channel + 'Enabled']: !enabled })}><i /></button>
            </div>
            <label className="settings-volume">
              <span>{t('volume')}</span>
              <input type="range" min="0" max="1" step=".01" value={volume}
                aria-label={t(key) + ' · ' + t('volume')}
                onChange={event => updateSettings({ [channel + 'Volume']: Number(event.target.value) })} />
              <output>{Math.round(volume * 100)}%</output>
            </label>
          </div>;
        })}
      </div>
    </section>
  </div>;
}
