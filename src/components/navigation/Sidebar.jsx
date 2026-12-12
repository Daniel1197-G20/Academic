import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  GraduationCap,
  BookOpen,
  FileCheck2,
  UserRoundSearch,
  MessageSquare,
  Settings,
  Sparkles,
  BrainCircuit,
  PhoneCall,
  CalendarCheck,
  LibraryBig,
  TrendingUp,
  Bell,
  UserRound,
  ChevronLeft,
  ChevronRight,
  Presentation,
} from 'lucide-react';
import { StudoraMark } from '../ui';
import { useBilling } from '../../context/BillingContext';

export function Sidebar({
  activeTab,
  onSelectTab,
  collapsed = false,
  onToggleCollapse,
  userProfile,
  onLogout,
  unreadMessages = 0,
  unreadNotifications = 0,
  className = ''
}) {
  const isTutor = userProfile?.role === 'tutor';
  const { isPremium } = useBilling();
  const navRef = useRef(null);
  const [indicator, setIndicator] = useState(null);
  const [hasPositionedIndicator, setHasPositionedIndicator] = useState(false);
  const [scrollEdges, setScrollEdges] = useState({ top: false, bottom: false });

  // Several requested shortcuts lead to existing combined workspaces. Keep the
  // canonical route active so one destination never lights up multiple rows.
  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, activeFor: ['dashboard', 'overview'] },
    { id: 'learning', label: 'Learning', icon: Sparkles, activeFor: ['learning'] },
    { id: 'tutors', label: 'Find Tutor', icon: UserRoundSearch, activeFor: ['tutors'] },
    { id: 'study', label: 'Study', icon: BookOpen, activeFor: ['study'] },
    { id: 'cgpa', label: 'My Courses', icon: GraduationCap, activeFor: ['cgpa'] },
    { id: 'study', label: 'Study Plans', icon: CalendarCheck, activeFor: [] },
    { id: 'ai', label: 'NEXA AI', icon: BrainCircuit, activeFor: ['ai'] },
    { id: 'test-prep', label: 'Assessments', icon: FileCheck2, activeFor: ['test-prep', 'prep'] },
    { id: 'messages', label: 'Messages', icon: MessageSquare, activeFor: ['messages', 'community'], badge: unreadMessages > 0 ? unreadMessages : null },
    { id: 'calls', label: 'Calls', icon: PhoneCall, activeFor: ['calls'] },
    ...(!isTutor ? [{ id: 'my-bookings', label: 'My Bookings', icon: CalendarCheck, activeFor: ['my-bookings'] }] : []),
    { id: 'ai', label: 'Resources', icon: LibraryBig, activeFor: [] },
    { id: 'cgpa', label: 'Progress', icon: TrendingUp, activeFor: [] },
    { id: 'settings/subscription', label: 'Settings', icon: Settings, activeFor: ['settings/subscription', 'settings', 'settings-subscription'] },
    { id: 'notifications', label: 'Notifications', icon: Bell, activeFor: ['notifications'], badge: unreadNotifications > 0 ? unreadNotifications : null },
    { id: 'profile', label: 'Profile', icon: UserRound, activeFor: ['profile'] },
    ...(isTutor ? [{ id: 'tutor-dashboard', label: 'Tutor Dashboard', icon: Presentation, activeFor: ['tutor-dashboard'] }] : []),
  ];

  const positionIndicator = () => {
    const currentNav = navRef.current;
    if (!currentNav) return;
    const itemIndex = navItems.findIndex((candidate) => candidate.activeFor.includes(activeTab));
    if (collapsed && itemIndex >= 5) {
      setIndicator(null);
      return;
    }
    const button = itemIndex >= 0 && currentNav.querySelector(`[data-nav-index="${itemIndex}"]`);
    if (!button) {
      setIndicator(null);
      return;
    }
    button.scrollIntoView({ block: 'nearest' });
    const navRect = currentNav.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    setIndicator({ top: buttonRect.top - navRect.top + currentNav.scrollTop, height: buttonRect.height });
    setHasPositionedIndicator(true);
  };

  const updateScrollEdges = () => {
    const nav = navRef.current;
    if (!nav) return;
    const maxScroll = nav.scrollHeight - nav.clientHeight;
    setScrollEdges((current) => {
      const next = { top: nav.scrollTop > 1, bottom: maxScroll > 1 && nav.scrollTop < maxScroll - 1 };
      return current.top === next.top && current.bottom === next.bottom ? current : next;
    });
  };

  useLayoutEffect(() => {
    positionIndicator();
    updateScrollEdges();
    const handleResize = () => {
      positionIndicator();
      updateScrollEdges();
    };
    const observer = typeof ResizeObserver !== 'undefined' && navRef.current
      ? new ResizeObserver(handleResize)
      : null;
    if (observer && navRef.current) observer.observe(navRef.current);
    window.addEventListener('resize', handleResize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', handleResize);
    };
  }, [activeTab, collapsed, isTutor]);

  const renderNavItem = (item, index) => {
    const Icon = item.icon;
    const isActive = item.activeFor.includes(activeTab);
    const isAdditional = index >= 5;
    return (
      <button
        key={`${item.label}-${index}`}
        data-nav-index={index}
        data-nav-id={item.id}
        title={collapsed ? item.label : undefined}
        type="button"
        onClick={() => onSelectTab(item.id)}
        aria-label={item.label}
        aria-current={isActive ? 'page' : undefined}
        tabIndex={collapsed && isAdditional ? -1 : undefined}
        style={isAdditional ? { transitionDelay: `${collapsed ? (navItems.length - index) * 12 : (index - 5) * 18}ms` } : undefined}
        className={`glass-nav-item group relative z-10 flex shrink-0 items-center ${collapsed ? 'h-8 min-h-8 w-10 justify-center px-0' : 'h-10 min-h-10 w-full gap-3 px-3'} rounded-2xl py-0 text-xs font-semibold transition-[color,background,transform,opacity] duration-200 text-left active:scale-[.96] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89B3C]
          ${isActive ? 'is-active font-bold' : ''} ${isAdditional && collapsed ? '-translate-y-1 opacity-0' : 'translate-y-0 opacity-100'} motion-reduce:transition-none`}
      >
        <span className="relative shrink-0">
          <Icon className="glass-nav-icon h-[18px] w-[18px] transition-transform duration-200 group-hover:scale-105 motion-reduce:transition-none" />
          {item.badge != null && collapsed && <span className="absolute -right-2 -top-2 min-w-4 rounded-full bg-[#C24141] px-1 text-center text-[9px] leading-4 text-white">{item.badge}</span>}
        </span>
        {!collapsed && (
          <div className="flex min-w-0 flex-1 items-center justify-between">
            <span className="truncate">{item.label}</span>
            {item.badge != null && <span className="glass-sidebar-badge min-w-[18px] rounded-full px-2 py-0.5 text-center text-[10px] font-bold leading-none shadow-sm">{item.badge}</span>}
          </div>
        )}
      </button>
    );
  };

  return (
    <aside
      data-collapsed={collapsed}
      className={`hidden xl:flex flex-col z-30 select-none sticky top-3 my-3 ml-3 shrink-0 no-scrollbar glass-sidebar rounded-[30px] transition-[width,height] duration-300 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none
        ${collapsed ? 'w-14 h-fit max-h-[221px] overflow-visible' : 'w-[236px] h-[calc(100dvh-24px)] overflow-hidden'} ${className}`}
    >
      <div className={`shrink-0 ${collapsed ? 'px-[7px] pt-[7px] pb-1' : 'px-4 pt-4 pb-4'}`}>
        <div className="flex items-center gap-3">
          {!collapsed && (
            <>
          <div className="glass-sidebar-brand-mark w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 shadow-sm">
            <StudoraMark className="w-5 h-5" strokeWidth={2.4} />
          </div>
            <div className="flex flex-col min-w-0">
              <span className="glass-sidebar-brand-name font-extrabold text-lg tracking-tight leading-tight font-sans">Studora</span>
              <span className="glass-sidebar-muted text-[9px] leading-none tracking-[0.12em] uppercase">Learn · Connect · Excel</span>
            </div>
            </>
          )}
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`glass-sidebar-toggle grid shrink-0 place-items-center rounded-xl transition-colors active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89B3C] ${collapsed ? 'h-7 w-10' : 'ml-auto h-9 w-9'}`}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
      <nav
        ref={navRef}
        aria-label="Main navigation"
        onScroll={updateScrollEdges}
        data-scroll-top={scrollEdges.top}
        data-scroll-bottom={scrollEdges.bottom}
        className={`glass-nav-scroll relative flex min-h-0 flex-1 flex-col overscroll-contain no-scrollbar ${collapsed ? 'items-center gap-0.5 overflow-hidden px-[7px] py-[7px]' : 'gap-1.5 overflow-x-hidden overflow-y-auto px-2.5 py-2'}`}
      >
        {indicator && (
          <span
            aria-hidden="true"
            className={`glass-nav-indicator pointer-events-none absolute ${collapsed ? 'left-[7px] right-[7px]' : 'left-2.5 right-2.5'} top-0 rounded-2xl ${hasPositionedIndicator ? 'transition-[transform,height] duration-300 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none' : ''}`}
            style={{ height: indicator.height, transform: `translateY(${indicator.top}px)` }}
          />
        )}
        {navItems.slice(0, 5).map((item, index) => renderNavItem(item, index))}
        <div
          aria-hidden={collapsed}
          className={`nav-reveal flex w-full shrink-0 flex-col overflow-hidden transition-[max-height,opacity] duration-300 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none ${collapsed ? 'pointer-events-none max-h-0 gap-0.5 opacity-0' : 'max-h-[700px] gap-1.5 opacity-100'}`}
        >
          {navItems.slice(5).map((item, offset) => renderNavItem(item, offset + 5))}
        </div>
      </nav>
      </div>

      {!collapsed && !isPremium && (
        <div className="shrink-0 px-3 pb-3 pt-2">
          <button
            type="button"
            onClick={() => onSelectTab('pricing')}
            className="glass-sidebar-upgrade w-full py-3 px-3 rounded-2xl text-xs font-bold flex items-center justify-center gap-2 shadow-sm hover:brightness-105 transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C89B3C] motion-reduce:transition-none"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Upgrade to Premium</span>
          </button>
        </div>
      )}
    </aside>
  );
}
