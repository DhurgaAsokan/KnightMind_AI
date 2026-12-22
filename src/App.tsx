/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { KnightMark, Navbar } from './components/Navbar';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { stopAllActiveVoicePlayback } from './lib/voicePlayback';
import { HomePage } from './pages/HomePage';

const WorkspacePage = lazy(() =>
  import('./pages/WorkspacePage').then((m) => ({ default: m.WorkspacePage })),
);
const ChessBasicsPage = lazy(() =>
  import('./pages/ChessBasicsPage').then((m) => ({ default: m.ChessBasicsPage })),
);
const PlayPage = lazy(() => import('./pages/PlayPage').then((m) => ({ default: m.PlayPage })));
const TutorPage = lazy(() => import('./pages/TutorPage').then((m) => ({ default: m.TutorPage })));
const PerformancePage = lazy(() =>
  import('./pages/PerformancePage').then((m) => ({ default: m.PerformancePage })),
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const LoginPage = lazy(() =>
  import('./pages/AuthPages').then((m) => ({ default: m.LoginPage })),
);
const RegisterPage = lazy(() =>
  import('./pages/AuthPages').then((m) => ({ default: m.RegisterPage })),
);

function RouteFallback() {
  return (
    <div className="min-h-[50vh] flex items-center justify-center px-4">
      <div className="flex items-center gap-3 text-sm font-semibold">
        <KnightMark className="w-9 h-9 animate-pulse" />
        <span className="km-brand-title">
          Loading <span className="km-brand-ai">KnightMind AI</span>...
        </span>
      </div>
    </div>
  );
}

function AppShell() {
  const location = useLocation();
  const isWorkspaceRoute =
    location.pathname.startsWith('/workspace') || location.pathname.startsWith('/learn');

  useEffect(() => {
    stopAllActiveVoicePlayback();
  }, [location.pathname]);

  return (
    <div className="min-h-screen flex flex-col km-canvas-bg text-[#0B2545]">
      <Navbar />
      <main className="flex-1">
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/basics" element={<ChessBasicsPage />} />
            <Route path="/workspace" element={<WorkspacePage />} />
            <Route path="/learn" element={<WorkspacePage />} />
            <Route path="/play" element={<PlayPage />} />
            <Route path="/tutor" element={<TutorPage />} />
            <Route path="/performance" element={<PerformancePage />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
      {!isWorkspaceRoute && <Footer />}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <BrowserRouter>
            <AppShell />
          </BrowserRouter>
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
