import React from 'react';
import { createRoot } from 'react-dom/client';
import { AiTutorPage } from './pages/study/AiTutorPage.jsx';
import './styles/index.css';

function ReviewShell() {
  const [dark, setDark] = React.useState(false);
  return (
    <div className={`app-responsive-shell flex flex-col ${dark ? 'dark' : ''}`}>
      <header style={{ minHeight: 62 }} className="sticky top-0 z-30 flex items-center justify-between gap-3 px-4">
        <div className="glass-search-input rounded-full px-4 py-2 text-xs">Search for tutors, courses, or anything…</div>
        <button type="button" onClick={() => setDark((value) => !value)} className="rounded-full bg-white/70 p-2" aria-label="Switch theme">◐</button>
      </header>
      <main className="responsive-scroll-area mobile-nav-pb">
        <div className="route-transition"><AiTutorPage showToast={() => {}} /></div>
      </main>
      <nav className="studora-mobile-nav-shell" aria-label="Primary mobile navigation">
        <div className="studora-mobile-nav-dock flex items-center justify-around rounded-full bg-white/90 p-3 shadow-xl">
          <button type="button">Home</button><button type="button">Study</button><button type="button">NEXA</button><button type="button">Profile</button>
        </div>
      </nav>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<ReviewShell />);
