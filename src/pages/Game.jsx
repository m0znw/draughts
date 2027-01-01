/* eslint-disable react-hooks/immutability -- Match state is mirrored in a ref for socket callbacks. */
import MatchTimeSelector from '../platform/ui/MatchTimeSelector';
import { useMatchClock } from '../platform/ui/useMatchClock';
import { formatClock, normalizeMinutes } from '../logic/matchClock';
import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
// eslint-disable-next-line no-unused-vars
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  Flag,
  RotateCcw,
  RefreshCw,
  LogOut,
  Copy,
  Check,
  Play,
  Info,
  Maximize,
  Minimize2,
  Trophy,
  UserCheck,
} from 'lucide-react';
import GameChat from '../Components/GameChat';
import { useMatchChat } from '../platform/ui/useMatchChat';
import { useEventToasts, useMatchEvents } from '../platform/ui/useEventToasts';
import { useCheckersAudio } from '../platform/audio/useGameAudio';
import { useI18n } from '../platform/i18n/i18n';
import { useAuth } from '../auth/useAuth';
import { getIdentityInitials } from '../auth/playerIdentity';
import PlayerCard from '../Components/PlayerCard';
import MoveHistory from '../platform/ui/MoveHistory';
import EventToasts from '../platform/ui/EventToasts';
import { useSocialActions } from '../platform/ui/useSocialActions';
import SocialActions from '../platform/ui/SocialActions';
import Modal from '../Components/Modal';
import CheckersBoard from '../Components/CheckersBoard';
import BoardFlipControl from '../Components/BoardFlipControl';
import { MatchExitDialog } from '../platform/ui/MatchExitGuard';
import { useMatchExitGuard } from '../platform/ui/useMatchExitGuard';
import { useLocalOrientation } from '../Components/BoardEffects';
import {
  MATCH_STATUS,
  createInitialMatchState,
  executeMoveInMatchState,
  resetMatchState,
  resignMatchState,
  selectSquareInMatchState,
  startMatchState,
} from '../logic/checkers';
import { hasAnyCaptureAvailable } from '../logic/moveValidator';
import {
  createRoomSessionConfig,
  isValidRoomCode,
  normalizeRoomCode,
} from '../services/roomService';
import { socketService } from '../services/socketService';
import { GAME_TYPES, SOCKET_EVENTS } from '../services/socketEvents';
import { SocketRoomSession } from '../services/socketRoomSession';
import '../styles/Game.css';

const MODES = {
  LOCAL: 'local',
  CREATE: 'create',
  JOIN: 'join',
};

const TOAST_DURATION_MS = 5000;

const formatOutcomeReason = (reason) => {
  switch (reason) {
    case 'elimination':
      return 'All opponent pieces captured.';
    case 'immobilization':
      return 'Opponent has no legal moves remaining.';
    case 'timeout':
      return 'Time expired.';
    case 'resignation':
      return 'Opponent resigned the match.';
    case 'agreement':
      return 'Draw by agreement.';
    case 'repetition':
      return 'Draw by threefold position repetition.';
    default:
      return 'Match completed.';
  }
};

const createMessageId = (prefix) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const GameSession = ({ mode, roomCode }) => {
  const { t, label } = useI18n();
  const { identity } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const prefersReducedMotion = useReducedMotion();

  const routeState = location.state || {};
  const isOnline = mode === MODES.CREATE || mode === MODES.JOIN;
  const [roomSeat, setRoomSeat] = useState(() => mode === MODES.CREATE
    ? { color: 'white', role: 'host' }
    : { color: 'black', role: 'guest' });
  const isHost = isOnline && roomSeat.role === 'host';
  const localColor = isOnline ? roomSeat.color : 'white';
  const rawRouteRoomCode = isOnline ? roomCode : '';

  const [matchState, setMatchState] = useState(() => createInitialMatchState());
  const [isFocusMode, setIsFocusMode] = useState(false);

  const [minutes, setMinutes] = useState(() => normalizeMinutes(routeState.minutes));
  const clock = useMatchClock({ minutes, online: isOnline, onTimeout: color => {
    const ended = { ...resignMatchState(matchStateRef.current, color), endReason: 'timeout' };
    matchStateRef.current = ended;
    setMatchState(ended);
    setStatusBanner('Time expired.');
  } });
  const { reset: clockReset, start: clockStart, beforeMove: clockBeforeMove, advance: clockAdvance, stop: clockStop, sync: clockSync } = clock;
  const whiteTime = clock.remaining.white;
  const blackTime = clock.remaining.black;

  const [copiedCode, setCopiedCode] = useState(false);
  const [statusBanner, setStatusBanner] = useState('');
  const [confirmModal, setConfirmModal] = useState(null);

  const [activeRoomCode, setActiveRoomCode] = useState(rawRouteRoomCode);
  const [peerPhase, setPeerPhase] = useState('idle');
  const [peerStatusLabel, setPeerStatusLabel] = useState('Connecting');
  const [peerConnected, setPeerConnected] = useState(false);
  const [signalingWarning, setSignalingWarning] = useState('');
  const [onlineErrorModal, setOnlineErrorModal] = useState(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const [localReady, setLocalReady] = useState(false);
  const [remoteReady, setRemoteReady] = useState(false);
  const [pendingMoveAck, setPendingMoveAck] = useState(false);
  const [syncPending, setSyncPending] = useState(false);

  const socketRoomRef = useRef(null);
  const assignedSeatRef = useRef(roomSeat);
  const isMountedRef = useRef(true);
  const matchStateRef = useRef(matchState);
  const activeMatchIdRef = useRef(null);
  const stateVersionRef = useRef(0);
  const configuredRoomCodeRef = useRef('');
  const [remoteIdentity, setRemoteIdentity] = useState(null);

  const [toastNotification, setToastNotification] = useState(null);
  const wasEndedRef = useRef(false);
  const toastSeqRef = useRef(0);
  const events = useEventToasts();
  const routeMinutes = normalizeMinutes(routeState.minutes);
  const sessionKey = [mode, rawRouteRoomCode, retryNonce].join(':');
  const chat = useMatchChat({ active: isOnline && peerConnected, visible: !isFocusMode,
    notify: events.notify,
    sendTyping: value => socketService.sendTyping(value),
  });
  const { receive: receiveChat, receiveTyping, reset: resetChat } = chat;
  const social = useSocialActions({
    sessionKey, phase: matchState.matchStatus, notify: events.notify,
    send: (packet) => {
      const session = socketRoomRef.current;
      if (!session || !socketService.isConnected()) return false;
      session.request(SOCKET_EVENTS.MATCH_SOCIAL, {
        matchId: activeMatchIdRef.current,
        ...packet,
      });
      return true;
    },
    onAccept: () => {},
  });
  const { receive: receiveSocial } = social;
  const { reset: resetEvents } = events;


  const {
    board,
    activeTurn,
    matchStatus,
    selectedSquare,
    legalMovesForSelected,
    captureChain,
    winner,
    endReason,
  } = matchState;

  const isPreMatch = matchStatus === MATCH_STATUS.WAITING;
  const isPlaying = matchStatus === MATCH_STATUS.PLAYING;
  const isEnded = matchStatus === MATCH_STATUS.ENDED;
  useCheckersAudio({ board, phase: matchStatus, captureChain, moveHistory: matchState.moveHistory });
  useMatchEvents({ enabled: isOnline, connected: peerConnected, ready: remoteReady,
    phase: matchStatus, notify: events.notify, sessionKey });

  const isMyTurn = activeTurn === localColor;
  const canMovePieces = isOnline
    ? isPlaying && peerConnected && isMyTurn && !pendingMoveAck && !syncPending
    : isPlaying;

  const exitGuard = useMatchExitGuard(isPlaying);
  const localOrientation = useLocalOrientation(activeTurn, matchState.moveHistory.length, isOnline ? localColor : null);
  const boardOrientation = localOrientation.bottom + '-bottom';
  const [visualMove, setVisualMove] = useState(null);
  const visualMoveId = useRef(0);

  useEffect(() => {
    matchStateRef.current = matchState;
  }, [matchState]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isFocusMode || confirmModal || onlineErrorModal) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsFocusMode(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFocusMode, confirmModal, onlineErrorModal]);

  const applyServerMatch = useCallback((match) => {
    if (!match || match.game !== GAME_TYPES.CHECKERS || !match.state) return;
    const version = Number(match.stateVersion) || 0;
    if (match.matchId === activeMatchIdRef.current && version < stateVersionRef.current) return;
    clockSync(match);
    if (match.matchId === activeMatchIdRef.current && version === stateVersionRef.current) return;
    activeMatchIdRef.current = match.matchId;
    stateVersionRef.current = version;
    setPendingMoveAck(false);
    setSyncPending(false);
    const next = {
      ...match.state,
      selectedSquare: null,
      legalMovesForSelected: [],
    };
    matchStateRef.current = next;
    setMatchState(next);
    if (match.lastMove?.from && match.lastMove?.to) {
      setVisualMove({ from: match.lastMove.from, to: match.lastMove.to, id: ++visualMoveId.current });
    }
    if (next.matchStatus === MATCH_STATUS.ENDED) {
      setStatusBanner(formatOutcomeReason(next.endReason));
    } else if (next.matchStatus === MATCH_STATUS.PLAYING) {
      const mine = next.activeTurn === assignedSeatRef.current.color;
      const mustCapture = hasAnyCaptureAvailable(next.board, next.activeTurn);
      setStatusBanner(mine
        ? mustCapture ? 'Your turn — You must capture.' : 'Your turn.'
        : mustCapture ? "Opponent's turn — capture is mandatory." : "Opponent's turn.");
    }
  }, [clockSync]);

  const applyServerRoom = useCallback((room, assignedColor) => {
    if (!room?.players) return;
    setMinutes(normalizeMinutes(room.minutes));
    if (room.status === 'waiting') clockReset(normalizeMinutes(room.minutes));
    const myColor = assignedColor || assignedSeatRef.current.color ||
      (mode === MODES.CREATE ? 'white' : 'black');
    const opponentColor = myColor === 'white' ? 'black' : 'white';
    const mine = room.players[myColor];
    const opponent = room.players[opponentColor];
    const nextSeat = {
      color: myColor,
      role: mine?.role || assignedSeatRef.current.role ||
        (mode === MODES.CREATE ? 'host' : 'guest'),
    };
    assignedSeatRef.current = nextSeat;
    setRoomSeat((current) => current.color === nextSeat.color && current.role === nextSeat.role
      ? current
      : nextSeat);
    const connected = Boolean(mine?.connected && opponent?.connected);
    setPeerConnected(connected);
    setLocalReady(Boolean(mine?.ready));
    setRemoteReady(Boolean(opponent?.ready));
    setRemoteIdentity(opponent?.connected ? opponent.identity : null);
    if (room.code) setActiveRoomCode(room.code);
    if (connected) {
      setPeerPhase('connected');
      setPeerStatusLabel('Connected');
      if (matchStateRef.current.matchStatus === MATCH_STATUS.WAITING) {
        setStatusBanner('Both players connected. Confirm Ready to begin.');
      }
    } else if (opponent && !opponent.connected) {
      setPeerPhase('reconnecting');
      setPeerStatusLabel('Opponent disconnected');
    } else {
      setPeerPhase('waiting');
      setPeerStatusLabel(nextSeat.role === 'host' ? 'Waiting for opponent' : 'Waiting for host');
    }
  }, [mode, clockReset]);

  const sendReadyState = useCallback(async (readyValue) => {
    const session = socketRoomRef.current;
    if (!isOnline || !session) return false;
    const response = await session.request(SOCKET_EVENTS.LOBBY_READY, { ready: Boolean(readyValue) });
    if (!response.ok) return false;
    if (response.room) applyServerRoom(response.room, session.myColor);
    return true;
  }, [isOnline, applyServerRoom]);

  // Reset the conversation when navigating to a different room.
  useEffect(() => {
    resetChat();
    resetEvents();
  }, [mode, rawRouteRoomCode, retryNonce, resetChat, resetEvents]);

  // Socket.IO owns online room membership; local Checkers stays in this component.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!isOnline) {
      setPeerPhase('idle');
      setPeerStatusLabel('Local');
      setPeerConnected(false);
      setSignalingWarning('');
      setLocalReady(false);
      setRemoteReady(false);
      setPendingMoveAck(false);
      setSyncPending(false);
      activeMatchIdRef.current = null;
      stateVersionRef.current = 0;
      setRemoteIdentity(null);
      return undefined;
    }

    let requestedRoomCode = rawRouteRoomCode;
    if (mode === MODES.CREATE) {
      if (requestedRoomCode) configuredRoomCodeRef.current = requestedRoomCode;
      if (!configuredRoomCodeRef.current) {
        const generated = createRoomSessionConfig({ mode: MODES.CREATE });
        if (!generated.ok) {
          setOnlineErrorModal({ title: 'INVALID ROOM CODE', message: generated.errorMessage, recoverable: false });
          return undefined;
        }
        configuredRoomCodeRef.current = generated.roomCode;
      }
      requestedRoomCode = configuredRoomCodeRef.current;
    }

    const sessionConfig = createRoomSessionConfig({
      mode,
      roomCode: requestedRoomCode,
      players: routeState.players,
    });
    if (!sessionConfig.ok) {
      setPeerPhase('error');
      setPeerStatusLabel('Invalid Code');
      setPeerConnected(false);
      setOnlineErrorModal({
        title: 'INVALID ROOM CODE',
        message: sessionConfig.errorMessage,
        recoverable: false,
      });
      return undefined;
    }

    setActiveRoomCode(sessionConfig.roomCode);
    setOnlineErrorModal(null);
    setSignalingWarning('');
    setPeerConnected(false);
    setLocalReady(false);
    setRemoteReady(false);
    setPendingMoveAck(false);
    if (activeMatchIdRef.current) {
      setSyncPending(true);
    }

    const session = new SocketRoomSession({
      game: GAME_TYPES.CHECKERS,
      minutes: routeMinutes,
      mode,
      roomCode: sessionConfig.roomCode,
      onStatus: ({ status, error }) => {
        if (!isMountedRef.current) return;
        if (status === 'connected') {
          setPeerPhase('connected');
          setPeerStatusLabel('Connected to server');
          setSignalingWarning('');
        } else if (status === 'connecting' || status === 'reconnecting') {
          setPeerPhase(status);
          setPeerStatusLabel(status === 'reconnecting' ? 'Reconnecting' : 'Connecting');
          if (activeMatchIdRef.current) {
            setSyncPending(true);
          }
          setPeerConnected(false);
          setPendingMoveAck(false);
        } else if (status === 'error') {
          setPeerPhase('error');
          setPeerStatusLabel('Connection Error');
          setPeerConnected(false);
          if (error?.message) setStatusBanner(error.message);
        }
      },
      onJoined: (result) => {
        if (!isMountedRef.current) return;
        setActiveRoomCode(result.room?.code || sessionConfig.roomCode);
        if (result.room) applyServerRoom(result.room, result.myColor);
        if (result.match) applyServerMatch(result.match);
        else {
          activeMatchIdRef.current = null;
          stateVersionRef.current = 0;
          const waiting = createInitialMatchState();
          matchStateRef.current = waiting;
          setMatchState(waiting);
        }
        for (const message of result.chat || []) {
          receiveChat({
            ...message,
            senderId: message.senderRole,
            mine: message.senderColor === result.myColor,
          });
        }
      },
      onRoom: applyServerRoom,
      onMatchStarted: (match, room) => {
        if (!isMountedRef.current) return;
        if (room) applyServerRoom(room, session.myColor);
        wasEndedRef.current = false;
        setToastNotification(null);
        applyServerMatch(match);
      },
      onMatchState: applyServerMatch,
      onMatchEnded: (match) => applyServerMatch(match),
      onMatchReset: (room) => {
        if (!isMountedRef.current) return;
        if (room) applyServerRoom(room, session.myColor);
        activeMatchIdRef.current = null;
        stateVersionRef.current = 0;
        setPendingMoveAck(false);
        setSyncPending(false);
        wasEndedRef.current = false;
        setToastNotification(null);
        const waiting = resetMatchState(matchStateRef.current, MATCH_STATUS.WAITING);
        matchStateRef.current = waiting;
        setMatchState(waiting);
        clockReset(normalizeMinutes(room?.minutes));
        setStatusBanner('Rematch accepted. Confirm Ready to begin.');
      },
      onPlayer: (event, payload) => {
        if (!isMountedRef.current) return;
        const opponentColor = session.myColor === 'white' ? 'black' : 'white';
        if (payload.color !== opponentColor) return;
        if (event === SOCKET_EVENTS.PLAYER_DISCONNECTED || event === SOCKET_EVENTS.PLAYER_LEFT) {
          setPeerConnected(false);
          setRemoteReady(false);
          setRemoteIdentity(null);
          setPeerPhase('reconnecting');
          setPeerStatusLabel('Opponent disconnected');
          setStatusBanner('Opponent disconnected. Waiting for reconnection.');
        } else {
          setPeerStatusLabel('Opponent reconnected');
          setStatusBanner('Opponent reconnected.');
        }
      },
      onChat: (message) => {
        if (!isMountedRef.current || !message) return;
        receiveChat({
          ...message,
          senderId: message.senderRole,
          mine: message.senderColor === assignedSeatRef.current.color,
        });
      },
      onTyping: (payload) => {
        if (payload.color !== assignedSeatRef.current.color) receiveTyping(payload.typing === true);
      },
      onSocial: receiveSocial,
      onError: (error) => {
        if (!isMountedRef.current) return;
        const message = error?.message || 'Socket.IO room request failed.';
        setStatusBanner(message);
        if (['ROOM_NOT_FOUND', 'ROOM_FULL', 'ROOM_ALREADY_EXISTS', 'ROOM_GAME_MISMATCH', 'INVALID_ROOM_CODE'].includes(error?.code)) {
          setOnlineErrorModal({ title: 'ROOM CONNECTION ERROR', message, recoverable: error.code === 'ROOM_NOT_FOUND' });
        }
      },
    });

    socketRoomRef.current = session;
    session.start();
    return () => {
      session.stop();
      if (socketRoomRef.current === session) socketRoomRef.current = null;
    };
  }, [isOnline, mode, rawRouteRoomCode, routeMinutes, routeState.players, retryNonce, applyServerRoom, applyServerMatch, receiveChat, receiveTyping, receiveSocial, clockReset]);
  /* eslint-enable react-hooks/set-state-in-effect */
  const players = useMemo(() => {
    const localRegistered = identity?.kind === 'registered';
    const remoteRegistered = remoteIdentity?.kind === 'registered';

    if (isOnline && isHost) {
      return {
        top: {
          name: remoteRegistered ? remoteIdentity.displayName : 'OPPONENT',
          role: remoteRegistered ? 'BLACK' : 'GUEST · BLACK',
          color: 'black',
          initials: remoteRegistered
            ? getIdentityInitials(remoteIdentity.displayName, 'B')
            : peerConnected ? 'G' : '?',
          avatarUrl: remoteRegistered ? remoteIdentity.avatarUrl : null,
          isRegistered: remoteRegistered,
          isLocal: false,
          statusLabel: peerConnected
            ? remoteReady
              ? 'Connected · Ready'
              : 'Connected'
            : 'Waiting for opponent',
          statusTone: peerConnected ? 'connected' : 'waiting',
        },
        bottom: {
          name: localRegistered ? identity.displayName : 'YOU',
          role: localRegistered ? 'WHITE' : 'HOST · WHITE',
          color: 'white',
          initials: localRegistered
            ? getIdentityInitials(identity.displayName, 'W')
            : 'Y',
          avatarUrl: localRegistered ? identity.avatarUrl : null,
          isRegistered: localRegistered,
          isLocal: true,
          statusLabel: peerConnected
            ? localReady
              ? 'Connected · Ready'
              : 'Connected'
            : 'Waiting for opponent',
          statusTone: peerConnected ? 'connected' : 'pending',
        },
      };
    }

    if (isOnline) {
      return {
        top: {
          name: remoteRegistered ? remoteIdentity.displayName : 'OPPONENT',
          role: remoteRegistered ? 'WHITE' : 'HOST · WHITE',
          color: 'white',
          initials: remoteRegistered
            ? getIdentityInitials(remoteIdentity.displayName, 'W')
            : 'H',
          avatarUrl: remoteRegistered ? remoteIdentity.avatarUrl : null,
          isRegistered: remoteRegistered,
          isLocal: false,
          statusLabel: peerConnected
            ? remoteReady
              ? 'Connected · Ready'
              : 'Connected'
            : 'Connecting...',
          statusTone: peerConnected ? 'connected' : 'pending',
        },
        bottom: {
          name: localRegistered ? identity.displayName : 'YOU',
          role: localRegistered ? 'BLACK' : 'GUEST · BLACK',
          color: 'black',
          initials: localRegistered
            ? getIdentityInitials(identity.displayName, 'B')
            : 'Y',
          avatarUrl: localRegistered ? identity.avatarUrl : null,
          isRegistered: localRegistered,
          isLocal: true,
          statusLabel: peerConnected
            ? localReady
              ? 'Connected · Ready'
              : 'Connected'
            : peerStatusLabel,
          statusTone: peerConnected ? 'connected' : 'pending',
        },
      };
    }

    return {
      top: {
        name: routeState.players?.black || 'Player 2',
        role: 'Black',
        color: 'black',
        initials: 'P2',
        avatarUrl: null,
        isRegistered: false,
        isLocal: false,
        statusLabel: null,
        statusTone: 'local',
      },
      bottom: {
        name: routeState.players?.white || 'Player 1',
        role: 'White',
        color: 'white',
        initials: 'P1',
        avatarUrl: null,
        isRegistered: false,
        isLocal: true,
        statusLabel: null,
        statusTone: 'local',
      },
    };
  }, [isOnline, isHost, routeState.players, peerConnected, peerStatusLabel, localReady, remoteReady, identity, remoteIdentity]);

  const toastHeadline = useMemo(() => {
    if (!toastNotification) return '';
    if (toastNotification.winner === 'draw') return 'DRAW';
    if (isOnline) {
      const wonLocally = toastNotification.winner === localColor;
      return wonLocally ? 'YOU WON' : 'OPPONENT WON';
    }
    const winnerName =
      toastNotification.winner === 'white'
        ? players.bottom.name
        : players.top.name;
    return `${winnerName.toUpperCase()} WON`;
  }, [toastNotification, isOnline, localColor, players.bottom.name, players.top.name]);

  useEffect(() => {
    if (isEnded && !wasEndedRef.current) {
      wasEndedRef.current = true;
      toastSeqRef.current += 1;
      setToastNotification({
        id: toastSeqRef.current,
        winner,
      });
    } else if (!isEnded) {
      wasEndedRef.current = false;
    }
  }, [isEnded, winner]);

  useEffect(() => {
    if (!toastNotification?.id) return undefined;

    const timeoutId = window.setTimeout(() => {
      setToastNotification((current) =>
        current?.id === toastNotification.id ? null : current
      );
    }, TOAST_DURATION_MS);

    return () => window.clearTimeout(timeoutId);
  }, [toastNotification?.id]);

  const clearMatchToast = useCallback(() => {
    wasEndedRef.current = false;
    setToastNotification(null);
  }, []);

  const handleToggleReady = async () => {
    if (!isOnline || !peerConnected || !isPreMatch) return;
    const nextReady = !localReady;
    if (await sendReadyState(nextReady)) {
      setLocalReady(nextReady);
    }
  };

  const canHostStartMatch =
    isOnline && isHost && isPreMatch && peerConnected && localReady && remoteReady;

  const handleStartMatch = async () => {
    if (isOnline) {
      if (!isHost || !peerConnected || !localReady || !remoteReady) {
        setStatusBanner('Both players must be Connected and Ready before Host starts.');
        return;
      }
      if (activeMatchIdRef.current) return;

      setPendingMoveAck(false);
      clearMatchToast();
      setStatusBanner('Starting match...');
      const response = await socketRoomRef.current?.request(SOCKET_EVENTS.MATCH_START);
      if (response?.ok && response.match) applyServerMatch(response.match);
      return;
    }

    clearMatchToast();
    if (matchStateRef.current.matchStatus !== MATCH_STATUS.WAITING) return;
    clockStart('white');
    const started = startMatchState(matchStateRef.current);
    matchStateRef.current = started;
    setMatchState(started);
    setStatusBanner('Match started. Player 1 (White) moves first.');
  };

  const resetTimersAndState = useCallback(
    (nextStatus, bannerText = '') => {
      clearMatchToast();
      setLocalReady(false);
      setRemoteReady(false);
      setPendingMoveAck(false);
      activeMatchIdRef.current = null;
      stateVersionRef.current = 0;
      const next = resetMatchState(matchStateRef.current, nextStatus);
      matchStateRef.current = next;
      setMatchState(next);
      clockReset(minutes);
      setStatusBanner(bannerText);
    },
    [clearMatchToast, clockReset, minutes]
  );

  const handleBoardSquareClick = useCallback(
    ({ row, col, piece, legalMove }) => {
      if (!canMovePieces) return;

      if (legalMove) {
        if (isOnline) {
          if (!socketService.isConnected() || !socketRoomRef.current || !activeMatchIdRef.current) {
            setStatusBanner('Connection lost.');
            return;
          }
          const matchId = activeMatchIdRef.current;
          setPendingMoveAck(true);
          setStatusBanner('Sending move to server...');
          socketRoomRef.current.request(SOCKET_EVENTS.MATCH_MOVE, {
            matchId,
            stateVersion: stateVersionRef.current,
            move: { from: legalMove.from, to: legalMove.to },
          }).then((response) => {
            if (activeMatchIdRef.current !== matchId) return;
            setPendingMoveAck(false);
            if (response.match || response.error?.match) {
              applyServerMatch(response.match || response.error.match);
            }
            if (!response.ok) setStatusBanner(response.error?.message || 'Move was rejected by the server.');
          }).catch((error) => {
            setPendingMoveAck(false);
            setStatusBanner(error?.message || 'Move could not be sent.');
          });
          return;
        }

        if (!clockBeforeMove()) return;
        const current = matchStateRef.current;
        const result = executeMoveInMatchState(current, legalMove);
        if (!result.moved) return;
        clockAdvance(result.state.activeTurn, result.state.matchStatus === MATCH_STATUS.ENDED);

        matchStateRef.current = result.state;
        setMatchState(result.state);
        setVisualMove({ from: legalMove.from, to: legalMove.to, id: ++visualMoveId.current });

        if (result.continuedChain) {
          setStatusBanner('You must capture again.');
        } else if (result.state.matchStatus === MATCH_STATUS.ENDED) {
          setStatusBanner(formatOutcomeReason(result.state.endReason));
        } else {
          const nextName =
            result.state.activeTurn === 'white'
              ? players.bottom.name
              : players.top.name;
          const mustCapture = hasAnyCaptureAvailable(
            result.state.board,
            result.state.activeTurn
          );
          setStatusBanner(
            mustCapture
              ? `${nextName}'s turn — capture is mandatory.`
              : `${nextName}'s turn.`
          );
        }
        return;
      }

      const current = matchStateRef.current;
      if (current.captureChain?.lockedPiece) {
        setStatusBanner('You must capture with the highlighted piece.');
        return;
      }
      const next = selectSquareInMatchState(current, row, col);
      matchStateRef.current = next;
      setMatchState(next);

      if (piece && piece.color === current.activeTurn && next.legalMovesForSelected.length === 0) {
        const mustCapture = hasAnyCaptureAvailable(current.board, current.activeTurn);
        setStatusBanner(
          mustCapture
            ? 'You must capture with another piece.'
            : 'Selected piece has no legal moves.'
        );
      }
    },
    [
      canMovePieces,
      clockBeforeMove,
      clockAdvance,
      isOnline,
      setVisualMove,
      applyServerMatch,
      players.bottom.name,
      players.top.name,
    ]
  );

  const handleCopyRoomCode = async () => {
    if (!activeRoomCode) return;
    try {
      await navigator.clipboard.writeText(activeRoomCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      setCopiedCode(false);
    }
  };

  const handleResignClick = () => {
    if (!isPlaying) {
      setStatusBanner('Cannot resign unless a match is actively in progress.');
      return;
    }
    setConfirmModal('resign');
  };

  const handleRestartClick = () => {
    if (isPreMatch) {
      resetTimersAndState(
        MATCH_STATUS.WAITING,
        'Board reset to initial position. Ready to start.'
      );
      return;
    }
    setConfirmModal('restart');
  };

  const teardownOnlineSession = useCallback(async () => {
    const session = socketRoomRef.current;
    if (session) {
      await session.request(SOCKET_EVENTS.ROOM_LEAVE);
      session.stop({ leave: false });
      socketRoomRef.current = null;
    }
    setPeerConnected(false);
    setLocalReady(false);
    setRemoteReady(false);
    setPendingMoveAck(false);
    activeMatchIdRef.current = null;
    stateVersionRef.current = 0;
    setRemoteIdentity(null);
    setPeerPhase('closed');
    setPeerStatusLabel('Disconnected');
  }, []);

  const handleConfirmAction = async () => {
    if (confirmModal === 'restart') {
      if (isOnline) {
        if (matchStateRef.current.matchStatus === MATCH_STATUS.ENDED) {
          social.request('rematch');
          setStatusBanner('Rematch offer sent.');
        } else {
          setStatusBanner('An online match can only restart after both players agree to a rematch.');
        }
      } else {
        resetTimersAndState(
          MATCH_STATUS.WAITING,
          'Match reset. Timers restored to 10:00 — press START MATCH.'
        );
      }
    } else if (confirmModal === 'resign') {
      if (isOnline) {
        const response = await socketRoomRef.current?.request(SOCKET_EVENTS.MATCH_RESIGN, {
          matchId: activeMatchIdRef.current,
        });
        if (response?.match) applyServerMatch(response.match);
      } else {
        if (!clockBeforeMove()) { setConfirmModal(null); return; }
        clockStop();
        const loser = activeTurn;
        const resigned = resignMatchState(matchStateRef.current, loser);
        matchStateRef.current = resigned;
        setMatchState(resigned);
        setStatusBanner(
          loser === 'white'
            ? `${players.bottom.name} resigned.`
            : `${players.top.name} resigned.`
        );
      }
    } else if (confirmModal === 'leave') {
      await teardownOnlineSession();
      exitGuard.allowExit();
      navigate('/');
      return;
    }
    setConfirmModal(null);
  };

  const handleRetryConnection = () => {
    setOnlineErrorModal(null);
    setRetryNonce((prev) => prev + 1);
  };

  const handleLeaveFromErrorModal = async () => {
    setOnlineErrorModal(null);
    await teardownOnlineSession();
    exitGuard.allowExit();
    navigate('/');
  };

  const handleChatSend = (text) => {
    const session = socketRoomRef.current;
    if (!isOnline || !socketService.isConnected() || !session) return false;
    const id = globalThis.crypto?.randomUUID?.() || createMessageId('chat');
    session.request(SOCKET_EVENTS.CHAT_SEND, { id, text });
    return true;
  };

  const modeTitle =
    mode === MODES.LOCAL
      ? 'Local Match'
      : isHost
        ? 'Private Table · Host'
        : 'Private Table · Guest';

  const topTurnLabel = useMemo(() => {
    if (matchStatus === MATCH_STATUS.WAITING) {
      return isOnline ? 'WAITING FOR MATCH' : 'READY TO PLAY';
    }
    if (matchStatus === MATCH_STATUS.ENDED) return 'MATCH ENDED';
    if (isOnline) {
      return isMyTurn ? `YOUR TURN (${localColor.toUpperCase()})` : "OPPONENT'S TURN";
    }
    return activeTurn === 'white'
      ? `${players.bottom.name.toUpperCase()}'S TURN`
      : `${players.top.name.toUpperCase()}'S TURN`;
  }, [matchStatus, isOnline, isMyTurn, localColor, activeTurn, players.bottom.name, players.top.name]);

  const contextualHint = useMemo(() => {
    if (signalingWarning) return signalingWarning;
    if (isOnline && !peerConnected) {
      return peerPhase === 'disconnected' ? 'Connection lost' : 'Waiting for opponent';
    }
    if (isOnline && isPlaying) {
      if (pendingMoveAck) return 'Confirming move...';
      if (isMyTurn) {
        const mustCapture = hasAnyCaptureAvailable(board, localColor);
        return mustCapture ? 'You must capture' : `Your turn · Play as ${localColor === 'white' ? 'White' : 'Black'}`;
      }
      return "Opponent's turn";
    }
    return statusBanner;
  }, [signalingWarning, isOnline, peerConnected, peerPhase, isPlaying, pendingMoveAck, isMyTurn, board, localColor, statusBanner]);

  const hostReady = isHost ? localReady : remoteReady;
  const guestReady = isHost ? remoteReady : localReady;

  const displayPlayers = (isOnline ? localOrientation.bottom !== localColor : localOrientation.bottom === 'black')
    ? { bottom: players.top, top: players.bottom } : players;

  const renderPlayerCard = (player, side) => {
    const isTurn = isPlaying && activeTurn === player.color;
    const timerValue = player.color === 'white' ? whiteTime : blackTime;

    return (
      <PlayerCard
        name={player.name}
        role={player.role}
        color={player.color}
        initials={player.initials}
        avatarUrl={player.avatarUrl}
        isRegistered={player.isRegistered}
        isOnline={isOnline}
        isActive={isTurn}
        statusLabel={player.statusLabel}
        statusTone={player.statusTone}
        side={side}
        turnText={isOnline && player.isLocal ? t('yourTurn') : t('turn')}
        timerText={formatClock(timerValue)}
      />
    );
  };

  return (
    <div
      className={[
        'game-page',
        `game-page--${mode}`,
        `game-page--${matchStatus}`,
        isFocusMode ? 'game-page--focus' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <AnimatePresence>
        {toastNotification && (
          <motion.div
            key={toastNotification.id}
            className="match-toast"
            role="status"
            aria-live="polite"
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: -48, scale: 0.98 }
            }
            animate={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 1, y: 0, scale: 1 }
            }
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: -44, scale: 0.98 }
            }
            transition={{
              duration: prefersReducedMotion ? 0.18 : 0.38,
              ease: [0.22, 1, 0.36, 1],
            }}
          >
            <Trophy className="match-toast__icon" size={16} strokeWidth={1.9} aria-hidden="true" />
            <span className="match-toast__text">{label(toastHeadline)}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <EventToasts toast={events.toast} dismiss={events.dismiss} />
      <div className="game-bg" aria-hidden="true">
        <div className="game-bg__image" />
        <div className="game-bg__overlay" />
        <div className="game-bg__vignette" />
      </div>

      {!isFocusMode && (
        <motion.header
          className="game-topbar"
          initial={prefersReducedMotion ? false : { opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        >
          <Link to="/" className="game-brand" aria-label={t('home')}>
            <img
              src="/images/logochecker.png"
              alt=""
              className="game-brand__logo"
            />
            <span className="game-brand__text">
              <span className="game-brand__title">DRAUGHTS</span>
              <span className="game-brand__subtitle">{label(modeTitle)}</span>
            </span>
          </Link>

          {isOnline ? (
            <div className="topbar-room" aria-label={t('roomInfo')}>
              <div className="topbar-room__meta">
                <span className="topbar-room__label">{t('roomCode')}</span>
                <span className="topbar-room__code">{activeRoomCode || '------'}</span>
              </div>

              <button
                type="button"
                className="topbar-copy-btn"
                onClick={handleCopyRoomCode}
                disabled={!activeRoomCode}
                title={t('copyCode')}
                aria-label={t('copyCode')}
              >
                {copiedCode ? <Check size={15} /> : <Copy size={15} />}
              </button>

              <span className="topbar-peer-badge" title={label(signalingWarning || peerStatusLabel)}>
                <span
                  className={`status-dot status-dot--${
                    peerConnected ? 'connected' : peerPhase === 'error' ? 'error' : 'pending'
                  }`}
                  aria-hidden="true"
                />
                <span>{label(peerStatusLabel)}</span>
              </span>
            </div>
          ) : (
            <div className="topbar-turn-badge" role="status">
              <span
                className={`piece-indicator piece-indicator--${isPlaying ? activeTurn : 'white'}`}
                aria-hidden="true"
              />
              <span>{label(topTurnLabel)}</span>
            </div>
          )}

          <div className="topbar-actions">
            {isOnline && (
              <motion.button
                type="button"
                className="leave-room-btn"
                onClick={() => setConfirmModal('leave')}
                whileHover={prefersReducedMotion ? undefined : { y: -1 }}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
              >
                <LogOut size={15} strokeWidth={1.7} />
                <span>{t('leaveRoom')}</span>
              </motion.button>
            )}
          </div>
        </motion.header>
      )}

      <main className={`game-arena ${isOnline ? 'game-arena--online' : 'game-arena--local'}`}>
        {!isFocusMode && (
          <div className="game-col game-col--left">
            {renderPlayerCard(isOnline ? displayPlayers.bottom : displayPlayers.bottom, 'left')}

            <motion.section
              className="game-controls"
              aria-label={t('gameControls')}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            >
              {isPlaying && <button
                type="button"
                className="game-control-btn"
                onClick={handleResignClick}
                disabled={!isPlaying}
                title={!isPlaying ? t('matchNotActive') : t('resignCurrent')}
              >
                <Flag size={16} strokeWidth={1.7} />
                <span>{t('resign')}</span>
              </button>}

              {!isOnline && <button
                type="button"
                className={`game-control-btn ${isOnline ? 'game-control-btn--disabled' : ''}`}
                onClick={handleRestartClick}
                disabled={isOnline}
                aria-disabled={isOnline}
                title={
                  isOnline
                    ? t('restartDisabled')
                    : isPreMatch
                      ? t('resetInitial')
                      : t('restartStart')
                }
              >
                <RotateCcw size={16} strokeWidth={1.7} />
                <span>{t('restart')}</span>
              </button>}

              <BoardFlipControl orientation={localOrientation} />
              <button
                type="button"
                className="game-control-btn"
                onClick={() => setIsFocusMode(true)}
                title={t('enterFocus')}
                aria-label={t('enterFocus')}
                aria-pressed={isFocusMode}
              >
                <Maximize size={16} strokeWidth={1.7} />
                <span>{t('focusMode')}</span>
              </button>
            </motion.section>
            {isOnline && peerConnected && <SocialActions social={social} phase={matchStatus} />}
          </div>
        )}

        <motion.section
          className="board-stage"
          aria-label={t('boardArea')}
          initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className={isFocusMode ? 'focus-stack' : 'board-stage__inner'}>
            {isFocusMode && (
              <motion.div
                className="focus-hud"
                role="status"
                aria-label={t('focusTurns')}
                initial={prefersReducedMotion ? false : { opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              >
                <div
                  className={`focus-hud__timer ${
                    isPlaying && activeTurn === displayPlayers.bottom.color ? 'focus-hud__timer--active' : ''
                  }`}
                >
                  <span className={`piece-indicator piece-indicator--${displayPlayers.bottom.color}`} aria-hidden="true" />
                  <span className="focus-hud__player">{label(displayPlayers.bottom.name)}</span>
                  <span className="focus-hud__clock">
                    {formatClock(displayPlayers.bottom.color === 'white' ? whiteTime : blackTime)}
                  </span>
                </div>

                <div className="focus-hud__turn">
                  <span>{label(topTurnLabel)}</span>
                </div>

                <div
                  className={`focus-hud__timer ${
                    isPlaying && activeTurn === displayPlayers.top.color ? 'focus-hud__timer--active' : ''
                  }`}
                >
                  <span className={`piece-indicator piece-indicator--${displayPlayers.top.color}`} aria-hidden="true" />
                  <span className="focus-hud__player">{label(displayPlayers.top.name)}</span>
                  <span className="focus-hud__clock">
                    {formatClock(displayPlayers.top.color === 'white' ? whiteTime : blackTime)}
                  </span>
                </div>
              </motion.div>
            )}

            {isFocusMode && <BoardFlipControl orientation={localOrientation} />}
            <motion.div
              layout={!prefersReducedMotion}
              className="board-frame"
              data-phase={matchStatus}
              data-can-move={canMovePieces}
              data-active-turn={activeTurn}
              data-end-reason={endReason || ''}
              data-peer-phase={peerPhase}
              data-orientation={boardOrientation}
              transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="board-frame__rim-glow" aria-hidden="true" />
              <CheckersBoard
                board={board}
                activeTurn={activeTurn}
                ariaLabel={t('checkersBoard')}
                isInteractive={canMovePieces}
                selectedSquare={selectedSquare}
                legalMoves={legalMovesForSelected}
                lockedPiece={captureChain?.lockedPiece || null}
                orientation={boardOrientation}
                local={!isOnline}
                lastMove={captureChain ? visualMove : matchState.moveHistory.at(-1)}
                movement={visualMove}
                onSquareClick={handleBoardSquareClick}
              />

              <AnimatePresence>
                {isPreMatch && !isOnline && (
                  <motion.div
                    className="board-prematch-overlay"
                    initial={prefersReducedMotion ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={prefersReducedMotion ? undefined : { opacity: 0 }}
                    transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <div className="match-time-start">
                    <MatchTimeSelector minutes={minutes} onChange={value => { setMinutes(value); clockReset(value); }} />
                    <motion.button
                      type="button"
                      className="start-match-btn"
                      onClick={handleStartMatch}
                      initial={prefersReducedMotion ? false : { opacity: 0, y: 10, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8, scale: 0.96 }}
                      whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                      transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <Play size={16} strokeWidth={1.9} />
                      <span>{t('startMatch')}</span>
                    </motion.button>
                    </div>
                  </motion.div>
                )}

                {isPreMatch && isOnline && (
                  <motion.div
                    className="board-prematch-overlay"
                    initial={prefersReducedMotion ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={prefersReducedMotion ? undefined : { opacity: 0 }}
                    transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                  >
                    <div className="online-lobby-card" role="region" aria-label={t('readiness')}>
                      <div className="online-lobby-card__header">
                        <span
                          className={`status-dot status-dot--${peerConnected ? 'connected' : 'pending'}`}
                          aria-hidden="true"
                        />
                        <span>{peerConnected ? t('connected') : label(peerStatusLabel)}</span>
                      </div>

                      <MatchTimeSelector minutes={minutes} disabled />
                      <div className="online-ready-row">
                        <span className="online-ready-pill">
                          {t('hostWhite')} <strong>{hostReady ? t('ready') : t('notReady')}</strong>
                        </span>
                        <span className="online-ready-pill">
                          {t('guestBlack')} <strong>{guestReady ? t('ready') : t('notReady')}</strong>
                        </span>
                      </div>

                      <button
                        type="button"
                        className={`online-ready-btn ${localReady ? 'online-ready-btn--active' : ''}`}
                        onClick={handleToggleReady}
                        disabled={!peerConnected}
                      >
                        <UserCheck size={16} strokeWidth={1.8} />
                        <span>{localReady ? t('readyConfirmed') : t('confirmReady')}</span>
                      </button>

                      {isHost ? (
                        <button
                          type="button"
                          className="start-match-btn"
                          onClick={handleStartMatch}
                          disabled={!canHostStartMatch}
                        >
                          <Play size={16} strokeWidth={1.9} />
                          <span>{t('startMatch')}</span>
                        </button>
                      ) : (
                        <p className="online-lobby-card__hint">
                          {peerConnected && localReady && hostReady
                            ? t('readyBoth')
                            : t('confirmHostLong')}
                        </p>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>

            {isFocusMode && (
              <motion.button
                type="button"
                className="exit-focus-btn"
                onClick={() => setIsFocusMode(false)}
                initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              >
                <Minimize2 size={16} strokeWidth={1.8} />
                <span>{t('exitFocus')}</span>
              </motion.button>
            )}
          </div>

          {contextualHint && !isFocusMode && (
            <div className="game-status-banner" role="status">
              <Info size={14} strokeWidth={1.8} />
              <span>{label(contextualHint)}</span>
            </div>
          )}
        </motion.section>

        {!isFocusMode && (
          <div className="game-col game-col--right">
            {renderPlayerCard(displayPlayers.top, 'right')}

            <MoveHistory moves={matchState.moveHistory.map(move => `${move.player === 'white' ? 'W' : 'B'} ${String.fromCharCode(97 + move.from.col)}${8 - move.from.row}–${String.fromCharCode(97 + move.to.col)}${8 - move.to.row}${move.promoted ? ' ♛' : ''}`)} />
            {isOnline && (
              <GameChat
                opponentName={isHost ? t('guest') : t('host')}
                connected={peerConnected}
                messages={chat.messages}
                draft={chat.draft}
                setDraft={chat.setDraft}
                open={chat.open}
                setOpen={chat.setOpen}
                unread={chat.unread}
                typing={chat.typing}
                onSend={handleChatSend}
              />
            )}
          </div>
        )}
      </main>

      {!isFocusMode && (
        <footer className="game-footer">
          <span className="game-footer__quote">
            {t('footer')}
          </span>
        </footer>
      )}

      <MatchExitDialog blocker={exitGuard.blocker} />
      <Modal
        isOpen={confirmModal === 'resign'}
        onClose={() => setConfirmModal(null)}
        title={t('resignMatch')}
        description="Concede the current table to your opponent?"
        size="sm"
      >
        <div className="game-modal-actions">
          <button type="button" className="btn-primary" onClick={handleConfirmAction}>
            {t('confirmResign')}
          </button>
          <button type="button" className="btn-secondary" onClick={() => setConfirmModal(null)}>
            {t('cancel')}
          </button>
        </div>
      </Modal>

      <Modal
        isOpen={confirmModal === 'restart'}
        onClose={() => setConfirmModal(null)}
        title={t('restartMatch')}
        description="Reset the board, return timers to 10:00, and go back to START MATCH?"
        size="sm"
      >
        <div className="game-modal-actions">
          <button type="button" className="btn-primary" onClick={handleConfirmAction}>
            {t('restartTable')}
          </button>
          <button type="button" className="btn-secondary" onClick={() => setConfirmModal(null)}>
            {t('cancel')}
          </button>
        </div>
      </Modal>

      <Modal
        isOpen={confirmModal === 'leave'}
        onClose={() => setConfirmModal(null)}
        title={t('leaveRoom')}
        description="Close the P2P connection and return to the DRAUGHTS homepage?"
        size="sm"
      >
        <div className="game-modal-actions">
          <button type="button" className="btn-primary" onClick={handleConfirmAction}>
            {t('leaveRoom')}
          </button>
          <button type="button" className="btn-secondary" onClick={() => setConfirmModal(null)}>
            {t('stay')}
          </button>
        </div>
      </Modal>

      <Modal
        isOpen={Boolean(onlineErrorModal)}
        onClose={handleLeaveFromErrorModal}
        title={onlineErrorModal?.title || t('connectionErrorTitle')}
        description={onlineErrorModal?.message || ''}
        size="sm"
      >
        <div className="game-modal-actions">
          {onlineErrorModal?.recoverable && (
            <button type="button" className="btn-primary" onClick={handleRetryConnection}>
              {t('retryConnection')}
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={handleLeaveFromErrorModal}>
            {t('returnMenu')}
          </button>
        </div>
      </Modal>

    </div>
  );
};

const Game = ({ mode: routeMode }) => {
  const { t } = useI18n();
  const location = useLocation();
  const { roomCode: routeCode } = useParams();
  const requestedMode = location.state?.mode;
  const roomCode = normalizeRoomCode(routeCode);
  const mode = routeMode === 'local'
    ? MODES.LOCAL
    : routeMode === 'online'
      ? requestedMode ?? MODES.JOIN
      : null;

  const valid = mode === MODES.LOCAL ||
    ((mode === MODES.CREATE || mode === MODES.JOIN) && isValidRoomCode(roomCode));

  if (!valid) {
    return (
      <main className="game-page">
        <p>{t('unableGame')}</p>
        <Link to="/">{t('backHome')}</Link>
      </main>
    );
  }

  return <GameSession key={`${mode}:${roomCode}`} mode={mode} roomCode={roomCode} />;
};

export default Game;
