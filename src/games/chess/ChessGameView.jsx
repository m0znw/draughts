/* eslint-disable react-hooks/immutability -- The controller holds the mutable match instance. */
import MatchTimeSelector from '../../platform/ui/MatchTimeSelector';
import { useMatchClock } from '../../platform/ui/useMatchClock';
import { formatClock, normalizeMinutes } from '../../logic/matchClock';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Check, Copy, Flag, History, Info, LogOut, Maximize,
  Minimize2, Play, RotateCcw, Scale, Trophy, UserCheck } from 'lucide-react';
import GameChat from '../../Components/GameChat';
import PlayerCard from '../../Components/PlayerCard';
import { useAuth } from '../../auth/useAuth';
import { getIdentityInitials } from '../../services/socketEvents';
import { useMatchChat } from '../../platform/ui/useMatchChat';
import { useEventToasts, useMatchEvents } from '../../platform/ui/useEventToasts';
import { useChessAudio } from '../../platform/audio/useGameAudio';
import { useI18n } from '../../platform/i18n/i18n';
import EventToasts from '../../platform/ui/EventToasts';
import { useSocialActions } from '../../platform/ui/useSocialActions';
import SocialActions from '../../platform/ui/SocialActions';
import Modal from '../../Components/Modal';
import { createRoomSessionConfig } from '../../services/roomService';
import { socketService } from '../../services/socketService';
import { GAME_TYPES, SOCKET_EVENTS, createRequestId } from '../../services/socketEvents';
import { SocketRoomSession } from '../../services/socketRoomSession';
import { ChessMatch } from './logic/chessMatch';
import { coordsToAlgebraic } from './logic/chessEngine';
import ChessBoard from './components/ChessBoard';
import BoardFlipControl from '../../Components/BoardFlipControl';
import { MatchExitDialog } from '../../platform/ui/MatchExitGuard';
import { useMatchExitGuard } from '../../platform/ui/useMatchExitGuard';
import { useLocalOrientation } from '../../Components/BoardEffects';
import PromotionModal from './components/PromotionModal';
import '../../styles/Game.css';
import './ChessGameView.css';

const titleCase = (value) => value.charAt(0).toUpperCase() + value.slice(1);
const reasons = {
  timeout: 'Time expired', checkmate: 'Checkmate', stalemate: 'Stalemate', resignation: 'Resignation',
  dead_position: 'Dead position', threefold_repetition: 'Threefold repetition',
  fivefold_repetition: 'Fivefold repetition', fifty_move_rule: 'Fifty-move rule',
  seventy_five_move_rule: 'Seventy-five-move rule',
};
const RETRYABLE_CONNECTION_ERRORS = new Set([
  'CONNECTION_ERROR', 'RECONNECT_FAILED', 'REQUEST_TIMEOUT', 'NOT_CONNECTED',
]);

export default function ChessGameView({ mode: routeMode = 'local' }) {
  const { t, label } = useI18n();
  const { identity } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { roomCode: routeCode } = useParams();
  const mode = routeMode === 'local' ? 'local' : location.state?.mode === 'create' ? 'create' : 'join';
  const online = mode !== 'local';
  const host = mode === 'create';
  const [roomSeat, setRoomSeat] = useState(() => ({
    color: host ? 'white' : 'black',
    role: host ? 'host' : 'guest',
  }));
  const [roomCode, setRoomCode] = useState(routeCode || '');
  const [snapshot, setSnapshot] = useState(() => new ChessMatch().snapshot());
  const [lobby, setLobby] = useState({
    connected: false, verified: false, ready: false, otherReady: false, pending: false,
  });
  const [selected, setSelected] = useState(null);
  const [legal, setLegal] = useState([]);
  const [promotion, setPromotion] = useState(null);
  const [claimOptions, setClaimOptions] = useState(null);
  const [focus, setFocus] = useState(false);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState('');
  const [phase, setPhase] = useState('Connecting');
  const [retry, setRetry] = useState(0);
  const [copied, setCopied] = useState(false);
  const [minutes, setMinutes] = useState(() => normalizeMinutes(location.state?.minutes));
  const clock = useMatchClock({ minutes, online, onTimeout: color => {
    const match = controller.current?.match;
    if (!match?.finish('resign', color)) return;
    match.engine.state.terminal = { type: 'timeout', winner: color === 'white' ? 'black' : 'white', reason: 'timeout' };
    setSnapshot(match.snapshot());
  } });
  const { reset: clockReset, start: clockStart, beforeMove: clockBeforeMove, advance: clockAdvance, stop: clockStop, sync: clockSync } = clock;
  const controller = useRef(null);
  const sessionRef = useRef(null);
  const myColorRef = useRef(host ? 'white' : 'black');
  const myRoleRef = useRef(host ? 'host' : 'guest');
  const applyServerMatchRef = useRef(null);
  const applyServerRoomRef = useRef(null);
  const events = useEventToasts();
  useChessAudio(snapshot);
  const sessionKey = [mode, routeCode, retry].join(':');
  const chat = useMatchChat({
    active: online && lobby.connected && lobby.verified, visible: !focus, notify: events.notify,
    sendTyping: value => socketService.sendTyping(value),
  });
  const { receive: receiveChat, receiveTyping, reset: resetChat } = chat;
  const social = useSocialActions({
    sessionKey, phase: snapshot.phase, notify: events.notify,
    send: packet => {
      const session = sessionRef.current;
      const current = controller.current;
      if (!session || !current?.matchId || !socketService.isConnected()) return false;
      session.request(SOCKET_EVENTS.MATCH_SOCIAL, { matchId: current.matchId, ...packet });
      return true;
    },
    onAccept: () => {},
  });
  const { receive: receiveSocial } = social;
  const { reset: resetEvents } = events;
  const [remoteIdentity, setRemoteIdentity] = useState(null);
  useMatchEvents({ enabled: online, connected: lobby.connected && lobby.verified,
    ready: lobby.otherReady, phase: snapshot.phase, notify: events.notify, sessionKey });


  /* The session is an external resource. Its initial snapshot and UI state are
     published together when the resource is replaced. */
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    let live = true;
    const clearSelection = () => { setSelected(null); setLegal([]); setPromotion(null); };
    const update = match => {
      if (!live) return;
      setSnapshot(match.snapshot());
      clearSelection();
    };
    resetChat();
    resetEvents();
    setNotice('');
    clockReset(normalizeMinutes(location.state?.minutes));
    setLobby({ connected: false, verified: false, ready: false, otherReady: false, pending: false });
    setRemoteIdentity(null);
    myColorRef.current = host ? 'white' : 'black';
    myRoleRef.current = host ? 'host' : 'guest';
    setRoomSeat({ color: myColorRef.current, role: myRoleRef.current });
    applyServerMatchRef.current = null;
    applyServerRoomRef.current = null;
    if (online && retry > 0) {
      socketService.connect({ mode: identity?.kind === 'registered' ? 'registered' : 'guest' });
    }
    if (!online) {
      const match = new ChessMatch();
      controller.current = { match };
      update(match);
      return () => {
        live = false;
        controller.current = null;
      };
    }
    const config = createRoomSessionConfig({ mode, roomCode: routeCode });
    if (!config.ok) {
      setModal({ title: 'INVALID ROOM CODE', description: config.errorMessage });
      return () => { live = false; };
    }
    setRoomCode(config.roomCode);
    setModal(null);
    const match = new ChessMatch();
    controller.current = { match, matchId: null, stateVersion: 0, pending: false };
    update(match);

    const applyRoom = (room, assignedColor) => {
      if (!live || !room?.players) return;
      setMinutes(normalizeMinutes(room.minutes));
      if (room.status === 'waiting') clockReset(normalizeMinutes(room.minutes));
      const myColor = assignedColor || myColorRef.current;
      const otherColor = myColor === 'white' ? 'black' : 'white';
      const mine = room.players[myColor];
      const opponent = room.players[otherColor];
      myColorRef.current = myColor;
      myRoleRef.current = mine?.role || myRoleRef.current;
      setRoomSeat({ color: myColor, role: myRoleRef.current });
      setRemoteIdentity(opponent?.identity || null);
      setLobby(current => ({
        connected: Boolean(mine?.connected && opponent?.connected),
        verified: room.game === GAME_TYPES.CHESS && Boolean(mine),
        ready: Boolean(mine?.ready),
        otherReady: Boolean(opponent?.ready),
        pending: current.pending,
      }));
      if (room.code) setRoomCode(room.code);
      if (mine?.connected && opponent?.connected) {
        setPhase('Connected');
        setNotice('');
      } else {
        setPhase(opponent ? 'Reconnecting' : 'Waiting for opponent');
      }
    };

    const applyMatch = serverMatch => {
      if (!live || serverMatch?.game !== GAME_TYPES.CHESS || !serverMatch.state) return;
      const current = controller.current;
      const version = Number(serverMatch.stateVersion) || 0;
      if (current?.matchId === serverMatch.matchId && version < current.stateVersion) return;
      clockSync(serverMatch);
      if (current?.matchId === serverMatch.matchId && version === current.stateVersion) return;
      try {
        const target = current?.match || new ChessMatch();
        target.restore(serverMatch.state);
        controller.current = {
          ...current,
          match: target,
          matchId: serverMatch.matchId,
          stateVersion: version,
          pending: false,
        };
        setSnapshot(target.snapshot());
        setLobby(state => ({ ...state, pending: false }));
        clearSelection();
        if (target.phase === 'ended') setNotice('');
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'Could not synchronize the chess match.');
      }
    };
    applyServerRoomRef.current = applyRoom;
    applyServerMatchRef.current = applyMatch;

    const session = new SocketRoomSession({
      game: GAME_TYPES.CHESS,
      minutes: normalizeMinutes(location.state?.minutes),
      mode,
      roomCode: config.roomCode,
      service: socketService,
      onStatus: ({ status, error }) => {
        if (!live) return;
        if (status === 'connected') {
          setPhase('Connected to server');
          setNotice('');
        } else if (status === 'reconnecting' || status === 'connecting') {
          setPhase(status === 'connecting' ? 'Connecting' : 'Reconnecting');
        } else if (status === 'error') {
          setPhase('Connection error');
          if (RETRYABLE_CONNECTION_ERRORS.has(error?.code)) {
            setModal({
              title: 'CONNECTION ERROR',
              description: error.message || 'Could not reconnect to the game server.',
              recoverable: true,
            });
          } else if (error?.message) {
            setNotice(error.message);
          }
        }
      },
      onJoined: response => {
        if (!live) return;
        myColorRef.current = response.myColor || myColorRef.current;
        myRoleRef.current = response.role || myRoleRef.current;
        setRoomCode(response.room?.code || config.roomCode);
        setPhase('Connected');
        setNotice('');
        if (response.room) applyRoom(response.room, response.myColor);
      },
      onRoom: applyRoom,
      onMatchStarted: (serverMatch, room) => {
        if (room) applyRoom(room, session.myColor);
        applyMatch(serverMatch);
      },
      onMatchState: applyMatch,
      onMatchEnded: applyMatch,
      onMatchReset: room => {
        if (!live) return;
        const nextMatch = new ChessMatch();
        controller.current = { match: nextMatch, matchId: null, stateVersion: 0, pending: false };
        update(nextMatch);
        setLobby({ connected: false, verified: true, ready: false, otherReady: false, pending: false });
        if (room) applyRoom(room, session.myColor);
      },
      onPlayer: event => {
        if (!live) return;
        if (event === SOCKET_EVENTS.PLAYER_DISCONNECTED) setNotice('Opponent disconnected.');
        else if (event === SOCKET_EVENTS.PLAYER_RECONNECTED) setNotice('');
        else if (event === SOCKET_EVENTS.PLAYER_LEFT) setNotice('Opponent left the room.');
      },
      onChat: message => receiveChat({
        ...message,
        mine: message?.senderColor === myColorRef.current,
      }),
      onTyping: payload => receiveTyping(payload?.typing === true),
      onSocial: payload => {
        if (payload?.matchId === controller.current?.matchId) receiveSocial(payload);
      },
      onError: error => {
        if (!live) return;
        const message = error?.message || 'Could not connect to the chess room.';
        if (['ROOM_NOT_FOUND', 'ROOM_FULL', 'ROOM_ALREADY_EXISTS', 'ROOM_GAME_MISMATCH',
          'INVALID_ROOM_CODE', 'ROOM_CLOSED'].includes(error?.code)) {
          setModal({ title: 'CONNECTION ERROR', description: message, recoverable: false });
        } else if (RETRYABLE_CONNECTION_ERRORS.has(error?.code)) {
          setModal({ title: 'CONNECTION ERROR', description: message, recoverable: true });
        } else {
          setNotice(message);
        }
      },
    });
    sessionRef.current = session;
    session.start();
    return () => {
      live = false;
      session.stop();
      sessionRef.current = null;
      controller.current = null;
      applyServerMatchRef.current = null;
      applyServerRoomRef.current = null;
    };
  }, [online, host, mode, routeCode, retry, identity, location.state?.minutes, clockReset, clockSync, resetChat, resetEvents, receiveChat, receiveTyping, receiveSocial]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (!focus) return undefined;
    const onKey = event => { if (event.key === 'Escape') setFocus(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focus]);

  const refreshLocal = () => {
    setSnapshot(controller.current.match.snapshot());
    setSelected(null);
    setLegal([]);
    setPromotion(null);
  };
  const play = input => {
    const current = controller.current;
    if (!current) return;
    if (online) {
      if (current.pending || !current.matchId) return;
      const session = sessionRef.current;
      if (!session) return;
      current.pending = true;
      setLobby(state => ({ ...state, pending: true }));
      session.request(SOCKET_EVENTS.MATCH_MOVE, {
        matchId: current.matchId,
        stateVersion: current.stateVersion,
        move: input,
      }).then(response => {
        if (response.ok) applyServerMatchRef.current?.(response.match);
        else {
          if (controller.current) controller.current.pending = false;
          setLobby(state => ({ ...state, pending: false }));
          setNotice(response.error?.message || 'Move could not be played.');
          if (['STALE_STATE_VERSION', 'NOT_YOUR_TURN'].includes(response.error?.code)) {
            session.request(SOCKET_EVENTS.ROOM_SYNC).then(sync => {
              if (!sync.ok) {
                setNotice(sync.error?.message || 'Could not synchronize the chess match.');
                return;
              }
              applyServerRoomRef.current?.(sync.room, session.myColor);
              applyServerMatchRef.current?.(sync.match);
            });
          }
        }
      });
    } else if (!clockBeforeMove()) return;
    else if (!current.match.move(input).ok) {
      setNotice('Move could not be played.');
      return;
    } else {
      clockAdvance(current.match.engine.getTurn(), current.match.phase === 'ended');
      refreshLocal();
    }
    setNotice('');
    setSelected(null);
    setLegal([]);
    setPromotion(null);
  };
  const interactive = snapshot.phase === 'playing' && (!online ||
    (lobby.connected && lobby.verified && !lobby.pending && snapshot.turn === roomSeat.color));
  const squareClick = square => {
    if (!interactive || !controller.current) return;
    const candidates = legal.filter(move => coordsToAlgebraic(move.to.row, move.to.col) === square);
    if (selected && candidates.length) {
      const options = candidates.map(move => move.promotion).filter(Boolean);
      if (options.length) setPromotion({ from: selected, to: square, options });
      else play({ from: selected, to: square });
      return;
    }
    const moves = controller.current.match.engine.getLegalMoves(square);
    setSelected(moves.length ? square : null);
    setLegal(moves);
  };
  const start = async () => {
    if (!controller.current) return;
    if (online) {
      const response = await sessionRef.current?.request(SOCKET_EVENTS.MATCH_START);
      if (!response?.ok) setNotice(response?.error?.message || 'Could not start the match.');
      else {
        applyServerMatchRef.current?.(response.match);
        setNotice('');
      }
    } else if (controller.current.match.start()) { clockStart('white'); refreshLocal(); }
    if (!online) setNotice('');
  };
  const toggleReady = async () => {
    const session = sessionRef.current;
    if (!session) return;
    const response = await session.request(SOCKET_EVENTS.LOBBY_READY, { ready: !lobby.ready });
    if (!response.ok) {
      setNotice(response.error?.message || 'Could not update readiness.');
      return;
    }
    if (response.room) applyServerRoomRef.current?.(response.room, session.myColor);
    setNotice('');
  };
  const reset = () => {
    if (!controller.current) return;
    if (online) return;
    controller.current.match.reset();
    refreshLocal();
    clockReset(minutes);
    setNotice('');
  };
  const confirm = async () => {
    if (modal?.action && controller.current) {
      const action = modal.action;
      if (action === 'restart') reset();
      else if (online) {
        const current = controller.current;
        const event = action === 'resign' ? SOCKET_EVENTS.MATCH_RESIGN : SOCKET_EVENTS.MATCH_DRAW_CLAIM;
        const response = await sessionRef.current?.request(event, {
          matchId: current.matchId,
          ...(action === 'resign' ? {} : {
            action,
            intended: modal.intended,
            stateVersion: current.stateVersion,
          }),
        });
        if (response?.ok) applyServerMatchRef.current?.(response.match);
        else {
          if (response?.error?.match) applyServerMatchRef.current?.(response.error.match);
          setNotice(response?.error?.message || 'This action could not be completed.');
        }
      } else {
        if (!clockBeforeMove()) { setModal(null); return; }
        clockStop();
        controller.current.match.finish(action, snapshot.turn, modal.intended);
        refreshLocal();
      }
    }
    setModal(null);
  };
  const leave = () => { sessionRef.current?.stop(); exitGuard.allowExit(); navigate('/'); };
  const retryConnection = () => {
    setModal(null);
    setPhase('Connecting');
    setRetry(value => value + 1);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(roomCode); setCopied(true); }
    catch { setNotice('Could not copy the room code.'); }
  };
  const sendChat = text => {
    if (!sessionRef.current || !socketService.isConnected()) return false;
    sessionRef.current.request(SOCKET_EVENTS.CHAT_SEND, { id: createRequestId('chess-chat'), text })
      .then(response => {
        if (!response.ok) setNotice(response.error?.message || 'Message could not be sent.');
      });
    return true;
  };
  const result = snapshot.status.terminal;
  const resultText = result ? (result.winner === 'draw' ? t('draw') :
    t('winsFor', { color: label(titleCase(result.winner)) })) +
    ' · ' + label(reasons[result.reason] || result.reason) : '';
  const turnLabel = snapshot.phase === 'waiting' ? t('readyToPlay') : snapshot.phase === 'ended'
    ? t('matchEnded') : t(snapshot.turn === 'white' ? 'whiteToMove' : 'blackToMove') +
      (snapshot.status.isCheck ? ' · ' + t('check') : '');
  const localColor = roomSeat.color;
  const isHost = roomSeat.role === 'host';
  const name = color => online ? (color === localColor ? 'You' : isHost ? 'Guest' : 'Host')
    : color === 'white' ? 'Player 1' : 'Player 2';
  const statusFor = color => !online ? '' : !lobby.connected ? 'Waiting' :
    ((color === localColor ? lobby.ready : lobby.otherReady) ? 'Connected · Ready' : 'Connected');
  const panel = (color, side) => {
    const isLocalColor = color === localColor;
    const resolvedIdentity = online ? (isLocalColor ? identity : remoteIdentity) : null;
    const isRegistered = resolvedIdentity?.kind === 'registered';
    const playerDisplayName = isRegistered ? resolvedIdentity.displayName : name(color);
    const playerInitials = isRegistered
      ? getIdentityInitials(resolvedIdentity.displayName, color === 'white' ? 'W' : 'B')
      : color === 'white' ? 'P₁' : 'P₂';
    const statusText = statusFor(color);
    const statusTone = !online ? 'local' : lobby.connected ? 'connected' : isLocalColor ? 'pending' : 'waiting';
    return (
      <PlayerCard
        color={color}
        name={playerDisplayName}
        role={titleCase(color)}
        initials={playerInitials}
        avatarUrl={isRegistered ? resolvedIdentity.avatarUrl : null}
        isRegistered={isRegistered}
        isOnline={online}
        isActive={snapshot.phase === 'playing' && snapshot.turn === color}
        statusLabel={statusText}
        statusTone={statusTone}
        side={side}
        turnText={online && isLocalColor ? t('yourTurn') : t('turn')}
        timerText={formatClock(clock.remaining[color])}
      />
    );
  };
  const exitGuard = useMatchExitGuard(snapshot.phase === 'playing');
  const localOrientation = useLocalOrientation(snapshot.turn, snapshot.history.length, online ? localColor : null);
  const bottomColor = localOrientation.bottom;
  const topColor = bottomColor === 'white' ? 'black' : 'white';

  return (
    <div className={'game-page chess-game-page ' + (focus ? 'game-page--focus' : '')}>
      <EventToasts toast={events.toast} dismiss={events.dismiss} />
      <div className="game-bg" aria-hidden="true"><div className="game-bg__image" />
        <div className="game-bg__overlay" /><div className="game-bg__vignette" /></div>
      {snapshot.phase === 'ended' && <div className="match-toast" role="status"><Trophy size={16} /> {resultText}</div>}
      {!focus && <header className="game-topbar">
        <Link to="/" className="game-brand" aria-label={t('home')} onClick={event => {
          if (online) { event.preventDefault(); setModal({ title: 'LEAVE ROOM', description: 'Close this room and return to the menu?', leave: true }); }
        }}>
          <img src="/images/logochecker.png" alt="" className="game-brand__logo" />
          <span className="game-brand__text"><span className="game-brand__title">{t('privateChess')}</span>
            <span className="game-brand__subtitle">{online ? t('privateTable') + ' · ' + t(isHost ? 'host' : 'guest') : t('localMatch')}</span></span>
        </Link>
        {online ? <div className="topbar-room">
          <div className="topbar-room__meta"><span className="topbar-room__label">{t('roomCode')}</span>
            <span className="topbar-room__code">{roomCode}</span></div>
          <button type="button" className="topbar-copy-btn" onClick={copy} aria-label={t('copyCode')}>{copied ? <Check size={15} /> : <Copy size={15} />}</button>
          <span className="topbar-peer-badge"><span className={'status-dot status-dot--' + (lobby.connected ? 'connected' : 'pending')} />
            {lobby.verified && lobby.connected ? t('connected') : label(phase)}</span>
        </div> : <div className="topbar-turn-badge" role="status">{turnLabel}</div>}
        <div className="topbar-actions">{online && <>
          {phase === 'Reconnecting' &&
            <button type="button" className="game-control-btn" onClick={retryConnection}>{t('retryConnection')}</button>}
          <button type="button" className="leave-room-btn"
            onClick={() => setModal({ title: 'LEAVE ROOM', description: 'Close this room and return to the menu?', leave: true })}>
            <LogOut size={15} /> {t('leaveRoom')}</button>
        </>}</div>
      </header>}
      <main className={'game-arena ' + (online ? 'game-arena--online' : 'game-arena--local')}>
        {!focus && <div className="game-col game-col--left">
          {panel(bottomColor, 'left')}
          <section className="game-controls" aria-label={t('gameControls')}>
            {snapshot.phase === 'playing' && <button type="button" className="game-control-btn" title={t('resign')}
              onClick={() => setModal({ title: 'RESIGN MATCH', description: 'Concede this match?', action: 'resign' })}><Flag size={16} /><span>{t('resign')}</span></button>}
            {!online && <button type="button" className="game-control-btn" title={t('restart')}
              onClick={() => snapshot.phase === 'waiting' ? reset() : setModal({ title: online ? 'REMATCH' : 'RESTART MATCH',
                description: 'Reset the board and return to the start screen?', action: 'restart' })}><RotateCcw size={16} /><span>{t('restart')}</span></button>}
            <BoardFlipControl orientation={localOrientation} />
            <button type="button" className="game-control-btn" title={t('focusMode')} onClick={() => setFocus(true)}><Maximize size={16} /><span>{t('focusMode')}</span></button>
            {online && lobby.connected && lobby.verified && <SocialActions social={social} phase={snapshot.phase} />}
            {snapshot.phase === 'playing' && (!online || interactive) && <button type="button" className="game-control-btn"
              onClick={() => setClaimOptions(controller.current.match.engine.getDrawClaimOptions())} title={t('claimTitle')}><Scale size={16} /><span>{t('claimTitle')}</span></button>}
          </section>
        </div>}
        <section className="board-stage" aria-label={t('chessBoard')}>
          <div className={focus ? 'focus-stack' : 'board-stage__inner'}>
            {focus && <BoardFlipControl orientation={localOrientation} />}
            {focus && <div className="focus-hud" role="status">{turnLabel}</div>}
            <div className="board-frame">
              <div className="board-frame__rim-glow" aria-hidden="true" />
              <ChessBoard board={snapshot.board} orientation={bottomColor + '-bottom'} selectedSquare={selected}
                legalMoves={legal} interactive={interactive} onSquareClick={squareClick} local={!online} history={snapshot.history} status={snapshot.status} />
              {snapshot.phase === 'waiting' && <div className="board-prematch-overlay">
                {online ? <div className="online-lobby-card">
                  <div className="online-lobby-card__header"><span className={'status-dot status-dot--' +
                    (lobby.verified && lobby.connected ? 'connected' : 'pending')} />
                    {lobby.verified && lobby.connected ? t('connected') : label(phase)}</div>
                  <MatchTimeSelector minutes={minutes} disabled />
                  <div className="online-ready-row">
                    <span className="online-ready-pill">{t('hostWhite')} <strong>{(localColor === 'white' ? lobby.ready : lobby.otherReady) ? t('ready') : t('notReady')}</strong></span>
                    <span className="online-ready-pill">{t('guestBlack')} <strong>{(localColor === 'black' ? lobby.ready : lobby.otherReady) ? t('ready') : t('notReady')}</strong></span>
                  </div>
                  <button type="button" className="online-ready-btn" disabled={!lobby.connected || !lobby.verified}
                    onClick={toggleReady}><UserCheck size={16} /> {lobby.ready ? t('readyConfirmed') : t('confirmReady')}</button>
                  {isHost ? <button type="button" className="start-match-btn" onClick={start}
                    disabled={!lobby.connected || !lobby.verified || !lobby.ready || !lobby.otherReady}><Play size={16} /> {t('startMatch')}</button>
                    : <p className="online-lobby-card__hint">{t('confirmHost')}</p>}
                </div> : <div className="match-time-start">
                  <MatchTimeSelector minutes={minutes} onChange={value => { setMinutes(value); clockReset(value); }} />
                  <button type="button" className="start-match-btn" onClick={start}><Play size={16} /> {t('startMatch')}</button>
                </div>}
              </div>}
            </div>
            {focus && <button type="button" className="exit-focus-btn" onClick={() => setFocus(false)} title={t('exitFocus')}><Minimize2 size={16} /> {t('exitFocus')}</button>}
          </div>
          {!focus && <div className="game-status-banner" role="status"><Info size={14} />
            {resultText || label(notice) || turnLabel}</div>}
        </section>
        {!focus && <div className="game-col game-col--right">
          {panel(topColor, 'right')}
          {online && <GameChat opponentName={isHost ? t('guest') : t('host')} connected={lobby.connected && lobby.verified}
            messages={chat.messages} draft={chat.draft} setDraft={chat.setDraft} onSend={sendChat}
            open={chat.open} setOpen={chat.setOpen} unread={chat.unread} typing={chat.typing} />}
          <section className="chess-history" aria-label={t('moveHistory')}>
            <h2><History size={16} /> {t('moveHistory')}</h2>
            {snapshot.history.length ? <ol>{snapshot.history.map((move, index) =>
              <li key={index}>{index % 2 === 0 ? Math.floor(index / 2) + 1 + '. ' : ''}{move.san}</li>)}</ol>
              : <p>{t('noMoves')}</p>}
          </section>
        </div>}
      </main>
      {!focus && <footer className="game-footer"><span className="game-footer__quote">{t('footer')}</span></footer>}
      <MatchExitDialog blocker={exitGuard.blocker} />
      <PromotionModal isOpen={Boolean(promotion)} onClose={() => setPromotion(null)}>
        <div className="game-modal-actions">{promotion?.options.map(piece =>
          <button type="button" key={piece} className="btn-primary" onClick={() =>
            play({ from: promotion.from, to: promotion.to, promotion: piece })}>
            {t({ q: 'queen', r: 'rook', b: 'bishop', n: 'knight' }[piece])}</button>)}</div>
      </PromotionModal>
      <Modal isOpen={claimOptions !== null} onClose={() => setClaimOptions(null)} title={t('claimTitle')} size="sm">
        {claimOptions?.length ? <div className="game-modal-actions chess-claim-options">{claimOptions.map((option, index) =>
          <button type="button" className="btn-secondary" key={index} onClick={() => {
            setClaimOptions(null);
            setModal({ title: 'CLAIM DRAW', description: option.intended
              ? 'Declare ' + option.intended.from + '–' + option.intended.to +
                (option.intended.promotion ? '=' + option.intended.promotion.toUpperCase() : '') + ' and claim the draw?'
              : 'Claim the draw in the current position?', ...option });
          }}>{option.action === 'threefold' ? t('threefoldReason') : t('fiftyMove')}
            {option.intended ? ' · ' + option.intended.from + '–' + option.intended.to +
              (option.intended.promotion ? '=' + option.intended.promotion.toUpperCase() : '') : ' · Current position'}
          </button>)}</div> : <p>{t('noClaim')}</p>}
      </Modal>
      <Modal isOpen={Boolean(modal)} onClose={() => {
        if (modal?.leave || modal?.title?.includes('CONNECTION') || modal?.title === 'INVALID ROOM CODE') leave();
        else setModal(null);
      }}
        title={modal?.title} description={modal?.description} size="sm">
        <div className="game-modal-actions">
          {modal?.action && <button type="button" className="btn-primary" onClick={confirm}>{t('confirm')}</button>}
          {modal?.leave && <button type="button" className="btn-primary" onClick={leave}>{t('leaveRoom')}</button>}
          {modal?.recoverable && <button type="button" className="btn-primary" onClick={retryConnection}>{t('retryConnection')}</button>}
          <button type="button" className="btn-secondary" onClick={() => {
            if (modal?.title?.includes('CONNECTION') || modal?.title === 'INVALID ROOM CODE') leave();
            else setModal(null);
          }}>{modal?.title?.includes('CONNECTION') || modal?.title === 'INVALID ROOM CODE' ? t('returnMenu') : t('close')}</button>
        </div>
      </Modal>
    </div>
  );
}
