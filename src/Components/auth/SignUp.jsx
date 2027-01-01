import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion as Motion, useReducedMotion } from 'framer-motion';
import { Crown, Eye, EyeOff } from 'lucide-react';
import { useI18n } from '../../platform/i18n/i18n';
import { useAuth } from '../../auth/useAuth';
import { validateRegistration } from '../../services/authValidation';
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

export default function SignUp() {
  const { register, playAsGuest } = useAuth();
  const { t, label, notice } = useI18n();
  const navigate = useNavigate();
  const prefersReduced = useReducedMotion();
  const lottieRef = useRef(null);
  const lottieFailed = useLottieStage(lottieRef, '/lottie_json/orangeCat.json');

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusNotice, setStatusNotice] = useState('');

  const validate = () => {
    return validateRegistration({ username, password, confirmPassword, acceptedTerms });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setStatusNotice('');

    const nextErrors = validate();
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setIsSubmitting(true);
    try {
      await register({ username: username.trim(), password });
      navigate('/signin', { replace: true, state: { registered: true } });
    } catch (error) {
      setStatusNotice(error.message || 'Unable to create your account. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const canSubmit =
    !isSubmitting &&
    username.trim().length > 0 &&
    password.length >= 12 &&
    confirmPassword.length > 0 &&
    acceptedTerms;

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
          <h1 className="auth-stage__title">{label("Your Next Move Starts Here.")}</h1>
          <p className="auth-stage__lead">
            {label("Create your identity. Enter the world of DRAUGHTS.")}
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
              <span className="auth-showcase__title">{label("Private Tables")}</span>
              <span className="auth-showcase__desc">
                {label("One handle for 8×8 draughts and standard chess rooms.")}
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
        <main className="auth-card" aria-labelledby="signup-heading">
          <header className="auth-card__header">
            <p className="auth-card__kicker">{label("New Player")}</p>
            <h2 id="signup-heading" className="auth-card__title">
              {label("Create Account")}
            </h2>
            <p className="auth-card__subtitle">
              {label("Choose a username and password to reserve your seat.")}
            </p>
          </header>

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            <div className="auth-field">
              <label htmlFor="signup-username" className="auth-label">
                {label("Username")}
              </label>
              <input
                id="signup-username"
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
              <label htmlFor="signup-password" className="auth-label">
                {label("Password")}
              </label>
              <div className="auth-input-wrap">
                <input
                  id="signup-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder={label("12+ chars, mixed case, number & symbol")}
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

            <div className="auth-field">
              <label htmlFor="signup-confirm-password" className="auth-label">
                {label("Confirm Password")}
              </label>
              <div className="auth-input-wrap">
                <input
                  id="signup-confirm-password"
                  name="confirmPassword"
                  type={showConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder={label("Repeat your password")}
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    setStatusNotice('');
                    if (errors.confirmPassword) {
                      setErrors((prev) => ({ ...prev, confirmPassword: '' }));
                    }
                  }}
                  className={`auth-input auth-input--with-toggle ${
                    errors.confirmPassword ? 'auth-input--error' : ''
                  }`}
                  aria-invalid={Boolean(errors.confirmPassword)}
                />
                <button
                  type="button"
                  className="auth-toggle-visibility"
                  onClick={() => setShowConfirm((prev) => !prev)}
                  aria-label={
                    showConfirm ? 'Hide password confirmation' : 'Show password confirmation'
                  }
                >
                  {showConfirm ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
              {errors.confirmPassword && (
                <p className="auth-field-error">{label(errors.confirmPassword)}</p>
              )}
            </div>

            <div className="auth-field">
              <label className="auth-checkbox">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => {
                    setAcceptedTerms(e.target.checked);
                    if (errors.terms) setErrors((prev) => ({ ...prev, terms: '' }));
                  }}
                />
                <span>{label("I accept the Terms and Conditions and Fair Play guidelines.")}</span>
              </label>
              {errors.terms && <p className="auth-field-error">{label(errors.terms)}</p>}
            </div>

            {statusNotice && (
              <div className="auth-notice auth-notice--error" role="alert">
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
              <span>{isSubmitting ? label("Creating Account") : label("Create Account")}</span>
            </Motion.button>
          </form>

          <button type="button" className="auth-guest-btn" onClick={() => { playAsGuest(); navigate("/home", { replace: true, state: { guestEntry: true } }); }}>{t("continueGuest")}</button>
          <p className="auth-switch">
            {label("Already registered?")}
            <Link to="/signin">{label("Sign in")}</Link>
          </p>
        </main>
      </Motion.section>
    </div>
  );
}