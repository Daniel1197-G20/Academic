import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { clsx } from 'clsx';
import {
  LayoutDashboard,
  Users,
  GraduationCap,
  FileText,
  CreditCard,
  ScrollText,
  ChevronLeft,
  ChevronRight,
  LogOut,
  ShieldCheck,
  HelpCircle,
  Mail,
  Menu,
  X,
} from 'lucide-react';
import { useAdminAuth } from '../context/AdminAuthContext';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, exact: true },
  { to: '/applications', label: 'Tutor Applications', icon: FileText },
  { to: '/tutors', label: 'Tutor Directory', icon: GraduationCap },
  { to: '/users', label: 'Users', icon: Users },
  { to: '/assessments', label: 'Assessments', icon: HelpCircle },
  { to: '/payments', label: 'Payments & Payouts', icon: CreditCard },
  { to: '/campaigns', label: 'Email Communications', icon: Mail },
  { to: '/audit-logs', label: 'Audit Logs', icon: ShieldCheck },
];

export function AdminSidebar() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { profile, signOut } = useAdminAuth();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    await signOut();
    navigate('/login');
  };

  return (
    <>
      {/* Mobile Top Bar */}
      <div className="md:hidden sticky top-0 z-30 flex items-center justify-between bg-navy text-white px-4 py-2.5 border-b border-white/10">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-academic flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4 text-white" />
          </div>
          <div>
            <p className="text-sm font-bold leading-none tracking-tight">Sabihub</p>
            <p className="text-[10px] text-white/50 font-mono mt-0.5 uppercase tracking-wider">Admin</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="w-11 h-11 rounded-btn flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 transition-colors"
          aria-label="Open admin menu"
        >
          <Menu className="w-5 h-5" />
        </button>
      </div>

      {/* Mobile Drawer Backdrop */}
      {mobileOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/50 backdrop-blur-xs"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={clsx(
          'flex flex-col bg-navy text-white transition-all duration-200 ease-out shrink-0',
          'fixed inset-y-0 left-0 z-50 w-64 md:static md:min-h-screen',
          mobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0',
          collapsed ? 'md:w-16' : 'md:w-56'
        )}
      >
        {/* Logo */}
        <div className={clsx('flex items-center justify-between gap-2.5 px-4 py-5 border-b border-white/10', collapsed && 'md:justify-center md:px-0')}>
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-academic flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4 text-white" />
            </div>
            {(!collapsed || mobileOpen) && (
              <div>
                <p className="text-sm font-bold leading-none tracking-tight">Sabihub</p>
                <p className="text-[10px] text-white/50 font-mono mt-0.5 uppercase tracking-wider">Admin</p>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="md:hidden w-9 h-9 rounded-btn flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10"
            aria-label="Close admin menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto py-3 scrollbar-thin space-y-1 px-2">
        {NAV_ITEMS.map(({ to, label, icon: Icon, exact }) => {
          return (
            <NavLink
              key={to}
              to={to}
              end={exact}
              onClick={() => setMobileOpen(false)}
              title={collapsed ? label : undefined}
              className={({ isActive }) =>
                clsx(
                  'flex items-center gap-3 px-3 py-2.5 rounded-btn text-xs font-semibold transition-colors duration-150',
                  collapsed && 'justify-center px-0',
                  isActive
                    ? 'bg-academic text-white shadow-subtle'
                    : 'text-white/70 hover:bg-white/10 hover:text-white'
                )
              }
            >
              <Icon className="w-4 h-4 shrink-0" />
              {!collapsed && <span>{label}</span>}
            </NavLink>
          );
        })}
      </nav>

      {/* Admin identity + sign out */}
      <div className="border-t border-white/10 p-3 space-y-2">
        {!collapsed && profile && (
          <div className="px-1">
            <p className="text-xs font-semibold text-white truncate">{profile.full_name || 'Administrator'}</p>
            <p className="text-[10px] text-academic-light font-mono">role: admin</p>
          </div>
        )}
        <button
          onClick={handleSignOut}
          title={collapsed ? 'Sign out' : undefined}
          className={clsx(
            'w-full flex items-center gap-2.5 px-3 py-2 rounded-btn text-xs font-semibold text-white/60 hover:text-white hover:bg-white/5 transition-colors cursor-pointer',
            collapsed && 'justify-center'
          )}
        >
          <LogOut className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Sign Out</span>}
        </button>
      </div>

      {/* Collapse toggle (desktop only) */}
      <button
        onClick={() => setCollapsed((c) => !c)}
        className="hidden md:flex absolute -right-3 top-6 w-6 h-6 rounded-full bg-navy border border-white/20 items-center justify-center text-white/60 hover:text-white hover:border-white/40 transition-colors cursor-pointer z-10 shadow-sm"
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      >
        {collapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronLeft className="w-3 h-3" />}
      </button>
      </aside>
    </>
  );
}
