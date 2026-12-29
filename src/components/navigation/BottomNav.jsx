import React from 'react';
import { getBottomNavItems } from './bottomNavModel';

export function BottomNav({ activeTab, onSelectTab, unreadMessages = 0, isTutor = false }) {
  const items = getBottomNavItems({ unreadMessages, isTutor });

  return (
    <nav aria-label="Primary mobile navigation" className="studora-mobile-nav-shell xl:hidden">
      <div className="glass-floating-dock studora-mobile-nav-dock">
        {items.map((item) => {
          const Icon = item.icon;
          const active = item.isActive(activeTab);
          const accessibleName = item.badge
            ? `${item.label}, ${item.badge} unread messages`
            : item.label;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-label={accessibleName}
              aria-current={active ? 'page' : undefined}
              title={item.label}
              className={`studora-mobile-nav-link ${item.primary ? 'is-home' : ''} ${item.accent ? 'is-nexa' : ''} ${active ? 'is-active' : ''}`}
            >
              <span className="studora-mobile-nav-icon-wrap">
                <Icon aria-hidden="true" className="studora-mobile-nav-icon studora-mobile-nav-icon-base" strokeWidth={item.primary ? 2.1 : 1.9} />
                <Icon aria-hidden="true" className="studora-mobile-nav-icon studora-mobile-nav-icon-active" strokeWidth={item.primary ? 2.2 : 2.1} />
                {item.badge ? (
                  <span className="studora-mobile-nav-badge" aria-hidden="true">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                ) : null}
              </span>
              <span className="studora-mobile-nav-label">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
