import { useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuthStore } from '../stores/auth.js';
import { useMessagesStore } from '../stores/messages.js';
import { Icon, type IconName } from './icons.js';

interface NavItem { label: string; path: string; icon: IconName; end?: boolean }

/** The work of a day, in its order. */
const WORK: NavItem[] = [
  { label: 'Today', path: '/dashboard', icon: 'today', end: true },
  { label: 'Plan', path: '/dashboard/dispatch', icon: 'plan' },
  { label: 'Orders', path: '/dashboard/orders', icon: 'orders' },
  { label: 'Routes', path: '/dashboard/routes', icon: 'routes' },
  { label: 'Messages', path: '/dashboard/messages', icon: 'messages' },
];

/** What is set up once and looked at now and then. */
const SHOP: NavItem[] = [
  { label: 'Drivers', path: '/dashboard/fleet/drivers', icon: 'drivers' },
  { label: 'Vehicles', path: '/dashboard/fleet/vehicles', icon: 'vehicles' },
  { label: 'Analytics', path: '/dashboard/analytics', icon: 'numbers' },
  { label: 'Import', path: '/dashboard/migrate', icon: 'bringIn' },
  { label: 'Settings', path: '/dashboard/settings', icon: 'settings' },
];

function Item({ item, unread = 0 }: { item: NavItem; unread?: number }) {
  return (
    <NavLink to={item.path} end={item.end} title={item.label} className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}>
      <span className="icon"><Icon name={item.icon} /></span>
      <span className="label">{item.label}</span>
      {unread > 0 && <span className="badge-count">{unread > 99 ? '99+' : unread}</span>}
    </NavLink>
  );
}

export function Sidebar({ collapsed, onToggle, mobileOpen }: { collapsed: boolean; onToggle: () => void; mobileOpen?: boolean }) {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const unread = useMessagesStore((s) => s.unreadCount);
  const fetchUnreadCount = useMessagesStore((s) => s.fetchUnreadCount);

  useEffect(() => { fetchUnreadCount(); }, [fetchUnreadCount]);

  return (
    <nav className={`sidebar${collapsed ? ' collapsed' : ''}${mobileOpen ? ' mobile-open' : ''}`} aria-label="Pages">
      <div className="sidebar-nav">
        {WORK.map((item) => <Item key={item.path} item={item} unread={item.icon === 'messages' ? unread : 0} />)}
        <div className="sidebar-shop">
          {SHOP.map((item) => <Item key={item.path} item={item} />)}
        </div>
      </div>
      <div className="sidebar-user">
        <span className="name">{user?.name}</span>
        <button type="button" className="signout" onClick={logout} title="Sign out"><Icon name="leave" size={18} /><span className="label">Sign out</span></button>
      </div>
      <button type="button" className="sidebar-toggle" onClick={onToggle} aria-label={collapsed ? 'Show names' : 'Only icons'}>
        <Icon name={collapsed ? 'forward' : 'back'} size={16} />
      </button>
    </nav>
  );
}

/** The same pages under the thumb. The last one opens the rest. */
export function TabBar({ onMore, moreOpen }: { onMore: () => void; moreOpen: boolean }) {
  const unread = useMessagesStore((s) => s.unreadCount);
  return (
    <nav className="tabbar" aria-label="Main pages">
      {WORK.filter((i) => i.icon !== 'routes').map((item) => <Item key={item.path} item={item} unread={item.icon === 'messages' ? unread : 0} />)}
      <button type="button" className="sidebar-link mobile-menu-toggle" onClick={onMore} aria-expanded={moreOpen}>
        <span className="icon"><Icon name={moreOpen ? 'close' : 'more'} /></span>
        <span className="label">More</span>
      </button>
    </nav>
  );
}
