import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion as Motion, useReducedMotion } from 'framer-motion';
import { Crown, Eye, EyeOff } from 'lucide-react';
import { useI18n } from '../../platform/i18n/i18n';
import { useAuth } from '../../auth/useAuth';
import './Auth.css';

function useLottieStage(containerRef, jsonPath) {
  const prefersReduced = useReducedMotion();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || prefersReduced) return undefined;

    let cancelled = false;
    let instance = null;

    Promise.all([
      import('lottie-web'),
      fetch(jsonPath).then((res) =>
        res.ok ? res.json() : Promise.reject(new Error('Lottie fetch failed'))
      ),
    ])
      .then(([lottieModule, animationData]) => {
        if (cancelled || !containerRef.current) return;
        const lottie = lottieModule.default || lottieModule;
        containerRef.current.innerHTML = '';
        instance = lottie.loadAnimation({
          container: containerRef.current,
          renderer: 'svg',
          loop: true,
          autoplay: true,
          animationData,
        });
        setFailed(false);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
      if (instance && typeof instance.destroy === 'function') {
        instance.destroy();
      }
    };
  }, [containerRef, jsonPath, prefersReduced]);

  return failed;
}

export default function SignIn() {
  const { login, playAsGuest } = useAuth();
  const { t, label, notice } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const prefersReduced = useReducedMotion();
  const lottieRef = useRef(null);
  const lottieFailed = useLottieStage(lottieRef, '/lottie_json/orangeCat.json');

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusNotice, setStatusNotice] = useState(
    location.state?.registered ? 'Your account is ready. Sign in to continue.' : ''
  );
  const [statusError, setStatusError] = useState(false);

  const validate = () => {
    const next = {};
    if (!username.trim()) {
      next.username = 'Username is required.';
    }
    if (!password) {
      next.password = 'Password is required.';
    }
    return next;
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setStatusNotice('');
    setStatusError(false);

    const nextErrors = validate();
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setIsSubmitting(true);
    try {
      await login({ username: username.trim(), password, rememberMe });
      const returnPath = location.state?.from?.pathname;
      navigate(
        returnPath?.startsWith('/') && !returnPath.startsWith('//') ? returnPath : '/home',
        { replace: true }
      );
    } catch (error) {
      setStatusError(true);
      setStatusNotice(error.message || 'Unable to sign in. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotPassword = () => {
    setStatusError(false);
    setStatusNotice(
      'Password recovery will be available once the authentication service is connected.'
    );
  };

  const canSubmit = !isSubmitting && username.trim().length > 0 && password.length > 0;

  return (
    <div className="auth-shell">
      <Motion.section
        className="auth-stage"
        initial={prefersReduced ? false : { opacity: 0, x: -18 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="auth-stage__grid-lines" aria-hidden="true" />

        <Link to="/home" className="auth-brand">
          <span className="auth-brand__mark">
            <Crown size={17} strokeWidth={1.8} />
          </span>
          <span>DRAUGHTS</span>
        </Link>

        <div className="auth-stage__body">
          <p className="auth-eyebrow">{label("Checkers & Chess Salon")}</p>
          <h1 className="auth-stage__title">{label("Your Seat Awaits.")}</h1>
          <p className="auth-stage__lead">
            {label("Return to the board. Your next match is waiting.")}
          </p>

          <Motion.div
            className="auth-stage__showcase"
            initial={prefersReduced ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="auth-lottie-frame">
              <div ref={lottieRef} className="auth-lottie-canvas" aria-hidden="true" />
              {(lottieFailed || prefersReduced) && (
                <div className="auth-lottie-fallback" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
              )}
            </div>
            <div className="auth-showcase__meta">
              <span className="auth-showcase__title">{label("Active Salon")}</span>
              <span className="auth-showcase__desc">
                {label("Resume local boards or join a friend's six-character room.")}
              </span>
            </div>
          </Motion.div>
        </div>

        <footer className="auth-stage__footer">
          <span>{label("Marble & Gold")}</span>
          <span>{label("Peer-to-Peer Ready")}</span>
        </footer>
      </Motion.section>

      <Motion.section
        className="auth-panel"
        initial={prefersReduced ? false : { opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.48, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
      >
        <main className="auth-card" aria-labelledby="signin-heading">
          <header className="auth-card__header">
            <p className="auth-card__kicker">{label("Member Access")}</p>
            <h2 id="signin-heading" className="auth-card__title">
              {label("Sign In")}
            </h2>
            <p className="auth-card__subtitle">
              {label("Enter your username and password to continue.")}
            </p>
          </header>

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            <div className="auth-field">
              <label htmlFor="signin-username" className="auth-label">
                {label("Username")}
              </label>
              <input
                id="signin-username"
                name="username"
                type="text"
                autoComplete="username"
                placeholder="grand_master"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  setStatusNotice('');
                  if (errors.username) setErrors((prev) => ({ ...prev, username: '' }));
                }}
                className={`auth-input ${errors.username ? 'auth-input--error' : ''}`}
                aria-invalid={Boolean(errors.username)}
              />
              {errors.username && <p className="auth-field-error">{label(errors.username)}</p>}
            </div>

            <div className="auth-field">
              <label htmlFor="signin-password" className="auth-label">
                {label("Password")}
              </label>
              <div className="auth-input-wrap">
                <input
                  id="signin-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder={label("Enter your password")}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setStatusNotice('');
                    if (errors.password) setErrors((prev) => ({ ...prev, password: '' }));
                  }}
                  className={`auth-input auth-input--with-toggle ${
                    errors.password ? 'auth-input--error' : ''
                  }`}
                  aria-invalid={Boolean(errors.password)}
                />
                <button
                  type="button"
                  className="auth-toggle-visibility"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
              {errors.password && <p className="auth-field-error">{label(errors.password)}</p>}
            </div>

            <div className="auth-meta-row">
              <label className="auth-checkbox">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                />
                <span>{label("Remember me")}</span>
              </label>

              <button
                type="button"
                className="auth-inline-btn"
                onClick={handleForgotPassword}
              >
                {label("Forgot password?")}
              </button>
            </div>

            {statusNotice && (
              <div className={`auth-notice ${statusError ? 'auth-notice--error' : ''}`} role={statusError ? 'alert' : 'status'}>
                {notice(statusNotice)}
              </div>
            )}

            <Motion.button
              type="submit"
              className="auth-submit"
              disabled={!canSubmit}
              whileTap={prefersReduced ? undefined : { scale: 0.99 }}
            >
              {isSubmitting && <span className="auth-spinner" aria-hidden="true" />}
              <span>{isSubmitting ? label("Signing In") : label("Sign In")}</span>
            </Motion.button>
          </form>

          <button type="button" className="auth-guest-btn" onClick={() => { playAsGuest(); navigate("/home", { replace: true, state: { guestEntry: true } }); }}>{t("continueGuest")}</button>
          <p className="auth-switch">
            {label("New to DRAUGHTS?")}
            <Link to="/signup">{label("Create an account")}</Link>
          </p>
        </main>
      </Motion.section>
    </div>
  );
}