import { Navigate, Route, Routes } from 'react-router-dom';
import Home from '../pages/Home';
import Game from '../pages/Game';

// Route definitions for the existing pages. App remains unchanged until integration.
export default function AppRouter() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/game" element={<Navigate to="/game/local" replace />} />
      <Route path="/game/local" element={<Game mode="local" />} />
      <Route path="/room/:roomCode" element={<Game mode="online" />} />
      <Route path="*" element={<Home notFound />} />
    </Routes>
  );
}
