import { useSyncExternalStore } from 'react';

export const LANGUAGES = Object.freeze([
  { code: 'en', name: 'English', flag: 'gb' },
  { code: 'ru', name: 'Русский', flag: 'ru' },
  { code: 'uz', name: 'O‘zbekcha', flag: 'uz' },
  { code: 'es', name: 'Español', flag: 'es' },
]);
export const defaultSettings = Object.freeze({
  language: 'en',
  masterEnabled: true, masterVolume: 1,
  musicEnabled: false, musicVolume: 0.35,
  gameEnabled: true, gameVolume: 0.55,
  notificationsEnabled: true, notificationsVolume: 0.55,
});
export const SETTINGS_KEY = 'draughts.settings.v1';

export function validateSettings(value) {
  const input = value && typeof value === 'object' ? value : {};
  const result = { ...defaultSettings };
  if (LANGUAGES.some(language => language.code === input.language)) result.language = input.language;
  for (const key of ['masterEnabled', 'musicEnabled', 'gameEnabled', 'notificationsEnabled']) {
    if (typeof input[key] === 'boolean') result[key] = input[key];
  }
  for (const key of ['masterVolume', 'musicVolume', 'gameVolume', 'notificationsVolume']) {
    if (typeof input[key] === 'number' && Number.isFinite(input[key])) {
      result[key] = Math.max(0, Math.min(1, input[key]));
    }
  }
  return result;
}
function readSettings() {
  try { return validateSettings(JSON.parse(globalThis.localStorage?.getItem(SETTINGS_KEY) || 'null')); }
  catch { return { ...defaultSettings }; }
}
let settings = readSettings();
const listeners = new Set();
function setDocumentLanguage(language) {
  if (typeof document !== 'undefined') document.documentElement.lang = language;
}
setDocumentLanguage(settings.language);
export const getSettings = () => settings;
export const subscribeSettings = listener => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
function publish(next) {
  if (Object.keys(next).every(key => next[key] === settings[key])) return;
  settings = next;
  setDocumentLanguage(next.language);
  listeners.forEach(listener => listener());
}
export function updateSettings(patch) {
  const next = validateSettings({ ...settings, ...patch });
  try { globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* Storage can be unavailable. */ }
  publish(next);
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === SETTINGS_KEY || event.key === null) publish(readSettings());
  });
}
export function useSettings() {
  return useSyncExternalStore(subscribeSettings, getSettings, getSettings);
}
