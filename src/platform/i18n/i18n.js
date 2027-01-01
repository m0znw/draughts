import { getSettings, subscribeSettings, useSettings } from '../settings/settingsStore.js';
import en from './locales/en.json' with { type: 'json' };
import ru from './locales/ru.json' with { type: 'json' };
import uz from './locales/uz.json' with { type: 'json' };
import es from './locales/es.json' with { type: 'json' };

export const DEFAULT_LOCALE = 'en';
export const messages = Object.freeze({ en, ru, uz, es });
const englishKeys = new Map(Object.entries(en).map(([key, value]) => [value.toLowerCase(), key]));
const legacyMessages = new Map([
  ...['roomActive', 'roomMissing',
    'hostTimeout', 'roomBusy', 'guestLeft', 'hostLeft', 'hostConnectionFailed', 'roomCodeFormat']
    .map(key => [ru[key].toLowerCase(), key]),
  ['комната с таким кодом уже занята или активна.', 'roomActive'],
  ['комната не найдена или host ещё не готов принимать подключения.', 'roomMissing'],
  ['превышено время ожидания ответа от host.', 'hostTimeout'],
  ['комната уже занята другим игроком.', 'roomBusy'],
  ['guest отключился от комнаты. ожидание подключения...', 'guestLeft'],
  ['host отключился от комнаты.', 'hostLeft'],
  ['не удалось удержать соединение с host.', 'hostConnectionFailed'],
  ['signaling recovery failed. the game channel may still be connected.', 'signalingRecovery'],
]);
// Legacy display values are resolved at render time; game and transport state stay unchanged.
const aliases = new Map([
  ['start match', 'startMatch'], ['ready confirmed', 'readyConfirmed'],
  ['confirm ready', 'confirmReady'], ['table settings', 'settings'],
  ['invalid room code', 'invalidRoom'], ['match connection lost', 'connectionLost'],
  ['leave room', 'leaveRoom'], ['resign match', 'resignMatch'], ['restart match', 'restartMatch'],
  ['local', 'localMatch'], ['connection lost', 'disconnected'],
  ['waiting for connection', 'waiting'], ['move history', 'moveHistory'],
  ['draughts home', 'home'], ['back to draughts home', 'home'],
  ['concede the current table to your opponent?', 'concedeTable'],
  ['reset the board, return timers to 10:00, and go back to start match?', 'resetTimers'],
  ['close the p2p connection and return to the draughts homepage?', 'leaveCheckers'],
  ['close this room and return to the menu?', 'leaveSimple'],
  ['concede this match?', 'concedeSimple'],
  ['reset the board and return to the start screen?', 'resetSimple'],
  ['confirm ready and wait for host to start the match.', 'confirmHostLong'],
  ['your turn — you must capture.', 'yourTurnCapture'],
  ['opponent\'s turn.', 'opponentTurnDot'],
  ['both players must be connected and ready before host starts.', 'bothReady'],
  ['match started — your turn (white).', 'matchYourWhite'],
  ['match started — opponent\'s turn (white).', 'matchOpponentWhite'],
  ['game connection lost. the match is no longer live.', 'connectionLiveLost'],
  ['connected · ready', 'connectedReady'], ['connecting...', 'connectingDots'],
  ['waiting for opponent', 'waitingFriend'], ['connection lost', 'connectionLostShort'],
  ['your turn · play as white', 'turnWhite'], ['your turn · play as black', 'turnBlack'],
  ['your turn', 'yourTurn'], ['you won', 'yourWon'], ['opponent won', 'opponentWon'],
  ['player 1 won', 'player1Won'], ['player 2 won', 'player2Won'],
  ['host · white', 'hostWhite'], ['guest · black', 'guestBlack'],
  ['host (white)', 'hostWhite'], ['guest (black)', 'guestBlack'],
  ['waiting for match', 'waitingForMatch'], ['ready to play', 'readyToPlay'],
  ['match ended', 'matchEnded'], ['your turn', 'yourTurn'], ['opponent\'s turn', 'opponentTurnPlain'],
  ['restart is disabled during online matches', 'restartDisabled'],
  ['reset board to initial position', 'resetInitial'], ['restart and return to start match', 'restartStart'],
  ['match is not active', 'matchNotActive'], ['resign current match', 'resignCurrent'],
  ['confirm ready and wait for host to start.', 'confirmHost'],
  ['claim the draw in the current position?', 'claimDrawQuestion'],
  ['invalid code', 'invalidCodeLabel'],
]);
export function translate(language, key, variables = {}) {
  const value = messages[language]?.[key] ?? '…';
  return value.replace(/\{(\w+)\}/g, (match, name) => variables[name] ?? match);
}
export function displayLabel(language, value) {
  if (typeof value !== 'string') return value;
  const claim = value.match(/^Declare (.+) and claim the draw\?$/);
  if (claim) return translate(language, 'declareDraw', { move: claim[1] });
  const room = value.match(/^Connected — (Guest joined|Joined) room ([A-Z0-9]+)\. Confirm Ready/i);
  if (room) return translate(language, room[1].toLowerCase().startsWith('guest') ? 'connectedGuestRoom' : 'connectedRoom',
    { code: room[2] });
  const ready = value.match(/^(.+) is (not )?Ready\.$/i);
  if (ready) return translate(language, ready[2] ? 'roleNotReady' : 'roleReady', { role: displayLabel(language, ready[1]) });
  const capture = value.match(/^(.+)'s turn — capture is mandatory\.$/i);
  if (capture) return translate(language, 'turnCapture', { name: displayLabel(language, capture[1]) });
  const resigned = value.match(/^(.+) resigned\.$/i);
  if (resigned && resigned[1].toLowerCase() !== 'opponent') {
    return translate(language, 'matchResigned', { name: displayLabel(language, resigned[1]) });
  }
  const namedTurn = value.match(/^(.+)'s turn\.$/i);
  if (namedTurn) return translate(language, 'turnName', { name: displayLabel(language, namedTurn[1]) });
  const turn = value.match(/^(.+)'s turn$/i);
  if (turn && turn[1].toLowerCase() !== 'opponent') {
    return translate(language, 'onlineLocal', { name: displayLabel(language, turn[1]) });
  }
  const yourTurn = value.match(/^your turn \((white|black)\)$/i);
  if (yourTurn) return translate(language, yourTurn[1].toLowerCase() === 'white' ? 'yourWhite' : 'yourBlack');
  const key = englishKeys.get(value.toLowerCase()) ?? aliases.get(value.toLowerCase()) ??
    legacyMessages.get(value.toLowerCase());
  if (!key) return value;
  const result = translate(language, key);
  return value === value.toUpperCase() && value.length > 1 ? result.toLocaleUpperCase(language) : result;
}
export function useI18n() {
  const { language } = useSettings();
  const label = value => displayLabel(language, value);
  return {
    language,
    t: (key, variables) => translate(language, key, variables),
    label,
    notice: value => {
      const translated = label(value);
      return language !== 'en' && translated === value && typeof value === 'string' &&
        /[a-z]{3,}\s+[a-z]{3,}/i.test(value)
        ? translate(language, 'actionFailed') : translated;
    },
  };
}

if (typeof document !== 'undefined') {
  const updateTitle = () => { document.title = translate(getSettings().language, 'appTitle'); };
  updateTitle();
  subscribeSettings(updateTitle);
}
