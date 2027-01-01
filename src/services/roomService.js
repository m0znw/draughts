const ROOM_CODE_LENGTH = 6;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_REGEX = /^[A-Z0-9]{4,12}$/;

export const normalizeRoomCode = (rawCode) => {
  if (typeof rawCode !== 'string') return '';
  return rawCode.trim().toUpperCase().replace(/\s+/g, '');
};

export const isValidRoomCode = (rawCode) => {
  const normalized = normalizeRoomCode(rawCode);
  return ROOM_CODE_REGEX.test(normalized);
};

export const generateRoomCode = (length = ROOM_CODE_LENGTH) => {
  const safeLength = Math.max(4, Math.min(12, Number(length) || ROOM_CODE_LENGTH));
  const chars = [];

  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint32Array(safeLength);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < safeLength; i += 1) {
      chars.push(ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length]);
    }
  } else {
    for (let i = 0; i < safeLength; i += 1) {
      const idx = Math.floor(Math.random() * ROOM_CODE_ALPHABET.length);
      chars.push(ROOM_CODE_ALPHABET[idx]);
    }
  }

  return chars.join('');
};

export const createRoomSessionConfig = ({ mode, roomCode, players }) => {
  const isHost = mode === 'create';
  const normalizedCode = isHost
    ? (isValidRoomCode(roomCode) ? normalizeRoomCode(roomCode) : generateRoomCode())
    : normalizeRoomCode(roomCode);

  if (!isHost && !isValidRoomCode(normalizedCode)) {
    return {
      ok: false,
      errorCode: 'INVALID_ROOM_CODE',
      errorMessage: 'Введите корректный код комнаты (от 4 до 12 символов A–Z, 0–9).',
    };
  }

  return {
    ok: true,
    role: isHost ? 'host' : 'guest',
    roomCode: normalizedCode,
    localColor: isHost ? 'white' : 'black',
    players: {
      white: players?.white || (isHost ? 'You' : 'Host'),
      black: players?.black || (isHost ? 'Opponent' : 'You'),
    },
  };
};
