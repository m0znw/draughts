import { useI18n } from './platform/i18n/i18n';
import { Routes, Route, Navigate, useLocation } from "react-router-dom";

import SignUp from "./Components/auth/SignUp";
import SignIn from "./Components/auth/SignIn";
import Profil from "./Components/Profil";
import Home from "./pages/Home";
import Game from "./pages/Game";
import ChessGameView from "./games/chess/ChessGameView";
import { AuthProvider } from "./auth/AuthContext";
import { useAuth } from "./auth/useAuth";

function AuthLoading({ allowGuestFallback = false }) {
  const { t } = useI18n();
  const { refresh, status, playAsGuest } = useAuth();
  return (
    <div className="auth-loading" role="status">
      <span>
        {status === "error"
          ? t("authUnavailable")
          : t("restoreSession")}
      </span>
      <div className="auth-loading__actions">
        <button type="button" className="auth-inline-btn" onClick={() => refresh()}>
          {t("retry")}
        </button>
        {status === "error" && allowGuestFallback && (
          <button type="button" className="auth-inline-btn" onClick={() => playAsGuest()}>
            Play as Guest
          </button>
        )}
      </div>
    </div>
  );
}

function GuestOnlyRoute({ children }) {
  const { status, isAuthenticated } = useAuth();
  const location = useLocation();
  if (status === "loading" || status === "error") {
    return <AuthLoading allowGuestFallback />;
  }
  if (isAuthenticated) {
    const returnPath = location.state?.from?.pathname;
    return <Navigate to={returnPath?.startsWith("/") ? returnPath : "/home"} replace />;
  }
  return <>{children}</>;
}

function ProtectedRoute({ children }) {
  const { status, isAuthenticated } = useAuth();
  const location = useLocation();
  if (status === "loading" || status === "error") {
    return <AuthLoading />;
  }
  if (!isAuthenticated) {
    return <Navigate to="/signin" state={{ from: location }} replace />;
  }
  return <>{children}</>;
}

function GameAccessRoute({ children }) {
  const { status, isAuthenticated, isGuest } = useAuth();
  const location = useLocation();
  if (status === "loading" || status === "error") {
    return <AuthLoading allowGuestFallback />;
  }
  if (!isAuthenticated && !isGuest) {
    return <Navigate to="/home" state={{ from: location }} replace />;
  }
  return <>{children}</>;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/home" replace />} />
      <Route path="/signup" element={<GuestOnlyRoute><SignUp /></GuestOnlyRoute>} />
      <Route path="/signin" element={<GuestOnlyRoute><SignIn /></GuestOnlyRoute>} />

      <Route path="/home" element={<Home />} />
      <Route path="/profile" element={<ProtectedRoute><Profil /></ProtectedRoute>} />
      <Route path="/player/:username" element={<Profil publicView />} />

      <Route path="/game" element={<GameAccessRoute><Navigate to="/game/local" replace /></GameAccessRoute>} />
      <Route path="/game/local" element={<GameAccessRoute><Game mode="local" /></GameAccessRoute>} />
      <Route path="/room/:roomCode" element={<GameAccessRoute><Game mode="online" /></GameAccessRoute>} />

      <Route path="/chess/local" element={<GameAccessRoute><ChessGameView mode="local" /></GameAccessRoute>} />
      <Route path="/chess/room/:roomCode" element={<GameAccessRoute><ChessGameView mode="online" /></GameAccessRoute>} />

      <Route path="*" element={<Home notFound />} />
    </Routes>
  );
}

function App() {
  return <AuthProvider><AppRoutes /></AuthProvider>;
}

export default App;
