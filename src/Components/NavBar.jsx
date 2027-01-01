import React, { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion as Motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Menu, X, Play, Settings, LogOut, User } from 'lucide-react';
import { useI18n } from '../platform/i18n/i18n';
import { useAuth } from '../auth/useAuth';
import './NavBar.css';
import LocalLottie from './LocalLottie';

const NavBar = ({ onPlayClick, onSettingsClick }) => {
  const { t } = useI18n();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const location = useLocation();
  const navigate = useNavigate();
  const { logout, isAuthenticated, isGuest, identity } = useAuth();
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handlePlay = (event) => {
    if (onPlayClick) {
      event.preventDefault();
      onPlayClick();
    } else {
      navigate('/home');
    }
    setMobileOpen(false);
  };

  const handleSettings = (event) => {
    if (onSettingsClick) {
      event.preventDefault();
      onSettingsClick();
    }
    setMobileOpen(false);
  };

  const handleLogout = async () => {
    setLogoutError('');
    try {
      await logout();
      setMobileOpen(false);
      navigate('/signin', { replace: true });
    } catch {
      setLogoutError('signOutError');
      setMobileOpen(false);
    }
  };

  return (
    <>
      <Motion.header
        className="navbar"
        initial={prefersReducedMotion ? false : { y: -16, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="navbar__inner">
          <Link to="/home" className="navbar__brand" aria-label={t('home')}>
            <LocalLottie
              src={import.meta.env.BASE_URL + 'lottie_json/gold medal.json'}
              className="navbar__logo"
              fallback="♛"
            />
            <span className="navbar__brand-text">
              <span className="navbar__title">DRAUGHTS</span>
              <span className="navbar__tagline">{t('tagline')}</span>
            </span>
          </Link>

          <nav className="navbar__nav" aria-label={t('navigation')}>
            <button
              type="button"
              className={`navbar__link ${location.pathname === '/home' ? 'navbar__link--active' : ''}`}
              onClick={handlePlay}
            >
              <Play size={15} strokeWidth={1.7} aria-hidden="true" /> {t('play')}
            </button>
            {onSettingsClick && <button
              type="button"
              className="navbar__link"
              onClick={handleSettings}
            >
              <Settings size={15} strokeWidth={1.7} aria-hidden="true" /> {t('settings')}
            </button>}
          </nav>

          <div className="navbar__actions">
            {isAuthenticated && identity && (
              <>
                <Link
                  to="/profile"
                  className={`navbar__user ${location.pathname === '/profile' ? 'navbar__user--active' : ''}`}
                  aria-label={t('profileFor', { name: identity.username })}
                >
                  <span className="navbar__avatar" aria-hidden="true">
                    {identity.avatarUrl ? (
                      <img src={identity.avatarUrl} alt="" className="navbar__avatar-image" />
                    ) : (
                      <User size={15} strokeWidth={1.7} />
                    )}
                  </span>
                  <span className="navbar__username">{identity.username}</span>
                </Link>
                <button type="button" className="navbar__link navbar__logout" onClick={handleLogout}>
                  <LogOut size={15} strokeWidth={1.7} aria-hidden="true" /> {t('signOut')}
                </button>
              </>
            )}

            {isGuest && (
              <>
                <span className="navbar__guest-badge" aria-label={t('playingGuest')}>
                  <span className="navbar__avatar" aria-hidden="true">
                    <User size={14} strokeWidth={1.7} />
                  </span>
                  <span className="navbar__username">{t('guest')}</span>
                </span>
                <Link to="/signin" className="navbar__link navbar__guest-link">{t('signIn')}</Link>
                <Link to="/signup" className="navbar__link navbar__guest-link">{t('signUp')}</Link>
              </>
            )}

            {logoutError && <span className="navbar__logout-error" role="alert">{t(logoutError)}</span>}
            <button
              type="button"
              className="navbar__icon-btn navbar__menu-toggle"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-label={mobileOpen ? t('closeMenu') : t('openMenu')}
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X size={19} strokeWidth={1.6} /> : <Menu size={19} strokeWidth={1.6} />}
            </button>
          </div>
        </div>
      </Motion.header>

      <AnimatePresence>
        {mobileOpen && (
          <Motion.nav
            className="navbar__mobile-menu"
            aria-label={t('mobileNavigation')}
            initial={prefersReducedMotion ? false : { opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: -12 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          >
            {isAuthenticated && identity && (
              <Link to="/profile" className="navbar__mobile-link" onClick={() => setMobileOpen(false)}>
                <span>{identity.username}</span>
                <User size={15} strokeWidth={1.7} aria-hidden="true" />
              </Link>
            )}
            <button type="button" className="navbar__mobile-link" onClick={handlePlay}>
              <span>{t('play')}</span>
              <Play size={15} strokeWidth={1.7} aria-hidden="true" />
            </button>
            {onSettingsClick && <button type="button" className="navbar__mobile-link" onClick={handleSettings}>
              <span>{t('settings')}</span>
              <Settings size={15} strokeWidth={1.7} aria-hidden="true" />
            </button>}
            {isGuest && <><Link to="/signin" className="navbar__mobile-link" onClick={() => setMobileOpen(false)}>{t('signIn')}</Link><Link to="/signup" className="navbar__mobile-link" onClick={() => setMobileOpen(false)}>{t('signUp')}</Link></>}
            {isAuthenticated && (
              <button type="button" className="navbar__mobile-link" onClick={handleLogout}>
                <span>{t('signOut')}</span>
                <LogOut size={15} strokeWidth={1.7} aria-hidden="true" />
              </button>
            )}
            {logoutError && <span className="navbar__logout-error" role="alert">{logoutError}</span>}
          </Motion.nav>
        )}
      </AnimatePresence>
    </>
  );
};

export default NavBar;
