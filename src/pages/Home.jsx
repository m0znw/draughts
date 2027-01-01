import MatchTimeSelector from '../platform/ui/MatchTimeSelector';
import React, { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { motion as Motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Check,
  KeyRound,
  Plus,
  Users,
  Info,
  Grid2X2,
  Crown,
  User,
} from 'lucide-react';
import NavBar from '../Components/NavBar';
import Modal from '../Components/Modal';
import MusicPlayer from '../platform/audio/MusicPlayer';
import SettingsCenter from '../platform/ui/SettingsCenter';
import { useI18n } from '../platform/i18n/i18n';
import { useAuth } from '../auth/useAuth';
import {
  generateRoomCode,
  normalizeRoomCode,
  isValidRoomCode,
} from '../services/roomService';
import '../styles/Home.css';

const ROOM_CODE_LENGTH = 6;
const ROOM_CODE_CHARS_REGEX = /^[A-Z0-9]*$/;
const GAMES = {
  CHECKERS: 'checkers',
  CHESS: 'chess',
};

const GAME_META = {
  [GAMES.CHECKERS]: {
    id: GAMES.CHECKERS,
    title: 'Checkers',
    desc: 'Classic 8×8 draughts with mandatory captures, multi-captures, and king promotion.',
    localPath: '/game/local',
    roomPath: (code) => `/room/${code}`,
    defaultPlayers: {
      local: { white: 'Player 1', black: 'Player 2' },
      create: { white: 'You', black: 'Opponent' },
      join: { white: 'Host', black: 'You' },
    },
  },
  [GAMES.CHESS]: {
    id: GAMES.CHESS,
    title: 'Chess',
    desc: 'Standard chess rules, tactical combinations, castling, promotion, and endgame states.',
    localPath: '/chess/local',
    roomPath: (code) => `/chess/room/${code}`,
    defaultPlayers: {
      local: { white: 'Player 1', black: 'Player 2' },
      create: { white: 'You', black: 'Opponent' },
      join: { white: 'Host', black: 'You' },
    },
  },
};

const Home = () => {
  const { t, label, notice } = useI18n();
  const { status, isAuthenticated, isGuest, identity, authError, refresh, playAsGuest } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const prefersReducedMotion = useReducedMotion();

  const [step, setStep] = useState(location.state?.guestEntry ? 'games' : 'hero'); // 'hero' | 'games' | 'modes'
  const [selectedGame, setSelectedGame] = useState(null); // 'checkers' | 'chess' | null
  const [activeModal, setActiveModal] = useState(null); // 'join' | 'create' | 'about' | null

  const canPlay = isAuthenticated || isGuest;

  const handlePlayAsGuest = () => {
    playAsGuest();
    setStep('games');
  };

  const handleSignIn = () => {
    navigate('/signin');
  };

  const handleSignUp = () => {
    navigate('/signup');
  };

  const handleNavPlay = () => {
    if (canPlay) {
      setStep('games');
    } else {
      setStep('hero');
    }
  };

  // Join room state
  const [roomCode, setRoomCode] = useState('');
  const [joinError, setJoinError] = useState('');
  const [joinNotice, setJoinNotice] = useState('');

  // Create room state
  const [generatedCode, setGeneratedCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [minutes, setMinutes] = useState(15);

  const activeGame = selectedGame || GAMES.CHECKERS;
  const activeGameMeta = GAME_META[activeGame];

  const handleSelectGame = (gameId) => {
    setSelectedGame(gameId);
    setStep('modes');
  };

  const handleLocalPlay = () => {
    const meta = GAME_META[activeGame];
    navigate(meta.localPath, {
      state: {
        game: meta.id,
        mode: 'local',
        initialTurn: 'white',
        players: meta.defaultPlayers.local,
        requiresPeer: false,
      },
    });
  };

  const openJoinModal = () => {
    setRoomCode('');
    setJoinError('');
    setJoinNotice('');
    setActiveModal('join');
  };

  const openCreateModal = () => {
    setCopied(false);
    setMinutes(15);
    setGeneratedCode(generateRoomCode(ROOM_CODE_LENGTH));
    setActiveModal('create');
  };

  const closeModal = () => {
    setActiveModal(null);
    setJoinError('');
    setJoinNotice('');
    setCopied(false);
  };

  const handleRoomCodeChange = (event) => {
    const normalized = normalizeRoomCode(event.target.value).replace(/[^A-Z0-9]/g, '');
    if (!ROOM_CODE_CHARS_REGEX.test(normalized)) return;

    const clipped = normalized.slice(0, ROOM_CODE_LENGTH);
    setRoomCode(clipped);

    if (joinError) setJoinError('');
    if (joinNotice) setJoinNotice('');
  };

  const handleJoinSubmit = (event) => {
    event.preventDefault();

    const normalized = normalizeRoomCode(roomCode);
    if (!normalized) {
      setJoinError('codeRequired');
      setJoinNotice('');
      return;
    }

    if (!isValidRoomCode(normalized) || normalized.length !== ROOM_CODE_LENGTH) {
      setJoinError('codeInvalid');
      setJoinNotice('');
      return;
    }

    const meta = GAME_META[activeGame];
    setJoinError('');
    setJoinNotice('');
    setActiveModal(null);

    navigate(meta.roomPath(normalized), {
      state: {
        game: meta.id,
        mode: 'join',
        roomCode: normalized,
        players: meta.defaultPlayers.join,
        requiresPeer: true,
      },
    });
  };

  const handleCreateEnterRoom = () => {
    const normalized = normalizeRoomCode(generatedCode);
    const code =
      isValidRoomCode(normalized) && normalized.length === ROOM_CODE_LENGTH
        ? normalized
        : generateRoomCode(ROOM_CODE_LENGTH);
    const meta = GAME_META[activeGame];

    setActiveModal(null);
    navigate(meta.roomPath(code), {
      state: {
        game: meta.id,
        mode: 'create',
        minutes,
        roomCode: code,
        players: meta.defaultPlayers.create,
        requiresPeer: true,
      },
    });
  };

  const handleCopyCode = async () => {
    if (!generatedCode) return;
    try {
      await navigator.clipboard.writeText(generatedCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: prefersReducedMotion ? 0 : 0.1,
        delayChildren: prefersReducedMotion ? 0 : 0.08,
      },
    },
  };

  const itemVariants = {
    hidden: prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 18 },
    visible: {
      opacity: 1,
      y: 0,
      transition: { duration: 0.55, ease: [0.22, 1, 0.36, 1] },
    },
  };

  const gridVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: prefersReducedMotion ? 0 : 0.08,
        delayChildren: prefersReducedMotion ? 0 : 0.05,
      },
    },
  };

  const cardVariants = {
    hidden: prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 16 },
    visible: {
      opacity: 1,
      y: 0,
      transition: { duration: 0.42, ease: [0.22, 1, 0.36, 1] },
    },
  };

  const isJoinCodeValid =
    isValidRoomCode(normalizeRoomCode(roomCode)) &&
    normalizeRoomCode(roomCode).length === ROOM_CODE_LENGTH;

  return (
    <div className="home-page">
      {/* Background Layer */}
      <div className="home-bg" aria-hidden="true">
        <Motion.div
          className="home-bg__image"
          initial={prefersReducedMotion ? false : { scale: 1.05 }}
          animate={
            prefersReducedMotion
              ? { scale: 1 }
              : { scale: [1.02, 1.05, 1.02] }
          }
          transition={
            prefersReducedMotion
              ? undefined
              : { duration: 28, repeat: Infinity, ease: 'easeInOut' }
          }
        />
        <div className="home-bg__overlay" />
        <div className="home-bg__gold-ambient" />
      </div>

      {/* Navigation */}
      <NavBar
        onPlayClick={handleNavPlay}
        onSettingsClick={() => setActiveModal('settings')}
      />

      {/* Main Content */}
      <main className="home-main">
        <AnimatePresence mode="wait">
          {step === 'hero' && (
            <Motion.section
              key="hero"
              className="hero"
              variants={containerVariants}
              initial="hidden"
              animate="visible"
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -16 }}
              transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            >
              <Motion.div className="hero__eyebrow" variants={itemVariants}>
                <span className="hero__eyebrow-line" aria-hidden="true" />
                <span>{t('salon')}</span>
                <span
                  className="hero__eyebrow-line hero__eyebrow-line--right"
                  aria-hidden="true"
                />
              </Motion.div>

              <Motion.h1 className="hero__title" variants={itemVariants}>
                DRAUGHTS
              </Motion.h1>

              <Motion.p className="hero__subtitle" variants={itemVariants}>
                {t('heroQuote')}
              </Motion.p>

              <Motion.p className="hero__description" variants={itemVariants}>
                {t('heroDescription')}
              </Motion.p>

              {status === 'loading' && (
                <Motion.div className="hero__actions" variants={itemVariants} role="status">
                  <span className="hero__status-note">{label("Restoring your session…")}</span>
                </Motion.div>
              )}

              {status === 'error' && (
                <Motion.div className="hero__auth-actions" variants={itemVariants}>
                  <div className="hero__auth-error" role="alert">
                    <span>{authError ? notice(authError) : t('authUnavailable')}</span>
                    <button type="button" className="auth-inline-btn" onClick={() => refresh()}>
                      {label("Retry")}
                    </button>
                  </div>
                  <Motion.button
                    type="button"
                    className="btn-ghost"
                    onClick={handlePlayAsGuest}
                    whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                  >
                    <User size={16} strokeWidth={1.8} />
                    <span>{label("Play as Guest")}</span>
                  </Motion.button>
                </Motion.div>
              )}

              {canPlay && identity && (
                <Motion.div className="hero__actions" variants={itemVariants}>
                  <div className="hero__identity-pill">
                    <span className="hero__identity-avatar" aria-hidden="true">
                      {identity.avatarUrl ? (
                        <img src={identity.avatarUrl} alt="" className="hero__identity-img" />
                      ) : (
                        <User size={14} strokeWidth={1.8} />
                      )}
                    </span>
                    <span className="hero__identity-name">
                      {isGuest ? t('playingGuest') : identity.displayName}
                    </span>
                  </div>
                  <Motion.button
                    type="button"
                    className="btn-primary"
                    onClick={() => setStep('games')}
                    whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                  >
                    <span>{t('startPlaying')}</span>
                    <ArrowRight size={16} strokeWidth={1.8} />
                  </Motion.button>
                </Motion.div>
              )}

              {status === 'unauthenticated' && (
                <Motion.div className="hero__auth-actions" variants={itemVariants}>
                  <div className="hero__auth-primary-row">
                    <Motion.button
                      type="button"
                      className="btn-primary"
                      onClick={handleSignIn}
                      whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                    >
                      <span>{label("Sign In")}</span>
                    </Motion.button>
                    <Motion.button
                      type="button"
                      className="btn-secondary hero__signup-btn"
                      onClick={handleSignUp}
                      whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                    >
                      <span>{label("Sign Up")}</span>
                    </Motion.button>
                  </div>
                  <Motion.button
                    type="button"
                    className="btn-ghost"
                    onClick={handlePlayAsGuest}
                    whileHover={prefersReducedMotion ? undefined : { y: -2 }}
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.98 }}
                  >
                    <User size={16} strokeWidth={1.8} />
                    <span>{label("Play as Guest")}</span>
                  </Motion.button>
                </Motion.div>
              )}
            </Motion.section>
          )}

          {step === 'games' && (
            <Motion.section
              key="games"
              className="mode-selection"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -14 }}
              transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="mode-selection__header">
                <p className="mode-selection__label">{t('selectGame')}</p>
                <h2 className="mode-selection__title">{t('chooseDiscipline')}</h2>
              </div>

              <Motion.div
                className="mode-grid mode-grid--games"
                variants={gridVariants}
                initial="hidden"
                animate="visible"
              >
                <Motion.button
                  type="button"
                  className="mode-card"
                  variants={cardVariants}
                  onClick={() => handleSelectGame(GAMES.CHECKERS)}
                  whileHover={prefersReducedMotion ? undefined : { y: -4 }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.99 }}
                >
                  <span className="mode-card__icon" aria-hidden="true">
                    <Grid2X2 size={21} strokeWidth={1.7} />
                  </span>
                  <h3 className="mode-card__title">{t('checkers')}</h3>
                  <p className="mode-card__desc">
                    {t('checkersDesc')}
                  </p>
                  <span className="mode-card__action">
                    <span>{t('selectCheckers')}</span>
                    <ArrowRight size={14} strokeWidth={1.8} />
                  </span>
                </Motion.button>

                <Motion.button
                  type="button"
                  className="mode-card"
                  variants={cardVariants}
                  onClick={() => handleSelectGame(GAMES.CHESS)}
                  whileHover={prefersReducedMotion ? undefined : { y: -4 }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.99 }}
                >
                  <span className="mode-card__icon" aria-hidden="true">
                    <Crown size={21} strokeWidth={1.7} />
                  </span>
                  <h3 className="mode-card__title">{t('chess')}</h3>
                  <p className="mode-card__desc">
                    {t('chessDesc')}
                  </p>
                  <span className="mode-card__action">
                    <span>{t('selectChess')}</span>
                    <ArrowRight size={14} strokeWidth={1.8} />
                  </span>
                </Motion.button>
              </Motion.div>

              <div className="mode-selection__back">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setStep('hero')}
                >
                  <ArrowLeft size={14} strokeWidth={1.8} />
                  <span>{t('back')}</span>
                </button>
              </div>
            </Motion.section>
          )}

          {step === 'modes' && (
            <Motion.section
              key="modes"
              className="mode-selection"
              initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0, y: -14 }}
              transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="mode-selection__header">
                <p className="mode-selection__label">{label(activeGameMeta.title)} · {t('selectMode')}</p>
                <h2 className="mode-selection__title">{t('beginMatch')}</h2>
              </div>

              <Motion.div
                className="mode-grid"
                variants={gridVariants}
                initial="hidden"
                animate="visible"
              >
                <Motion.button
                  type="button"
                  className="mode-card"
                  variants={cardVariants}
                  onClick={handleLocalPlay}
                  whileHover={prefersReducedMotion ? undefined : { y: -4 }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.99 }}
                >
                  <span className="mode-card__icon" aria-hidden="true">
                    <Users size={21} strokeWidth={1.7} />
                  </span>
                  <h3 className="mode-card__title">{t('localPlay')}</h3>
                  <p className="mode-card__desc">
                    {t('localDesc')}
                  </p>
                  <span className="mode-card__action">
                    <span>{t('startMatch')}</span>
                    <ArrowRight size={14} strokeWidth={1.8} />
                  </span>
                </Motion.button>

                <Motion.button
                  type="button"
                  className="mode-card"
                  variants={cardVariants}
                  onClick={openCreateModal}
                  whileHover={prefersReducedMotion ? undefined : { y: -4 }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.99 }}
                >
                  <span className="mode-card__icon" aria-hidden="true">
                    <Plus size={22} strokeWidth={1.7} />
                  </span>
                  <h3 className="mode-card__title">{t('createRoom')}</h3>
                  <p className="mode-card__desc">
                    {t('createDesc')}
                  </p>
                  <span className="mode-card__action">
                    <span>{t('openRoom')}</span>
                    <ArrowRight size={14} strokeWidth={1.8} />
                  </span>
                </Motion.button>

                <Motion.button
                  type="button"
                  className="mode-card"
                  variants={cardVariants}
                  onClick={openJoinModal}
                  whileHover={prefersReducedMotion ? undefined : { y: -4 }}
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.99 }}
                >
                  <span className="mode-card__icon" aria-hidden="true">
                    <KeyRound size={20} strokeWidth={1.7} />
                  </span>
                  <h3 className="mode-card__title">{t('joinRoom')}</h3>
                  <p className="mode-card__desc">
                    {t('joinDesc')}
                  </p>
                  <span className="mode-card__action">
                    <span>{t('enterCode')}</span>
                    <ArrowRight size={14} strokeWidth={1.8} />
                  </span>
                </Motion.button>
              </Motion.div>

              <div className="mode-selection__back">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setStep('games')}
                >
                  <ArrowLeft size={14} strokeWidth={1.8} />
                  <span>{t('back')}</span>
                </button>
              </div>
            </Motion.section>
          )}
        </AnimatePresence>
        <MusicPlayer />
      </main>

      {/* Footer */}
      <footer className="home-footer">
        <span className="home-footer__quote">
          {t('footer')}
        </span>
        <span>DRAUGHTS &copy; {new Date().getFullYear()}</span>
      </footer>

      {/* JOIN ROOM Modal */}
      <Modal
        isOpen={activeModal === 'join'}
        onClose={closeModal}
        title={t('joinRoom')}
        description={t('joinDescription')}
      >
        <form className="modal-form" onSubmit={handleJoinSubmit} noValidate>
          <div className="room-input-group">
            <label htmlFor="room-code-input" className="room-input-label">
              {t('sixCode')}
            </label>
            <input
              id="room-code-input"
              type="text"
              className="room-code-input"
              value={roomCode}
              onChange={handleRoomCodeChange}
              placeholder="K7P9X2"
              maxLength={ROOM_CODE_LENGTH}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              inputMode="text"
              autoFocus
            />
          </div>

          {joinError && (
            <div className="modal-feedback modal-feedback--error" role="alert">
              <Info size={16} strokeWidth={1.8} />
              <span>{t(joinError)}</span>
            </div>
          )}

          {joinNotice && (
            <div className="modal-feedback" role="status">
              <Info size={16} strokeWidth={1.8} />
              <span>{label(joinNotice)}</span>
            </div>
          )}

          <div className="modal-actions">
            <button
              type="submit"
              className="btn-primary"
              disabled={!isJoinCodeValid}
            >
              {t('joinGame')}
            </button>
          </div>
        </form>
      </Modal>

      {/* CREATE ROOM Modal */}
      <Modal
        isOpen={activeModal === 'create'}
        onClose={closeModal}
        title={t('createRoom')}
        description={t('createDescription')}
      >
        <div className="room-display">
          <MatchTimeSelector minutes={minutes} onChange={setMinutes} />
          <div className="room-code-box">
            <span className="room-code-box__value">{generatedCode}</span>

            <button
              type="button"
              className="copy-btn"
              onClick={handleCopyCode}
              disabled={!generatedCode}
              aria-label={t('copyCode')}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? t('copied') : t('copy')}</span>
            </button>
          </div>

          <div className="modal-actions">
            <button type="button" className="btn-primary" onClick={handleCreateEnterRoom}>
              {t('enterRoom')}
            </button>
            <button type="button" className="btn-secondary" onClick={closeModal}>
              {t('close')}
            </button>
          </div>
        </div>
      </Modal>

      <Modal isOpen={activeModal === 'settings'} onClose={closeModal}
        title={t('settings')} description={t('settingsDescription')} size="lg">
        <SettingsCenter />
      </Modal>
    </div>
  );
};

export default Home;
