import React, { useState } from 'react';
import { motion as Motion, useReducedMotion } from 'framer-motion';
import { Clock, Crown } from 'lucide-react';
import { useI18n } from '../platform/i18n/i18n';

export default function PlayerCard({
  name,
  role,
  color,
  initials,
  avatarUrl = null,
  isRegistered = false,
  isOnline = false,
  isActive = false,
  statusLabel = '',
  statusTone = 'local',
  side = 'left',
  turnText = '',
  timerText = '10:00',
}) {
  const { t, label } = useI18n();
  const prefersReducedMotion = useReducedMotion();
  const [failedAvatarUrl, setFailedAvatarUrl] = useState('');

  const displayName = isRegistered ? name : label(name);
  const displayRole = label(role);
  const showAvatarImage = Boolean(avatarUrl && failedAvatarUrl !== avatarUrl);

  return (
    <Motion.aside
      className={`player-card player-card--${side} ${isActive ? 'player-card--active' : ''}`}
      aria-label={t('playerNameRole', { name: displayName, role: displayRole })}
      initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="player-card__glow" aria-hidden="true" />

      {isActive && (
        <span className="player-card__crown" title={t('currentTurn')} aria-hidden="true">
          <Crown size={16} strokeWidth={1.8} />
        </span>
      )}

      <div className="player-card__top">
        <div
          className={`player-avatar player-avatar--${color} ${
            showAvatarImage ? 'player-avatar--photo' : ''
          }`}
        >
          {showAvatarImage ? (
            <img
              src={avatarUrl}
              alt={t('avatarFor', { name: displayName })}
              className="player-avatar__image"
              onError={() => setFailedAvatarUrl(avatarUrl)}
            />
          ) : (
            <span>{initials}</span>
          )}
        </div>

        <div className="player-card__meta">
          <div className="player-card__name-row">
            <h2 className="player-card__name">{displayName}</h2>
            <span
              className={`piece-indicator piece-indicator--${color}`}
              title={t('piecesOf', { color: displayRole })}
            />
          </div>

          {isOnline ? (
            <div className="player-card__status">
              <span
                className={`status-dot status-dot--${statusTone}`}
                aria-hidden="true"
              />
              <span>{displayRole} · {label(statusLabel)}</span>
            </div>
          ) : (
            <div className="player-card__role">
              {displayRole} {isActive ? 'Â· ' + t('turn') : ''}
            </div>
          )}
        </div>
      </div>

      <div className="player-card__bottom">
        {isActive ? (
          <span className="turn-pill">{turnText || t('turn')}</span>
        ) : (
          <span className="role-tag">{displayRole}</span>
        )}

        <div className="player-timer" aria-label={t('remainingTime')}>
          <Clock size={14} strokeWidth={1.8} />
          <span>{timerText}</span>
        </div>
      </div>
    </Motion.aside>
  );
}
