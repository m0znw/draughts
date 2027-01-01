import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { motion as Motion, useReducedMotion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Camera,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  Save,
  Shield,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import { useI18n } from '../platform/i18n/i18n';
import { useAuth } from '../auth/useAuth';
import {
  ALLOWED_AVATAR_TYPES,
  AVATAR_MAX_SIZE_BYTES,
  AuthApiError,
  profileApi,
  resolveAvatarUrl,
} from '../services/authApi';
import {
  DISPLAY_NAME_MAX,
  isStrongPassword,
  validateDisplayNameInput,
  validatePasswordChange,
  validateUsernameInput,
} from '../services/authValidation';
import NavBar from './NavBar';
import Modal from './Modal';
import './Profil.css';

function formatMemberSince(dateString, language) {
  if (!dateString) return '—';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(language, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function getInitials(name) {
  const clean = (name || '').trim();
  if (!clean) return 'P';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function PublicProfilView({ usernameParam }) {
  const { label, t, language, notice } = useI18n();
  const navigate = useNavigate();
  const prefersReducedMotion = useReducedMotion();
  const { user: currentUser, isAuthenticated } = useAuth();

  const [publicProfile, setPublicProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadPublic = useCallback(async (signal) => {
    setLoading(true);
    setError('');
    try {
      const result = await profileApi.getPublicProfile(usernameParam, { signal });
      setPublicProfile({
        username: result.user.username,
        displayName: result.user.displayName || result.user.username,
        avatarUrl: resolveAvatarUrl(result.user.avatarUrl),
        createdAt: result.user.createdAt ?? null,
      });
    } catch (err) {
      if (err?.name === 'AbortError') return;
      setPublicProfile(null);
      setError(err instanceof AuthApiError ? err.message : 'Unable to load player profile.');
    } finally {
      setLoading(false);
    }
  }, [usernameParam]);

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => loadPublic(controller.signal));
    return () => controller.abort();
  }, [loadPublic]);

  const isOwnProfile =
    isAuthenticated &&
    currentUser?.username &&
    publicProfile?.username &&
    currentUser.username === publicProfile.username;

  return (
    <div className="profil-page">
      <div className="profil-bg" aria-hidden="true">
        <div className="profil-bg__glow" />
      </div>
      <NavBar onPlayClick={() => navigate('/home')} />

      <Motion.main
        className="profil-main profil-main--public"
        initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="profil-topbar">
          <Link to={isOwnProfile ? '/profile' : '/home'} className="profil-back-link">
            <ArrowLeft size={15} strokeWidth={1.8} />
            <span>{isOwnProfile ? label("Back to Profile") : label("Back to Home")}</span>
          </Link>
        </div>

        {loading && (
          <section className="profil-state-card" role="status">
            <span className="profil-spinner profil-spinner--lg" aria-hidden="true" />
            <span>{label("Loading player profile…")}</span>
          </section>
        )}

        {!loading && error && (
          <section className="profil-state-card profil-state-card--error" role="alert">
            <AlertCircle size={26} strokeWidth={1.7} />
            <h2>{label("Profile Unavailable")}</h2>
            <p>{notice(error)}</p>
            <div className="profil-state-actions">
              <button type="button" className="btn-secondary" onClick={() => loadPublic()}>
                {label("Retry")}
              </button>
              <Link to="/home" className="btn-primary">
                {label("Return Home")}
              </Link>
            </div>
          </section>
        )}

        {!loading && !error && publicProfile && (
          <article className="profil-public-card">
            <div className="profil-public-card__accent" aria-hidden="true" />
            <div className="profil-public-card__avatar">
              {publicProfile.avatarUrl ? (
                <img
                  src={publicProfile.avatarUrl}
                  alt={t('avatarFor', { name: publicProfile.displayName })}
                  className="profil-avatar-img"
                />
              ) : (
                <span className="profil-avatar-initials" aria-hidden="true">
                  {getInitials(publicProfile.displayName)}
                </span>
              )}
            </div>

            <p className="profil-kicker">{label("DRAUGHTS Player")}</p>
            <h1 className="profil-public-card__name">{publicProfile.displayName}</h1>
            <p className="profil-public-card__username">@{publicProfile.username}</p>

            <div className="profil-public-card__meta">
              <Calendar size={15} strokeWidth={1.7} aria-hidden="true" />
              <span>{t('memberSince', { date: formatMemberSince(publicProfile.createdAt, language) })}</span>
            </div>

            {isOwnProfile && (
              <Link to="/profile" className="btn-secondary profil-public-card__edit">
                {label("Edit Profile Settings")}
              </Link>
            )}
          </article>
        )}
      </Motion.main>
    </div>
  );
}

export default function Profil({ publicView = false }) {
  const { username: routeUsername } = useParams();
  if (publicView) {
    return <PublicProfilView usernameParam={routeUsername || ''} />;
  }
  return <PrivateProfilSettings />;
}

function PrivateProfilSettings() {
  const { label, t, language, notice } = useI18n();
  const { user, status, isAuthenticated, updateUser } = useAuth();
  const navigate = useNavigate();
  const prefersReducedMotion = useReducedMotion();
  const fileInputRef = useRef(null);

  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Personal info form state
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [savingInfo, setSavingInfo] = useState(false);
  const [infoErrors, setInfoErrors] = useState({});
  const [infoMessage, setInfoMessage] = useState('');

  // Avatar state
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [removingAvatar, setRemovingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState('');
  const [avatarMessage, setAvatarMessage] = useState('');
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);

  // Password form state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordErrors, setPasswordErrors] = useState({});
  const [passwordMessage, setPasswordMessage] = useState('');

  const applyServerUser = useCallback((serverUser) => {
    const normalized = {
      id: serverUser.id,
      username: serverUser.username,
      displayName: serverUser.displayName || serverUser.username,
      avatarUrl: resolveAvatarUrl(serverUser.avatarUrl),
      rawAvatarUrl: serverUser.avatarUrl || null,
      createdAt: serverUser.createdAt ?? null,
    };
    setProfile(normalized);
    setDisplayName(normalized.displayName);
    setUsername(normalized.username);
    updateUser(serverUser);
    return normalized;
  }, [updateUser]);

  const loadProfile = useCallback(async (signal) => {
    setLoading(true);
    setLoadError('');
    try {
      const result = await profileApi.getProfile({ signal });
      applyServerUser(result.user);
    } catch (error) {
      if (error?.name === 'AbortError') return;
      if (error instanceof AuthApiError && error.status === 401) {
        navigate('/signin', { replace: true });
        return;
      }
      setLoadError(error?.message || 'Unable to load your profile.');
    } finally {
      setLoading(false);
    }
  }, [applyServerUser, navigate]);

  useEffect(() => {
    if (status === 'unauthenticated' || status === 'guest') {
      navigate('/signin', { replace: true });
      return undefined;
    }
    if (!isAuthenticated || !user) return undefined;

    const controller = new AbortController();
    Promise.resolve().then(() => loadProfile(controller.signal));
    return () => controller.abort();
  }, [status, isAuthenticated, user?.id, loadProfile, navigate]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const isInfoDirty = Boolean(
    profile &&
    (displayName.trim() !== profile.displayName || username.trim() !== profile.username),
  );

  const handleSaveInfo = async (event) => {
    event.preventDefault();
    setInfoErrors({});
    setInfoMessage('');

    const nextErrors = {};
    const displayNameError = validateDisplayNameInput(displayName);
    if (displayNameError) nextErrors.displayName = displayNameError;

    const usernameError = validateUsernameInput(username);
    if (usernameError) nextErrors.username = usernameError;

    if (Object.keys(nextErrors).length > 0) {
      setInfoErrors(nextErrors);
      return;
    }

    const trimmedDisplayName = displayName.trim();
    const trimmedUsername = username.trim();
    const payload = {};
    if (trimmedDisplayName !== profile.displayName) payload.displayName = trimmedDisplayName;
    if (trimmedUsername !== profile.username) payload.username = trimmedUsername;

    if (Object.keys(payload).length === 0) {
      setInfoMessage('No changes to save.');
      return;
    }

    setSavingInfo(true);
    try {
      const result = await profileApi.updateProfile(payload);
      applyServerUser(result.user);
      setInfoMessage('Your profile information has been saved.');
    } catch (error) {
      if (error instanceof AuthApiError && error.status === 409) {
        setInfoErrors({ username: error.message || 'That username is unavailable.' });
      } else {
        setInfoErrors({
          form: error instanceof AuthApiError
            ? error.message
            : 'Network error. Please try again.',
        });
      }
    } finally {
      setSavingInfo(false);
    }
  };

  const handleCancelInfo = () => {
    if (!profile) return;
    setDisplayName(profile.displayName);
    setUsername(profile.username);
    setInfoErrors({});
    setInfoMessage('');
  };

  const clearSelectedAvatar = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl('');
    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleAvatarFileChange = (event) => {
    setAvatarError('');
    setAvatarMessage('');
    const file = event.target.files?.[0];
    if (!file) return;

    if (!ALLOWED_AVATAR_TYPES.includes(file.type)) {
      clearSelectedAvatar();
      setAvatarError('Please choose a JPEG, PNG, or WebP image. SVG and executables are not allowed.');
      return;
    }
    if (file.size > AVATAR_MAX_SIZE_BYTES) {
      clearSelectedAvatar();
      setAvatarError('Image must be 2 MB or smaller.');
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleUploadAvatar = async () => {
    if (!selectedFile) return;
    setAvatarError('');
    setAvatarMessage('');
    setUploadingAvatar(true);
    try {
      const result = await profileApi.uploadAvatar(selectedFile);
      applyServerUser(result.user);
      clearSelectedAvatar();
      setAvatarMessage('Avatar updated successfully.');
    } catch (error) {
      setAvatarError(
        error instanceof AuthApiError
          ? error.message
          : 'Failed to upload avatar. Please try again.',
      );
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setAvatarError('');
    setAvatarMessage('');
    setRemovingAvatar(true);
    try {
      const result = await profileApi.removeAvatar();
      if (result.user) {
        applyServerUser(result.user);
      } else {
        setProfile((prev) => ({ ...prev, avatarUrl: null, rawAvatarUrl: null }));
        updateUser({ ...profile, avatarUrl: null });
      }
      clearSelectedAvatar();
      setConfirmRemoveOpen(false);
      setAvatarMessage('Custom avatar removed.');
    } catch (error) {
      setAvatarError(
        error instanceof AuthApiError
          ? error.message
          : 'Failed to remove avatar. Please try again.',
      );
      setConfirmRemoveOpen(false);
    } finally {
      setRemovingAvatar(false);
    }
  };

  const handleChangePassword = async (event) => {
    event.preventDefault();
    setPasswordErrors({});
    setPasswordMessage('');

    const validationErrors = validatePasswordChange({
      currentPassword,
      newPassword,
      confirmPassword,
    });
    if (Object.keys(validationErrors).length > 0) {
      setPasswordErrors(validationErrors);
      return;
    }

    setSavingPassword(true);
    try {
      await profileApi.changePassword({ currentPassword, newPassword, confirmPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMessage('Password changed. Other sessions have been signed out.');
    } catch (error) {
      if (error instanceof AuthApiError && error.status === 401) {
        setPasswordErrors({ currentPassword: error.message || 'Current password is incorrect.' });
      } else {
        setPasswordErrors({
          form: error instanceof AuthApiError
            ? error.message
            : 'Unable to update password. Please try again.',
        });
      }
    } finally {
      setSavingPassword(false);
    }
  };

  const effectiveAvatarSrc = previewUrl || profile?.avatarUrl || '';
  const pwLengthOk = newPassword.length >= 12 && newPassword.length <= 128;
  const pwMixedOk = /[a-z]/.test(newPassword) && /[A-Z]/.test(newPassword);
  const pwNumOk = /\d/.test(newPassword);
  const pwSymbolOk = /[^a-zA-Z0-9]/.test(newPassword);
  const pwReady = isStrongPassword(newPassword);

  return (
    <div className="profil-page">
      <div className="profil-bg" aria-hidden="true">
        <div className="profil-bg__glow" />
      </div>
      <NavBar onPlayClick={() => navigate('/home')} />

      <Motion.main
        className="profil-main"
        initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
      >
        <div className="profil-topbar">
          <Link to="/home" className="profil-back-link">
            <ArrowLeft size={15} strokeWidth={1.8} />
            <span>{label("Back to Salon")}</span>
          </Link>
          {profile && (
            <Link to={`/player/${encodeURIComponent(profile.username)}`} className="profil-public-link">
              <span>{label("View Public Profile")}</span>
              <ExternalLink size={14} strokeWidth={1.8} />
            </Link>
          )}
        </div>

        {(loading || status === 'loading') && (
          <section className="profil-state-card" role="status">
            <span className="profil-spinner profil-spinner--lg" aria-hidden="true" />
            <span>{label("Loading your profile…")}</span>
          </section>
        )}

        {!loading && loadError && (
          <section className="profil-state-card profil-state-card--error" role="alert">
            <AlertCircle size={26} strokeWidth={1.7} />
            <h2>{label("Unable to Load Profile")}</h2>
            <p>{notice(loadError)}</p>
            <button type="button" className="btn-secondary" onClick={() => loadProfile()}>
              {label("Retry")}
            </button>
          </section>
        )}

        {!loading && !loadError && profile && (
          <div className="profil-layout">
            {/* A. Profile Overview */}
            <section className="profil-hero" aria-label={label("Profile Overview")}>
              <div className="profil-hero__accent" aria-hidden="true" />
              <div className="profil-hero__avatar">
                {profile.avatarUrl ? (
                  <img
                    src={profile.avatarUrl}
                    alt={t('avatarFor', { name: profile.displayName })}
                    className="profil-avatar-img"
                  />
                ) : (
                  <span className="profil-avatar-initials" aria-hidden="true">
                    {getInitials(profile.displayName)}
                  </span>
                )}
              </div>

              <div className="profil-hero__identity">
                <p className="profil-kicker">{label("Player Identity")}</p>
                <h1 className="profil-hero__name">{profile.displayName}</h1>
                <p className="profil-hero__handle">@{profile.username}</p>
                <div className="profil-hero__meta">
                  <span>
                    <Calendar size={14} strokeWidth={1.7} aria-hidden="true" />
                    {t('memberSince', { date: formatMemberSince(profile.createdAt, language) })}
                  </span>
                  <span className="profil-badge">{label("Registered Account")}</span>
                </div>
              </div>
            </section>

            <div className="profil-grid">
              {/* B. Personal Information */}
              <section className="profil-card" aria-labelledby="profil-personal-heading">
                <header className="profil-card__header">
                  <User size={18} strokeWidth={1.7} className="profil-card__icon" aria-hidden="true" />
                  <div>
                    <h2 id="profil-personal-heading" className="profil-card__title">
                      {label("Personal Information")}
                    </h2>
                    <p className="profil-card__subtitle">
                      {label("Shown to other players in Checkers and Chess matches.")}
                    </p>
                  </div>
                </header>

                <form className="profil-form" onSubmit={handleSaveInfo} noValidate>
                  <div className="profil-field">
                    <label htmlFor="profil-display-name" className="profil-label">
                      {label("Display Name")}
                    </label>
                    <input
                      id="profil-display-name"
                      type="text"
                      value={displayName}
                      onChange={(e) => {
                        setDisplayName(e.target.value);
                        setInfoMessage('');
                        if (infoErrors.displayName) {
                          setInfoErrors((prev) => ({ ...prev, displayName: '' }));
                        }
                      }}
                      className={`profil-input ${infoErrors.displayName ? 'profil-input--error' : ''}`}
                      placeholder={label("Your public gaming name")}
                      maxLength={DISPLAY_NAME_MAX}
                      aria-invalid={Boolean(infoErrors.displayName)}
                    />
                    {infoErrors.displayName && (
                      <p className="profil-field-error" role="alert">{notice(infoErrors.displayName)}</p>
                    )}
                  </div>

                  <div className="profil-field">
                    <label htmlFor="profil-username" className="profil-label">
                      {label("Username")}
                    </label>
                    <div className="profil-input-prefix-wrap">
                      <span className="profil-input-prefix" aria-hidden="true">@</span>
                      <input
                        id="profil-username"
                        type="text"
                        value={username}
                        onChange={(e) => {
                          setUsername(e.target.value);
                          setInfoMessage('');
                          if (infoErrors.username) {
                            setInfoErrors((prev) => ({ ...prev, username: '' }));
                          }
                        }}
                        className={`profil-input profil-input--prefixed ${
                          infoErrors.username ? 'profil-input--error' : ''
                        }`}
                        placeholder="grand_master"
                        maxLength={24}
                        aria-invalid={Boolean(infoErrors.username)}
                      />
                    </div>
                    {infoErrors.username && (
                      <p className="profil-field-error" role="alert">{notice(infoErrors.username)}</p>
                    )}
                  </div>

                  {infoMessage && (
                    <div className="profil-alert profil-alert--success" role="status">
                      <Check size={15} strokeWidth={1.9} />
                      <span>{label(infoMessage)}</span>
                    </div>
                  )}
                  {infoErrors.form && (
                    <div className="profil-alert profil-alert--error" role="alert">
                      <AlertCircle size={15} strokeWidth={1.9} />
                      <span>{notice(infoErrors.form)}</span>
                    </div>
                  )}

                  <div className="profil-form-actions">
                    <button
                      type="submit"
                      className="btn-primary profil-btn"
                      disabled={savingInfo || !isInfoDirty}
                    >
                      {savingInfo ? (
                        <span className="profil-spinner" aria-hidden="true" />
                      ) : (
                        <Save size={15} strokeWidth={1.8} />
                      )}
                      <span>{savingInfo ? label("Saving…") : label("Save Changes")}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-secondary profil-btn"
                      onClick={handleCancelInfo}
                      disabled={savingInfo || !isInfoDirty}
                    >
                      <X size={15} strokeWidth={1.8} />
                      <span>{label("Cancel")}</span>
                    </button>
                  </div>
                </form>
              </section>

              {/* C. Avatar Settings */}
              <section className="profil-card" aria-labelledby="profil-avatar-heading">
                <header className="profil-card__header">
                  <Camera size={18} strokeWidth={1.7} className="profil-card__icon" aria-hidden="true" />
                  <div>
                    <h2 id="profil-avatar-heading" className="profil-card__title">
                      {label("Avatar Settings")}
                    </h2>
                    <p className="profil-card__subtitle">
                      {label("JPEG, PNG, or WebP up to 2 MB.")}
                    </p>
                  </div>
                </header>

                <div className="profil-avatar-manager">
                  <div className="profil-avatar-preview">
                    {effectiveAvatarSrc ? (
                      <img
                        src={effectiveAvatarSrc}
                        alt={label("Avatar preview")}
                        className="profil-avatar-img"
                      />
                    ) : (
                      <span className="profil-avatar-initials" aria-hidden="true">
                        {getInitials(profile.displayName)}
                      </span>
                    )}
                  </div>

                  <div className="profil-avatar-controls">
                    <input
                      ref={fileInputRef}
                      id="profil-avatar-input"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="profil-file-input"
                      onChange={handleAvatarFileChange}
                    />
                    <div className="profil-avatar-buttons">
                      <button
                        type="button"
                        className="btn-secondary profil-btn"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={uploadingAvatar || removingAvatar}
                      >
                        <Upload size={15} strokeWidth={1.8} />
                        <span>{profile.avatarUrl ? label("Replace Avatar") : label("Choose Image")}</span>
                      </button>

                      {profile.avatarUrl && !selectedFile && (
                        <button
                          type="button"
                          className="btn-secondary profil-btn profil-btn--danger"
                          onClick={() => setConfirmRemoveOpen(true)}
                          disabled={uploadingAvatar || removingAvatar}
                        >
                          <Trash2 size={15} strokeWidth={1.8} />
                          <span>{label("Remove Avatar")}</span>
                        </button>
                      )}
                    </div>

                    {selectedFile && (
                      <div className="profil-avatar-pending">
                        <p className="profil-avatar-filename">{selectedFile.name}</p>
                        <div className="profil-avatar-buttons">
                          <button
                            type="button"
                            className="btn-primary profil-btn"
                            onClick={handleUploadAvatar}
                            disabled={uploadingAvatar}
                          >
                            {uploadingAvatar ? (
                              <span className="profil-spinner" aria-hidden="true" />
                            ) : (
                              <Check size={15} strokeWidth={1.8} />
                            )}
                            <span>{uploadingAvatar ? label("Uploading…") : label("Upload Avatar")}</span>
                          </button>
                          <button
                            type="button"
                            className="btn-secondary profil-btn"
                            onClick={clearSelectedAvatar}
                            disabled={uploadingAvatar}
                          >
                            {label("Cancel")}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {avatarMessage && (
                  <div className="profil-alert profil-alert--success" role="status">
                    <Check size={15} strokeWidth={1.9} />
                    <span>{label(avatarMessage)}</span>
                  </div>
                )}
                {avatarError && (
                  <div className="profil-alert profil-alert--error" role="alert">
                    <AlertCircle size={15} strokeWidth={1.9} />
                    <span>{notice(avatarError)}</span>
                  </div>
                )}
              </section>

              {/* D. Account Security */}
              <section className="profil-card" aria-labelledby="profil-security-heading">
                <header className="profil-card__header">
                  <Shield size={18} strokeWidth={1.7} className="profil-card__icon" aria-hidden="true" />
                  <div>
                    <h2 id="profil-security-heading" className="profil-card__title">
                      {label("Account Security")}
                    </h2>
                    <p className="profil-card__subtitle">
                      {label("Changing your password signs out other active sessions.")}
                    </p>
                  </div>
                </header>

                <form className="profil-form" onSubmit={handleChangePassword} noValidate>
                  <div className="profil-field">
                    <label htmlFor="profil-current-password" className="profil-label">
                      {label("Current Password")}
                    </label>
                    <div className="profil-pw-wrap">
                      <input
                        id="profil-current-password"
                        type={showCurrentPw ? 'text' : 'password'}
                        value={currentPassword}
                        onChange={(e) => {
                          setCurrentPassword(e.target.value);
                          setPasswordMessage('');
                          if (passwordErrors.currentPassword) {
                            setPasswordErrors((prev) => ({ ...prev, currentPassword: '' }));
                          }
                        }}
                        className={`profil-input profil-input--pw ${
                          passwordErrors.currentPassword ? 'profil-input--error' : ''
                        }`}
                        autoComplete="current-password"
                        aria-invalid={Boolean(passwordErrors.currentPassword)}
                      />
                      <button
                        type="button"
                        className="profil-pw-toggle"
                        onClick={() => setShowCurrentPw((v) => !v)}
                        aria-label={showCurrentPw ? 'Hide current password' : 'Show current password'}
                      >
                        {showCurrentPw ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    {passwordErrors.currentPassword && (
                      <p className="profil-field-error" role="alert">{notice(passwordErrors.currentPassword)}</p>
                    )}
                  </div>

                  <div className="profil-field">
                    <label htmlFor="profil-new-password" className="profil-label">
                      {label("New Password")}
                    </label>
                    <div className="profil-pw-wrap">
                      <input
                        id="profil-new-password"
                        type={showNewPw ? 'text' : 'password'}
                        value={newPassword}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          setPasswordMessage('');
                          if (passwordErrors.newPassword) {
                            setPasswordErrors((prev) => ({ ...prev, newPassword: '' }));
                          }
                        }}
                        className={`profil-input profil-input--pw ${
                          passwordErrors.newPassword ? 'profil-input--error' : ''
                        }`}
                        autoComplete="new-password"
                        aria-invalid={Boolean(passwordErrors.newPassword)}
                      />
                      <button
                        type="button"
                        className="profil-pw-toggle"
                        onClick={() => setShowNewPw((v) => !v)}
                        aria-label={showNewPw ? 'Hide new password' : 'Show new password'}
                      >
                        {showNewPw ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    {passwordErrors.newPassword && (
                      <p className="profil-field-error" role="alert">{notice(passwordErrors.newPassword)}</p>
                    )}
                    <ul className="profil-pw-rules" aria-label={label("Password requirements")}>
                      <li className={pwLengthOk ? 'is-ok' : ''}>{label("12–128 characters")}</li>
                      <li className={pwMixedOk ? 'is-ok' : ''}>{label("Upper & lowercase")}</li>
                      <li className={pwNumOk ? 'is-ok' : ''}>{label("Number")}</li>
                      <li className={pwSymbolOk ? 'is-ok' : ''}>{label("Symbol")}</li>
                    </ul>
                  </div>

                  <div className="profil-field">
                    <label htmlFor="profil-confirm-password" className="profil-label">
                      {label("Confirm New Password")}
                    </label>
                    <div className="profil-pw-wrap">
                      <input
                        id="profil-confirm-password"
                        type={showConfirmPw ? 'text' : 'password'}
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          setPasswordMessage('');
                          if (passwordErrors.confirmPassword) {
                            setPasswordErrors((prev) => ({ ...prev, confirmPassword: '' }));
                          }
                        }}
                        className={`profil-input profil-input--pw ${
                          passwordErrors.confirmPassword ? 'profil-input--error' : ''
                        }`}
                        autoComplete="new-password"
                        aria-invalid={Boolean(passwordErrors.confirmPassword)}
                      />
                      <button
                        type="button"
                        className="profil-pw-toggle"
                        onClick={() => setShowConfirmPw((v) => !v)}
                        aria-label={showConfirmPw ? 'Hide password confirmation' : 'Show password confirmation'}
                      >
                        {showConfirmPw ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    {passwordErrors.confirmPassword && (
                      <p className="profil-field-error" role="alert">{notice(passwordErrors.confirmPassword)}</p>
                    )}
                  </div>

                  {passwordMessage && (
                    <div className="profil-alert profil-alert--success" role="status">
                      <Check size={15} strokeWidth={1.9} />
                      <span>{label(passwordMessage)}</span>
                    </div>
                  )}
                  {passwordErrors.form && (
                    <div className="profil-alert profil-alert--error" role="alert">
                      <AlertCircle size={15} strokeWidth={1.9} />
                      <span>{notice(passwordErrors.form)}</span>
                    </div>
                  )}

                  <div className="profil-form-actions">
                    <button
                      type="submit"
                      className="btn-primary profil-btn"
                      disabled={savingPassword || !currentPassword || !pwReady || !confirmPassword}
                    >
                      {savingPassword ? (
                        <span className="profil-spinner" aria-hidden="true" />
                      ) : (
                        <Shield size={15} strokeWidth={1.8} />
                      )}
                      <span>{savingPassword ? label("Updating…") : label("Change Password")}</span>
                    </button>
                  </div>
                </form>
              </section>

              {/* E. Public Profile */}
              <section className="profil-card" aria-labelledby="profil-public-heading">
                <header className="profil-card__header">
                  <ExternalLink size={18} strokeWidth={1.7} className="profil-card__icon" aria-hidden="true" />
                  <div>
                    <h2 id="profil-public-heading" className="profil-card__title">
                      {label("Public Profile")}
                    </h2>
                    <p className="profil-card__subtitle">
                      {label("This is how other players see your identity.")}
                    </p>
                  </div>
                </header>

                <div className="profil-preview-card">
                  <div className="profil-preview-card__avatar">
                    {profile.avatarUrl ? (
                      <img
                        src={profile.avatarUrl}
                        alt=""
                        className="profil-avatar-img"
                      />
                    ) : (
                      <span className="profil-avatar-initials" aria-hidden="true">
                        {getInitials(profile.displayName)}
                      </span>
                    )}
                  </div>
                  <div className="profil-preview-card__info">
                    <strong className="profil-preview-card__name">{profile.displayName}</strong>
                    <span className="profil-preview-card__handle">@{profile.username}</span>
                    <span className="profil-preview-card__since">
                      {t('memberSince', { date: formatMemberSince(profile.createdAt, language) })}
                    </span>
                  </div>
                </div>

                <p className="profil-privacy-note">
                  {label("Only your display name, username, avatar, and join date are public. Password hashes, session data, and account internals are never exposed.")}
                </p>

                <div className="profil-form-actions">
                  <Link
                    to={`/player/${encodeURIComponent(profile.username)}`}
                    className="btn-secondary profil-btn"
                  >
                    <span>{label("Open Public Profile")}</span>
                    <ExternalLink size={14} strokeWidth={1.8} />
                  </Link>
                </div>
              </section>
            </div>
          </div>
        )}
      </Motion.main>

      <Modal
        isOpen={confirmRemoveOpen}
        onClose={() => !removingAvatar && setConfirmRemoveOpen(false)}
        title={label("Remove Avatar")}
        description="Your custom avatar will be permanently removed and replaced with the default monogram."
        size="sm"
      >
        <div className="modal-actions">
          <button
            type="button"
            className="btn-primary profil-btn--danger-solid"
            onClick={handleRemoveAvatar}
            disabled={removingAvatar}
          >
            {removingAvatar ? label("Removing…") : label("Remove Avatar")}
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setConfirmRemoveOpen(false)}
            disabled={removingAvatar}
          >
            {label("Cancel")}
          </button>
        </div>
      </Modal>
    </div>
  );
}
