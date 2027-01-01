import { useEffect } from 'react';
import { audioManager } from './audioEngine';
import { getSettings } from '../settings/settingsStore';

// Delegate only explicit interactive controls. Board squares have their own event mapping.
export default function AudioInteractions() {
  useEffect(() => {
    const resumeMusic = () => {
      const settings = getSettings();
      if (settings.masterEnabled && settings.musicEnabled && audioManager.music.getSnapshot().playing === null) {
        audioManager.requestMusic();
      }
    };
    const handleClick = event => {
      const control = event.target.closest?.('button, a, [role="tab"]');
      if (!control || control.disabled || control.closest(
        '.checkers-board, .chess-board, [data-audio-control], .modal-close'
      )) return;
      const kind = control.matches('[role="tab"]') ? 'tab'
        : control.closest('nav') || control.tagName === 'A' ? 'menu'
        : control.title?.toLowerCase().includes('preferences') || control.textContent?.trim() === 'Settings' ? 'settings'
        : control.matches('.btn-primary, .start-match-btn, [type="submit"]') ? 'action' : 'click';
      audioManager.play(kind);
    };
    const handleHover = event => {
      const control = event.target.closest?.('nav button, nav a');
      if (control && !control.contains(event.relatedTarget)) audioManager.play('hover');
    };
    document.addEventListener('click', handleClick);
    document.addEventListener('pointerover', handleHover);
    document.addEventListener('pointerdown', resumeMusic);
    document.addEventListener('keydown', resumeMusic);
    return () => {
      document.removeEventListener('click', handleClick);
      document.removeEventListener('pointerover', handleHover);
      document.removeEventListener('pointerdown', resumeMusic);
      document.removeEventListener('keydown', resumeMusic);
    };
  }, []);
  return null;
}

