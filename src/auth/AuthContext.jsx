import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { authApi, AuthApiError, resolveAvatarUrl } from '../services/authApi';
import { clearStoredGuestToken, socketService } from '../services/socketService';
import { AuthContext } from './useAuth';

const GUEST_STORAGE_KEY = 'draughts_guest_mode';

function readGuestFlag() {
  try {
    return window.sessionStorage.getItem(GUEST_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeGuestFlag(enabled) {
  try {
    if (enabled) window.sessionStorage.setItem(GUEST_STORAGE_KEY, '1');
    else window.sessionStorage.removeItem(GUEST_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

function normalizeUser(rawUser) {
  if (!rawUser || !rawUser.id || !rawUser.username) return null;
  return {
    id: rawUser.id,
    username: rawUser.username,
    displayName: rawUser.displayName || rawUser.username,
    avatarUrl: resolveAvatarUrl(rawUser.avatarUrl),
    rawAvatarUrl: rawUser.avatarUrl || null,
    createdAt: rawUser.createdAt ?? null,
  };
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('loading');
  const [authError, setAuthError] = useState('');
  const [socketStatus, setSocketStatus] = useState(() => socketService.getStatus());
  const inFlightRefreshRef = useRef(null);

  const refresh = useCallback(async (signal) => {
    // Avoid duplicate concurrent /api/auth/me calls on initial mount (e.g. StrictMode)
    if (inFlightRefreshRef.current && !signal) {
      return inFlightRefreshRef.current;
    }

    const run = (async () => {
      try {
        const result = await authApi.currentUser({ signal });
        const normalized = normalizeUser(result.user);
        if (!normalized) {
          throw new AuthApiError('The authentication service returned an invalid user.', 500);
        }
        writeGuestFlag(false);
        setUser(normalized);
        setAuthError('');
        setStatus('authenticated');
        return normalized;
      } catch (error) {
        if (error?.name === 'AbortError') return null;
        if (error instanceof AuthApiError && error.status === 401) {
          setUser(null);
          setAuthError('');
          setStatus(readGuestFlag() ? 'guest' : 'unauthenticated');
          return null;
        }
        if (readGuestFlag()) {
          setUser(null);
          setAuthError('');
          setStatus('guest');
          return null;
        }
        setUser(null);
        setAuthError(error?.message || 'The authentication service is unavailable.');
        setStatus('error');
        return null;
      } finally {
        if (inFlightRefreshRef.current === run) {
          inFlightRefreshRef.current = null;
        }
      }
    })();

    inFlightRefreshRef.current = run;
    return run;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    Promise.resolve().then(() => refresh(controller.signal));
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    const unsubscribe = socketService.onStatusChange(setSocketStatus);

    if (status === 'authenticated') {
      socketService.connect({ mode: 'registered' });
    } else if (status === 'guest') {
      socketService.connect({ mode: 'guest' });
    } else if (status === 'unauthenticated' || status === 'error') {
      socketService.disconnect();
    }

    return unsubscribe;
  }, [status]);

  const login = useCallback(async (credentials) => {
    const result = await authApi.login(credentials);
    const normalized = normalizeUser(result.user);
    writeGuestFlag(false);
    clearStoredGuestToken();
    socketService.disconnect();
    setUser(normalized);
    setAuthError('');
    setStatus('authenticated');
    return normalized;
  }, []);

  const register = useCallback(async (credentials) => {
    return authApi.register(credentials);
  }, []);

  const logout = useCallback(async () => {
    try {
      if (status === 'authenticated') {
        await authApi.logout();
      }
    } finally {
      writeGuestFlag(false);
      clearStoredGuestToken();
      socketService.disconnect();
      setUser(null);
      setAuthError('');
      setStatus('unauthenticated');
    }
  }, [status]);

  const playAsGuest = useCallback(() => {
    writeGuestFlag(true);
    clearStoredGuestToken();
    socketService.disconnect();
    setUser(null);
    setAuthError('');
    setStatus('guest');
  }, []);

  const updateUser = useCallback((updatedUser) => {
    const normalized = normalizeUser(updatedUser);
    if (normalized) {
      writeGuestFlag(false);
      setUser(normalized);
      setStatus('authenticated');
    }
  }, []);

  const isAuthenticated = status === 'authenticated' && Boolean(user);
  const isGuest = status === 'guest';

  const identity = useMemo(() => {
    if (isAuthenticated) {
      return {
        kind: 'registered',
        id: user.id,
        username: user.username,
        displayName: user.displayName || user.username,
        avatarUrl: user.avatarUrl,
        createdAt: user.createdAt,
      };
    }
    if (isGuest) {
      return {
        kind: 'guest',
        id: null,
        username: null,
        displayName: 'Guest',
        avatarUrl: null,
        createdAt: null,
      };
    }
    return null;
  }, [isAuthenticated, isGuest, user]);

  const value = useMemo(() => ({
    user,
    status,
    authError,
    socketStatus,
    isAuthenticated,
    isGuest,
    identity,
    refresh,
    login,
    register,
    logout,
    playAsGuest,
    updateUser,
  }), [
    user,
    status,
    authError,
    socketStatus,
    isAuthenticated,
    isGuest,
    identity,
    refresh,
    login,
    register,
    logout,
    playAsGuest,
    updateUser,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
