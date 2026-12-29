import {
  BookOpen,
  House,
  MessageSquare,
  Sparkles,
  UserRoundSearch,
} from 'lucide-react';

export function getBottomNavItems({ unreadMessages = 0 } = {}) {
  return [
    {
      id: 'tutors',
      label: 'Find Tutor',
      icon: UserRoundSearch,
      isActive: (tab) => tab === 'tutors',
    },
    { id: 'study', label: 'Study', icon: BookOpen, isActive: (tab) => ['study', 'study-session'].includes(tab) },
    {
      id: 'dashboard',
      label: 'Home',
      icon: House,
      primary: true,
      isActive: (tab) => ['dashboard', 'overview'].includes(tab),
    },
    { id: 'learning', label: 'NEXA', icon: Sparkles, accent: true, isActive: (tab) => ['learning', 'ai'].includes(tab) },
    {
      id: 'messages',
      label: 'Chat',
      icon: MessageSquare,
      badge: unreadMessages > 0 ? unreadMessages : null,
      isActive: (tab) => ['messages', 'community', 'calls'].includes(tab),
    },
  ];
}
