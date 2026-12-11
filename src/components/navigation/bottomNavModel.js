import {
  BookOpen,
  GraduationCap,
  House,
  MessageSquare,
  Sparkles,
  UserRoundSearch,
} from 'lucide-react';

export function getBottomNavItems({ isTutor = false, unreadMessages = 0 } = {}) {
  return [
    { id: 'tutors', label: 'Find Tutor', icon: UserRoundSearch, isActive: (tab) => tab === 'tutors' },
    {
      id: 'messages',
      label: 'Chat',
      icon: MessageSquare,
      badge: unreadMessages > 0 ? unreadMessages : null,
      isActive: (tab) => ['messages', 'community', 'calls'].includes(tab),
    },
    {
      id: 'dashboard',
      label: 'Home',
      icon: House,
      primary: true,
      isActive: (tab) => ['dashboard', 'overview'].includes(tab),
    },
    isTutor
      ? { id: 'tutor-dashboard', label: 'Tutor', icon: GraduationCap, isActive: (tab) => tab === 'tutor-dashboard' }
      : { id: 'learning', label: 'Learn', icon: Sparkles, isActive: (tab) => ['learning', 'ai'].includes(tab) },
    { id: 'study', label: 'Study', icon: BookOpen, isActive: (tab) => ['study', 'study-session'].includes(tab) },
  ];
}
