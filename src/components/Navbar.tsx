import React, { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { logoutUser } from '../lib/firebase';

export const BRAND_ICON_SRC =
  '/assets/aistudio/WhatsApp_Image_2026-12-21_at_11.44.48_AM_1edae9e6.jpeg';

export function KnightMark({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <span className={`km-icon-badge shrink-0 ${className}`}>
      <img
        src={BRAND_ICON_SRC}
        alt="KnightMind AI icon"
        decoding="async"
        className="select-none pointer-events-none"
      />
    </span>
  );
}

export function Navbar() {
  const { user, profile } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems = [
    { label: 'Home', to: '/' },
    { label: 'Chess Basics', to: '/basics' },
    { label: 'Workspace', to: '/workspace' },
    { label: 'Play', to: '/play' },
    { label: 'AI Tutor', to: '/tutor' },
    { label: 'Performance', to: '/performance' },
    { label: 'Library', to: '/dashboard' },
  ];

  const handleLogout = async () => {
    await logoutUser();
    setMobileOpen(false);
    navigate('/');
  };

  return (
    <header className="sticky top-0 z-40 bg-[#FFFFFF]/95 backdrop-blur-md border-b border-[#E2E8F0]">
      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
        <Link
          to="/"
          className="flex items-center gap-2.5 text-lg font-extrabold tracking-tight whitespace-nowrap shrink-0 group"
        >
          <KnightMark className="w-10 h-10 transition-transform duration-200 group-hover:scale-105" />
          <span className="leading-none">
            <span className="km-brand-title">KnightMind</span>{' '}
            <span className="km-brand-ai">AI</span>
          </span>
        </Link>

        <nav className="hidden lg:flex items-center gap-1 text-sm font-medium">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `whitespace-nowrap shrink-0 px-2.5 py-1.5 rounded-lg transition-colors ${
                  isActive
                    ? 'bg-[#0B2545] text-[#FFFFFF] font-semibold border-b-2 border-[#D4AF37]'
                    : 'text-[#334155] hover:text-[#0B2545] hover:bg-[#EFF6FF]'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="hidden lg:flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] text-[#0B2545] hover:border-[#D4AF37] transition-colors shrink-0"
          >
            {isDark ? <Sun className="w-4 h-4 text-[#D4AF37]" /> : <Moon className="w-4 h-4 text-[#133C73]" />}
          </button>

          {user ? (
            <div className="flex items-center gap-3">
              <Link
                to="/dashboard"
                className="text-xs font-semibold text-[#133C73] hover:text-[#0B2545] transition-colors whitespace-nowrap max-w-[140px] truncate"
              >
                {profile?.displayName || user.displayName || 'Account'}
              </Link>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="px-4 py-2 text-xs font-bold text-white bg-[#0B2545] rounded-lg hover:bg-[#133C73] transition-colors whitespace-nowrap shrink-0"
              >
                Sign Out
              </button>
            </div>
          ) : (
            <Link
              to="/login"
              className="px-4 py-2 text-xs font-bold text-[#FFFFFF] bg-[#0B2545] border border-[#0B2545] rounded-lg hover:bg-[#133C73] transition-colors whitespace-nowrap shrink-0 shadow-sm"
            >
              Login / Register
            </Link>
          )}
        </div>

        <div className="flex lg:hidden items-center gap-1">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] text-[#0B2545]"
          >
            {isDark ? <Sun className="w-4 h-4 text-[#D4AF37]" /> : <Moon className="w-4 h-4 text-[#133C73]" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-[#0B2545] hover:bg-[#EFF6FF]"
            aria-label="Toggle navigation menu"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="lg:hidden border-t border-[#E2E8F0] bg-[#FFFFFF] px-4 py-4 space-y-1.5 shadow-xl">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `block px-3.5 py-3 rounded-lg text-sm font-medium ${
                  isActive
                    ? 'bg-[#0B2545] text-[#FFFFFF] font-semibold'
                    : 'text-[#334155] hover:bg-[#EFF6FF] hover:text-[#0B2545]'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
          <div className="pt-2 border-t border-[#E2E8F0]">
            {user ? (
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="w-full px-4 py-3 text-sm font-bold text-[#FFFFFF] bg-[#0B2545] rounded-lg"
              >
                Sign Out ({profile?.displayName || 'Account'})
              </button>
            ) : (
              <Link
                to="/login"
                onClick={() => setMobileOpen(false)}
                className="block w-full text-center px-4 py-3 text-sm font-bold text-[#FFFFFF] bg-[#0B2545] rounded-lg"
              >
                Login / Register
              </Link>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
