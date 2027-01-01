import { useState, useEffect, useCallback } from 'react';
import { Outlet, Link, useLocation } from 'react-router-dom';
import { Icon } from './icons.js';
import { Sidebar, TabBar } from './Sidebar.js';
import { AskPanel } from './ask/AskPanel.js';
import { NotificationCenter } from './NotificationCenter.js';
import { ThemeToggle } from './ThemeToggle.js';
import { SubscriptionBanner } from './SubscriptionBanner.js';
import { BillingBlockedModal } from './BillingBlockedModal.js';
import { useAuthStore } from '../stores/auth.js';
import { useAskStore } from '../stores/ask.js';

function useIsMobile(breakpoint = 768) {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia(`(max-width: ${breakpoint}px)`).matches
      : false,
  );

  useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${breakpoint}px)`);
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, [breakpoint]);

  return isMobile;
}

export function DashboardLayout() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const user = useAuthStore((s) => s.user);
  const { status, open: asking, setOpen: setAsking, loadStatus, clear } = useAskStore();
  // Without anybody who answers, only the owner can do something about it.
  const canAsk = !!status && (status.answers !== 'none' || user?.role === 'owner');
  const isMobile = useIsMobile();
  const location = useLocation();

  // What was asked belongs to who asked it.
  useEffect(() => {
    void loadStatus();
    return () => { setAsking(false); clear(); };
  }, [user?.id, loadStatus, setAsking, clear]);

  // Close mobile sidebar on route change — adjust state during render.
  const [seenPath, setSeenPath] = useState(location.pathname);
  if (seenPath !== location.pathname) {
    setSeenPath(location.pathname);
    setMobileSidebarOpen(false);
  }

  // Close mobile sidebar on Escape
  useEffect(() => {
    if (!mobileSidebarOpen) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobileSidebarOpen(false); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [mobileSidebarOpen]);

  // Prevent body scroll when mobile sidebar is open
  useEffect(() => {
    if (mobileSidebarOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [mobileSidebarOpen]);

  const handleSidebarToggle = useCallback(() => {
    if (isMobile) {
      setMobileSidebarOpen((prev) => !prev);
    } else {
      setSidebarCollapsed((prev) => !prev);
    }
  }, [isMobile]);

  return (
    <div className="shell" data-collapsed={(!isMobile && sidebarCollapsed) || undefined}>
      <header className="topnav">
        <Link to="/dashboard" className="topnav-logo">
          HOMER<span className="dot">.</span>
        </Link>
        {user?.isDemo && <span className="topnav-demo">Demo</span>}
        <div className="topnav-right">
          {canAsk && <button type="button" className="topnav-ask" aria-expanded={asking} onClick={() => setAsking(!asking)}><Icon name="ask" /><span>Ask</span></button>}
          <ThemeToggle compact />
          <NotificationCenter />
        </div>
      </header>

      {isMobile && mobileSidebarOpen && (
        <div className="sidebar-backdrop" onClick={() => setMobileSidebarOpen(false)} aria-hidden="true" />
      )}

      <Sidebar
        collapsed={isMobile ? false : sidebarCollapsed}
        onToggle={handleSidebarToggle}
        mobileOpen={mobileSidebarOpen}
      />

      <div className="dashboard-main">
        {!user?.isDemo && <SubscriptionBanner />}
        <main><Outlet /></main>
      </div>

      {isMobile && <TabBar onMore={handleSidebarToggle} moreOpen={mobileSidebarOpen} />}

      <AskPanel />
      <BillingBlockedModal />
    </div>
  );
}
