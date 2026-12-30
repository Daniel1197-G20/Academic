import React, { useState, useEffect, useMemo } from 'react';
import heroCampusImg from '../../images/Golden Campus Walkway at Dusk.png';
import nextChapterCampusImg from '../../images/Modern University Campus in Daylight.png';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileText,
  GraduationCap,
  Layers,
  Menu,
  MessageSquare,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Users,
  Video,
  X
} from 'lucide-react';
import { SabihubMark } from '../../components/ui/StudoraLogo';
import { useBilling } from '../../context/BillingContext';
import { useTutorMarketplace } from '../../hooks/useTutorMarketplace';
import { api } from '../../services/api/client';
import '../../styles/landing-light.css';

const FAQ_ITEMS = [
  {
    q: 'What is Sabihub?',
    a: 'Sabihub is an all-in-one academic platform built for students. It brings together CGPA calculation, study planning, test preparation, NEXA AI academic assistance, and verified tutor discovery and booking in one unified workspace.'
  },
  {
    q: 'Who can use Sabihub?',
    a: 'Sabihub is designed for university and college students who want structured academic planning, personalized AI study support, and access to subject tutors—as well as qualified tutors who want to teach and manage sessions on the platform.'
  },
  {
    q: 'How does NEXA work?',
    a: 'NEXA by Sabihub is your intelligent academic assistant. You can ask academic questions, work through challenging concepts step by step, and upload course notes or study documents so NEXA grounds its explanations in your own learning materials.'
  },
  {
    q: 'Can I find and book tutors?',
    a: 'Yes. You can browse the Sabihub Tutor Marketplace, filter by subject, review tutor profiles and session options, and book online or in-person learning sessions directly through the platform.'
  },
  {
    q: 'Can I calculate my CGPA?',
    a: 'Yes. Sabihub includes a multi-scale CGPA calculator supporting 4.0, 5.0, and 7.0 grading scales, allowing you to log courses, credit units, and track your semester-by-semester academic standing.'
  },
  {
    q: 'Does Sabihub have free access?',
    a: 'Yes. The Basic plan is free and includes core CGPA calculation, up to 2 active study plans, 5 practice tests per month, 7 NEXA AI queries per month, tutor marketplace browsing, and 5 tutor bookings per month.'
  },
  {
    q: 'How do subscriptions work?',
    a: 'Sabihub offers flexible monthly plans—Basic (Free), Student, Pro, and Premium—powered by Paystack. Upgrading unlocks higher or unlimited quotas for NEXA AI, test preparation, study plans, tutor bookings, and HD video tutoring.'
  },
  {
    q: 'Can I access Sabihub on mobile?',
    a: 'Yes. Sabihub is fully responsive across desktop, tablet, and mobile browsers, and can also be installed as a Progressive Web App (PWA) on your home screen for a fast, app-like experience.'
  }
];

export function LandingPage({ onNavigate, onSelectPlan, onOpenCookieSettings }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [productMenuOpen, setProductMenuOpen] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState(0);
  const { plans: contextPlans } = useBilling();
  const [dbPlans, setDbPlans] = useState([]);
  const { tutors } = useTutorMarketplace({ limit: 3 });

  const fallbackPlans = useMemo(() => [
    {
      id: 'plan_basic',
      code: 'basic',
      name: 'Basic',
      description: 'For students getting started.',
      amount: 0,
      amountKobo: 0,
      interval: 'monthly',
      features: [
        'CGPA calculator',
        'Basic study planner (up to 2 plans)',
        'Test prep (5 tests/month)',
        'Tutor marketplace browsing',
        'Tutor bookings (5/month)',
        'NEXA AI (7 queries/month)',
        'Basic academic profile'
      ]
    },
    {
      id: 'plan_student',
      code: 'student',
      name: 'Student',
      description: 'For students who want more structure and support.',
      amount: 2500,
      amountKobo: 250000,
      interval: 'monthly',
      isPopular: true,
      features: [
        'Everything in Basic',
        'Advanced CGPA tracking & forecasting',
        'Advanced study planning (unlimited)',
        'Test prep (10 tests/month)',
        'NEXA AI (15 queries/month)',
        'Tutor bookings (10/month)',
        'Private groups',
        'Academic progress tracking'
      ]
    },
    {
      id: 'plan_pro',
      code: 'pro',
      name: 'Pro',
      description: 'For students who want advanced academic tools.',
      amount: 5000,
      amountKobo: 500000,
      interval: 'monthly',
      features: [
        'Everything in Student',
        'NEXA AI (30 queries/month)',
        'Test prep (20 tests/month)',
        'Tutor bookings (20/month)',
        'Video tutoring (10 hrs/month)',
        'Advanced analytics & grade curves',
        'More premium resources',
        'Increased usage limits'
      ]
    },
    {
      id: 'plan_premium',
      code: 'premium',
      name: 'Premium',
      description: 'For students who want the complete experience.',
      amount: 10000,
      amountKobo: 1000000,
      interval: 'monthly',
      features: [
        'Everything in Pro',
        'Unlimited NEXA AI queries',
        'Unlimited test preparation',
        'Unlimited tutor bookings',
        'Full advanced analytics',
        'Premium resources vault',
        'Priority tutor matching',
        'Priority support'
      ]
    }
  ], []);

  useEffect(() => {
    let isMounted = true;
    async function loadDynamicPlans() {
      try {
        const res = await api.getBillingPlans();
        if (isMounted && res?.plans?.length > 0) {
          setDbPlans(res.plans);
        }
      } catch {
        // Fallback plans remain active
      }
    }
    loadDynamicPlans();
    return () => { isMounted = false; };
  }, []);

  const displayPlans = useMemo(() => {
    const rawList = dbPlans.length > 0 ? dbPlans : (contextPlans.length > 0 ? contextPlans : fallbackPlans);
    return fallbackPlans.map((fb) => {
      const match = rawList.find((p) => p.code === fb.code);
      if (!match) return fb;
      return {
        ...fb,
        ...match,
        features: Array.isArray(match.features) && match.features.length > 0 ? match.features : fb.features
      };
    });
  }, [dbPlans, contextPlans, fallbackPlans]);

  const scrollToSection = (id) => {
    setMobileMenuOpen(false);
    setProductMenuOpen(false);
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const formatNaira = (amount) => {
    if (!amount || amount === 0) return 'Free';
    return `₦${Number(amount).toLocaleString('en-NG')}`;
  };

  return (
    <div
      data-landing-theme="light"
      style={{ colorScheme: 'light' }}
      className="min-h-screen overflow-x-clip bg-[#F8FAF7] text-[#0F172A] font-sans selection:bg-[#176B4D]/15 selection:text-[#176B4D]"
    >
      {/* Subtle Academic-Green & Soft Neutral Backdrop */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div className="absolute -top-40 left-1/2 h-[640px] w-[1100px] -translate-x-1/2 rounded-full bg-[radial-gradient(ellipse_at_center,_rgba(23,107,77,0.10)_0%,_rgba(248,250,247,0.4)_50%,_rgba(248,250,247,0)_75%)] blur-2xl" />
        <div className="absolute top-[22%] right-[-10%] h-[420px] w-[420px] rounded-full bg-[radial-gradient(circle,_rgba(23,107,77,0.06)_0%,_rgba(248,250,247,0)_70%)] blur-3xl" />
        <div className="absolute bottom-[-10%] left-[-8%] h-[480px] w-[480px] rounded-full bg-[radial-gradient(circle,_rgba(23,107,77,0.08)_0%,_rgba(248,250,247,0)_70%)] blur-3xl" />
      </div>

      {/* Floating Glass Navigation Bar */}
      <header className="sticky top-3 z-50 mx-auto -mb-14 max-w-6xl px-3 sm:top-4 sm:-mb-16 sm:px-6">
        <div className="flex items-center justify-between rounded-full border border-slate-200/80 bg-white/85 px-3.5 py-2 shadow-[0_12px_36px_-12px_rgba(15,23,42,0.12)] backdrop-blur-xl sm:px-6 sm:py-2.5">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="flex items-center gap-2.5 text-left focus:outline-none"
            aria-label="Sabihub Home"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#176B4D]/25 bg-[#176B4D]/10 text-[#176B4D]">
              <SabihubMark className="h-4 w-4" />
            </div>
            <span className="text-base font-extrabold tracking-tight text-[#0F172A]">Sabihub</span>
          </button>

          <nav className="hidden items-center gap-6 text-xs font-semibold text-slate-600 lg:flex" aria-label="Landing navigation">
            <div className="relative">
              <button
                type="button"
                onClick={() => setProductMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 transition-colors hover:text-[#176B4D]"
                aria-expanded={productMenuOpen}
              >
                <span>Product</span>
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${productMenuOpen ? 'rotate-180' : ''}`} />
              </button>
              {productMenuOpen && (
                <div className="absolute left-0 top-full mt-3 w-56 rounded-2xl border border-white/12 bg-[#07150E]/95 p-2 shadow-2xl backdrop-blur-xl">
                  {[
                    ['showcase', 'Academic Dashboard'],
                    ['ecosystem', 'CGPA Calculator'],
                    ['ecosystem', 'Study Plans & Practice'],
                    ['tutors', 'Tutor Marketplace']
                  ].map(([id, label]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => scrollToSection(id)}
                      className="block w-full rounded-xl px-3 py-2 text-left text-xs font-medium text-[#A6ADA7] transition hover:bg-white/8 hover:text-[#F8FAF7]"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button type="button" onClick={() => scrollToSection('ecosystem')} className="transition-colors hover:text-[#F8FAF7]">Features</button>
            <button type="button" onClick={() => scrollToSection('nexa')} className="transition-colors hover:text-[#F8FAF7]">NEXA</button>
            <button type="button" onClick={() => scrollToSection('pricing')} className="transition-colors hover:text-[#F8FAF7]">Pricing</button>
          </nav>

          <div className="hidden items-center gap-2.5 lg:flex">
            <button
              type="button"
              onClick={() => onNavigate('auth')}
              className="rounded-full px-3.5 py-1.5 text-xs font-semibold text-[#F8FAF7] transition hover:bg-white/10"
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => onNavigate('auth')}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#D7F58A] px-4 py-2 text-xs font-bold text-[#050806] transition hover:bg-[#c8eb73]"
            >
              <span>Get started</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/12 bg-white/5 text-[#F8FAF7] lg:hidden"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="mt-2 rounded-3xl border border-white/12 bg-[#07150E]/95 p-4 shadow-2xl backdrop-blur-xl lg:hidden">
            <div className="flex flex-col space-y-1">
              {[
                ['showcase', 'Product'],
                ['ecosystem', 'Features'],
                ['nexa', 'NEXA AI'],
                ['tutors', 'Tutors'],
                ['pricing', 'Pricing'],
                ['faq', 'FAQ']
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => scrollToSection(id)}
                  className="rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-[#F8FAF7] hover:bg-white/8"
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-white/10 pt-4">
              <button
                type="button"
                onClick={() => { setMobileMenuOpen(false); onNavigate('auth'); }}
                className="rounded-full border border-white/15 py-2.5 text-xs font-semibold text-[#F8FAF7]"
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => { setMobileMenuOpen(false); onNavigate('auth'); }}
                className="rounded-full bg-[#D7F58A] py-2.5 text-xs font-bold text-[#050806]"
              >
                Get started
              </button>
            </div>
          </div>
        )}
      </header>

      <main>
        {/* 1. CINEMATIC HERO SECTION */}
        <section className="relative overflow-hidden bg-[#050806] pt-8 pb-12 sm:pt-16 sm:pb-20">
          <img
            src={heroCampusImg}
            alt=""
            aria-hidden="true"
            fetchPriority="high"
            decoding="async"
            className="landing-hero-image pointer-events-none absolute inset-0 h-full w-full object-cover object-[center_30%] sm:object-[center_35%]"
          />
          <div className="pointer-events-none absolute inset-0 bg-[#050806]/65" aria-hidden="true" />
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#050806]/80 via-[#07150E]/55 to-[#050806]"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,_rgba(23,107,77,0.35)_0%,_transparent_70%)]"
            aria-hidden="true"
          />
          <div className="relative z-10 mx-auto max-w-6xl px-4 text-left sm:px-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#D7F58A]/25 bg-[#07150E]/85 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#D7F58A] backdrop-blur-md sm:px-3.5 sm:py-1.5 sm:text-[11px]">
              <Sparkles className="h-3.5 w-3.5" />
              <span>YOUR ACADEMIC ECOSYSTEM</span>
            </div>

            <h1 className="mt-5 max-w-4xl text-3xl font-extrabold tracking-tight text-[#F8FAF7] sm:text-5xl lg:text-[68px] lg:leading-[1.04]">
              Take control of your academic future.
            </h1>

            <p className="mt-2.5 font-serif text-xl italic text-[#B9D78A] sm:text-3xl">
              Learn smarter. Go further.
            </p>

            <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#A6ADA7] sm:mt-5 sm:text-base">
              Track your performance, plan your semester, learn difficult concepts, and prepare for exams — all in one place.
            </p>

            <div className="mt-7 flex flex-col items-stretch justify-start gap-3 sm:mt-8 sm:flex-row sm:items-center sm:gap-4">
              <button
                type="button"
                onClick={() => onNavigate('auth')}
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#D7F58A] px-7 py-3.5 text-sm font-bold text-[#050806] shadow-[0_0_32px_rgba(215,245,138,0.28)] transition hover:bg-[#c8eb73] sm:w-auto"
              >
                <span>Get Started</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('showcase')}
                className="inline-flex w-full items-center justify-center rounded-full border border-white/15 bg-white/5 px-7 py-3.5 text-sm font-semibold text-[#F8FAF7] backdrop-blur-md transition hover:bg-white/10 sm:w-auto"
              >
                Explore Features
              </button>
            </div>
          </div>

          {/* 2. FLOATING PRODUCT SHOWCASE (3 Glass Panels) */}
          <div id="showcase" className="mx-auto mt-10 max-w-7xl px-4 sm:mt-16 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              {/* Panel 1: Take control of your academics */}
              <div className="group rounded-[26px] border border-white/12 bg-[#07150E]/75 p-6 shadow-2xl backdrop-blur-xl transition hover:border-[#D7F58A]/35">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#B9D78A]">01 / Academics</span>
                  <BarChart3 className="h-4 w-4 text-[#D7F58A]" />
                </div>
                <h2 className="mt-3 text-lg font-bold text-[#F8FAF7]">Take control of your academics.</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#A6ADA7]">
                  Track courses, credit units, and CGPA across 4.0, 5.0, and 7.0 scales.
                </p>

                <div className="mt-5 rounded-2xl border border-white/10 bg-[#050806]/70 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#A6ADA7]">CGPA Calculator</span>
                    <span className="rounded-full bg-[#176B4D]/40 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#D7F58A]">
                      4.0 / 5.0 / 7.0
                    </span>
                  </div>
                  <div className="mt-3 space-y-2">
                    <div className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-xs">
                      <span className="text-[#F8FAF7]">Course &amp; Unit Logging</span>
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#D7F58A]" />
                    </div>
                    <div className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-xs">
                      <span className="text-[#F8FAF7]">Target GPA Modeling</span>
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#D7F58A]" />
                    </div>
                  </div>
                </div>
              </div>

              {/* Panel 2: Learn with intelligence */}
              <div className="group rounded-[26px] border border-[#D7F58A]/25 bg-[#07150E]/85 p-6 shadow-[0_0_50px_-15px_rgba(215,245,138,0.18)] backdrop-blur-xl transition hover:border-[#D7F58A]/50">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#D7F58A]">02 / NEXA AI</span>
                  <Sparkles className="h-4 w-4 text-[#D7F58A]" />
                </div>
                <h2 className="mt-3 text-lg font-bold text-[#F8FAF7]">Learn with intelligence.</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#A6ADA7]">
                  Ask questions and ground explanations in your own uploaded study notes.
                </p>

                <div className="mt-5 space-y-2.5 rounded-2xl border border-white/10 bg-[#050806]/70 p-4">
                  <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-[#176B4D] px-3 py-2 text-xs text-[#F8FAF7]">
                    Summarise the key theorem from my uploaded lecture notes.
                  </div>
                  <div className="max-w-[90%] rounded-2xl rounded-tl-sm border border-white/10 bg-white/8 px-3 py-2 text-xs leading-relaxed text-[#A6ADA7]">
                    Based on your document, the theorem links linear independence directly to matrix rank.
                  </div>
                  <div className="flex items-center gap-1.5 pt-1 text-[11px] text-[#B9D78A]">
                    <span className="inline-flex gap-1" aria-hidden="true">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#D7F58A] motion-safe:animate-pulse" />
                      <span className="h-1.5 w-1.5 rounded-full bg-[#D7F58A] motion-safe:animate-pulse [animation-delay:150ms]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-[#D7F58A] motion-safe:animate-pulse [animation-delay:300ms]" />
                    </span>
                    <span>NEXA by Sabihub</span>
                  </div>
                </div>
              </div>

              {/* Panel 3: Move forward with confidence */}
              <div className="group rounded-[26px] border border-white/12 bg-[#07150E]/75 p-6 shadow-2xl backdrop-blur-xl transition hover:border-[#D7F58A]/35">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#B9D78A]">03 / Guidance</span>
                  <GraduationCap className="h-4 w-4 text-[#D7F58A]" />
                </div>
                <h2 className="mt-3 text-lg font-bold text-[#F8FAF7]">Move forward with confidence.</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#A6ADA7]">
                  Organise study schedules, practise with drills, and book verified tutors.
                </p>

                <div className="mt-5 rounded-2xl border border-white/10 bg-[#050806]/70 p-4 space-y-2">
                  {[
                    { label: 'Study Plans & Timelines', tag: 'Organised' },
                    { label: 'Diagnostic Practice Tests', tag: 'Adaptive' },
                    { label: 'Verified Tutor Sessions', tag: '1-on-1' }
                  ].map((item) => (
                    <div key={item.label} className="flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-xs">
                      <span className="text-[#F8FAF7]">{item.label}</span>
                      <span className="rounded-full bg-[#176B4D]/40 px-2 py-0.5 text-[10px] font-semibold text-[#D7F58A]">
                        {item.tag}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. CINEMATIC NEXA SHOWCASE */}
        <section id="nexa" className="relative border-y border-white/10 bg-[#07150E]/60 py-16 sm:py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <div className="inline-flex items-center gap-2 rounded-full border border-[#D7F58A]/25 bg-[#176B4D]/30 px-3.5 py-1.5 text-xs font-bold text-[#D7F58A]">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>NEXA by Sabihub</span>
                </div>
                <h2 className="mt-5 text-3xl font-extrabold tracking-tight text-[#F8FAF7] sm:text-4xl">
                  Meet your new academic advantage.
                </h2>
                <p className="mt-2 font-serif text-xl italic text-[#B9D78A]">
                  Intelligent support, grounded in your coursework.
                </p>
                <p className="mt-4 text-sm leading-relaxed text-[#A6ADA7] sm:text-base">
                  Introducing NEXA, your intelligent academic companion, designed to support your learning journey. Ask complex questions, explore step-by-step derivations, and study directly from your uploaded documents.
                </p>
                <div className="mt-6 space-y-2.5 text-sm text-[#F8FAF7]">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-[#D7F58A]" />
                    <span>Conversational academic assistance</span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <FileText className="h-4 w-4 text-[#D7F58A]" />
                    <span>Document-grounded learning from your notes</span>
                  </div>
                </div>
                <div className="mt-8">
                  <button
                    type="button"
                    onClick={() => onNavigate('auth')}
                    className="inline-flex items-center gap-2 rounded-full bg-[#D7F58A] px-6 py-3 text-sm font-bold text-[#050806] transition hover:bg-[#c8eb73]"
                  >
                    <span>Explore NEXA</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="lg:col-span-7">
                <div className="rounded-[28px] border border-white/12 bg-[#050806]/85 p-5 shadow-[0_24px_80px_-20px_rgba(23,107,77,0.45)] backdrop-blur-xl sm:p-7">
                  <div className="flex items-center justify-between border-b border-white/10 pb-4">
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#176B4D] text-[#D7F58A]">
                        <Sparkles className="h-4 w-4" />
                      </div>
                      <div>
                        <p className="text-sm font-bold text-[#F8FAF7]">NEXA by Sabihub</p>
                        <p className="text-xs text-[#A6ADA7]">Academic Intelligence Workspace</p>
                      </div>
                    </div>
                    <span className="rounded-full border border-[#D7F58A]/30 bg-[#176B4D]/30 px-3 py-1 text-[11px] font-semibold text-[#D7F58A]">
                      Document Mode
                    </span>
                  </div>

                  <div className="mt-5 space-y-4">
                    <div className="ml-auto max-w-md rounded-2xl rounded-tr-sm bg-[#176B4D] px-4 py-3 text-sm text-[#F8FAF7]">
                      Walk me through the difference between eigenvalues and eigenvectors using my Linear Algebra notes.
                    </div>
                    <div className="max-w-lg rounded-2xl rounded-tl-sm border border-white/10 bg-white/6 px-4 py-3.5 text-sm leading-relaxed text-[#A6ADA7]">
                      <p className="text-[#F8FAF7]">
                        From your uploaded <span className="font-mono text-xs text-[#D7F58A]">Linear_Algebra_Week4.pdf</span>:
                      </p>
                      <p className="mt-2">
                        An <strong className="text-[#F8FAF7]">eigenvector</strong> is a non-zero vector whose direction stays unchanged under a linear transformation—it is only scaled by its corresponding <strong className="text-[#F8FAF7]">eigenvalue</strong>.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 4. ACADEMIC ECOSYSTEM (Varied Layouts) */}
        <section id="ecosystem" className="py-16 sm:py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <span className="text-xs font-bold uppercase tracking-[0.18em] text-[#D7F58A]">ACADEMIC ECOSYSTEM</span>
              <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#F8FAF7] sm:text-4xl">
                Built for every part of your <span className="font-serif italic font-normal text-[#B9D78A]">academic life.</span>
              </h2>
            </div>

            {/* Asymmetric Grid */}
            <div className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-12">
              <div className="rounded-[26px] border border-white/10 bg-[#07150E]/70 p-7 backdrop-blur-xl lg:col-span-7">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#176B4D]/40 text-[#D7F58A]">
                  <BarChart3 className="h-5 w-5" />
                </div>
                <h3 className="mt-5 text-xl font-bold text-[#F8FAF7]">CGPA Calculator &amp; Study Plans</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#A6ADA7]">
                  Calculate your cumulative GPA across 4.0, 5.0, and 7.0 scales, model target grades, and structure your semester with daily study plans.
                </p>
              </div>

              <div className="rounded-[26px] border border-white/10 bg-[#07150E]/70 p-7 backdrop-blur-xl lg:col-span-5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#176B4D]/40 text-[#D7F58A]">
                  <TrendingUp className="h-5 w-5" />
                </div>
                <h3 className="mt-5 text-xl font-bold text-[#F8FAF7]">Assessments &amp; Practice</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#A6ADA7]">
                  Test your knowledge with targeted practice drills and spot weak topics before exam day.
                </p>
              </div>

              <div className="rounded-[26px] border border-white/10 bg-[#07150E]/70 p-7 backdrop-blur-xl lg:col-span-5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#176B4D]/40 text-[#D7F58A]">
                  <Video className="h-5 w-5" />
                </div>
                <h3 className="mt-5 text-xl font-bold text-[#F8FAF7]">Chat &amp; Video Learning</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#A6ADA7]">
                  Message tutors directly, join HD video sessions, and collaborate on an interactive classroom whiteboard.
                </p>
              </div>

              <div id="tutors" className="rounded-[26px] border border-white/10 bg-[#07150E]/70 p-7 backdrop-blur-xl lg:col-span-7">
                <div className="flex items-center justify-between">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#176B4D]/40 text-[#D7F58A]">
                    <Users className="h-5 w-5" />
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('auth')}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#D7F58A] hover:underline"
                  >
                    <span>Browse Tutors</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
                <h3 className="mt-5 text-xl font-bold text-[#F8FAF7]">Find a Tutor &amp; Book Sessions</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#A6ADA7]">
                  Discover accredited tutors by subject, review their profiles, and book online or in-person sessions directly in Sabihub.
                </p>
                {tutors && tutors.length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {tutors.slice(0, 3).map((t) => (
                      <span key={t.id} className="rounded-full border border-white/12 bg-white/5 px-3 py-1 text-xs text-[#F8FAF7]">
                        {t.fullName}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* 5. PRICING */}
        <section id="pricing" className="border-y border-white/10 bg-[#07150E]/50 py-16 sm:py-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <span className="text-xs font-bold uppercase tracking-[0.18em] text-[#D7F58A]">PRICING</span>
              <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#F8FAF7] sm:text-4xl">
                Flexible plans for every student.
              </h2>
              <p className="mt-3 text-sm text-[#A6ADA7] sm:text-base">
                Start free with Basic, or upgrade for higher NEXA AI, test prep, and tutoring quotas.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
              {displayPlans.map((plan) => {
                const isPopular = Boolean(plan.isPopular || plan.code === 'student');
                return (
                  <div
                    key={plan.code}
                    className={`flex flex-col justify-between rounded-[26px] border p-6 backdrop-blur-xl ${
                      isPopular
                        ? 'border-[#D7F58A]/50 bg-[#07150E]/95 shadow-[0_0_40px_-15px_rgba(215,245,138,0.22)]'
                        : 'border-white/10 bg-[#050806]/80'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <h3 className="text-lg font-bold text-[#F8FAF7]">{plan.name}</h3>
                        {isPopular && (
                          <span className="rounded-full bg-[#D7F58A] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#050806]">
                            Popular
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 text-xs text-[#A6ADA7]">{plan.description}</p>
                      <div className="mt-5 flex items-baseline gap-1">
                        <span className="font-mono text-3xl font-bold text-[#F8FAF7]">{formatNaira(plan.amount)}</span>
                        {plan.amount > 0 && <span className="text-xs text-[#A6ADA7]">/month</span>}
                      </div>

                      <ul className="mt-6 space-y-2.5 text-xs text-[#A6ADA7]">
                        {plan.features.map((feat) => (
                          <li key={feat} className="flex items-start gap-2">
                            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D7F58A]" />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      onClick={() => (onSelectPlan ? onSelectPlan(plan.code) : onNavigate('auth'))}
                      className={`mt-7 w-full rounded-full py-2.5 text-xs font-bold transition ${
                        isPopular
                          ? 'bg-[#D7F58A] text-[#050806] hover:bg-[#c8eb73]'
                          : 'border border-white/15 bg-white/5 text-[#F8FAF7] hover:bg-white/10'
                      }`}
                    >
                      {plan.amount === 0 ? 'Start Free' : `Choose ${plan.name}`}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 6. FAQ */}
        <section id="faq" className="py-16 sm:py-24">
          <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
            <div className="text-center">
              <span className="text-xs font-bold uppercase tracking-[0.18em] text-[#D7F58A]">FAQ</span>
              <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-[#F8FAF7] sm:text-4xl">
                Questions, answered.
              </h2>
            </div>

            <div className="mt-10 space-y-3">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaqIndex === idx;
                return (
                  <div key={item.q} className="rounded-2xl border border-white/10 bg-[#07150E]/70 backdrop-blur-md">
                    <button
                      type="button"
                      onClick={() => setOpenFaqIndex(isOpen ? -1 : idx)}
                      className="flex w-full items-center justify-between px-5 py-4 text-left text-sm font-bold text-[#F8FAF7] sm:text-base"
                      aria-expanded={isOpen}
                    >
                      <span>{item.q}</span>
                      <ChevronDown className={`h-4 w-4 shrink-0 text-[#A6ADA7] transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {isOpen && (
                      <div className="border-t border-white/8 px-5 py-4 text-sm leading-relaxed text-[#A6ADA7]">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 7. FINAL CTA */}
        <section className="px-4 pb-16 sm:px-6 sm:pb-24 lg:px-8">
          <div className="relative mx-auto max-w-5xl overflow-hidden rounded-[32px] border border-[#D7F58A]/25 bg-[#07150E] px-6 py-16 text-center shadow-2xl sm:px-12 sm:py-20">
            <img
              src={nextChapterCampusImg}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              className="landing-cta-image pointer-events-none absolute inset-0 h-full w-full object-cover object-[center_35%] sm:object-[center_40%]"
            />
            <div className="pointer-events-none absolute inset-0 bg-[#07150E]/70" aria-hidden="true" />
            <div
              className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#050806]/85 via-[#07150E]/50 to-[#176B4D]/40"
              aria-hidden="true"
            />
            <div className="relative z-10">
              <h2 className="text-3xl font-extrabold tracking-tight text-[#F8FAF7] sm:text-5xl">
                Your next chapter starts here.
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-sm text-[#A6ADA7] sm:text-base">
                Bring your academic world together with Sabihub.
              </p>
              <div className="mt-8">
                <button
                  type="button"
                  onClick={() => onNavigate('auth')}
                  className="inline-flex items-center gap-2 rounded-full bg-[#D7F58A] px-8 py-3.5 text-sm font-bold text-[#050806] shadow-[0_0_32px_rgba(215,245,138,0.28)] transition hover:bg-[#c8eb73]"
                >
                  <span>Start your journey</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* FOOTER */}
      <footer className="border-t border-white/10 bg-[#050806] py-12">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-4">
            <div className="md:col-span-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#D7F58A]/30 bg-[#176B4D]/40 text-[#D7F58A]">
                  <SabihubMark className="h-4 w-4" />
                </div>
                <span className="text-base font-extrabold tracking-tight text-[#F8FAF7]">Sabihub</span>
              </div>
              <p className="mt-3 max-w-sm text-sm leading-relaxed text-[#A6ADA7]">
                Sabihub is an all-in-one academic platform for CGPA tracking, study planning, test preparation, NEXA AI assistance, and verified tutoring.
              </p>
            </div>

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#F8FAF7]">Product</h3>
              <ul className="mt-3 space-y-2 text-sm text-[#A6ADA7]">
                <li><button type="button" onClick={() => scrollToSection('ecosystem')} className="hover:text-[#F8FAF7]">Features</button></li>
                <li><button type="button" onClick={() => scrollToSection('nexa')} className="hover:text-[#F8FAF7]">NEXA AI</button></li>
                <li><button type="button" onClick={() => scrollToSection('tutors')} className="hover:text-[#F8FAF7]">Tutors</button></li>
                <li><button type="button" onClick={() => scrollToSection('pricing')} className="hover:text-[#F8FAF7]">Pricing</button></li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#F8FAF7]">Legal &amp; Support</h3>
              <ul className="mt-3 space-y-2 text-sm text-[#A6ADA7]">
                <li><button type="button" onClick={() => onNavigate('privacy')} className="hover:text-[#F8FAF7]">Privacy Policy</button></li>
                <li><button type="button" onClick={() => onNavigate('terms')} className="hover:text-[#F8FAF7]">Terms &amp; Conditions</button></li>
                {onOpenCookieSettings && (
                  <li><button type="button" onClick={onOpenCookieSettings} className="hover:text-[#F8FAF7]">Cookie Settings</button></li>
                )}
                <li><a href="mailto:support@sabihub.app" className="hover:text-[#F8FAF7]">Contact</a></li>
              </ul>
            </div>
          </div>

          <div className="mt-10 flex flex-col items-center justify-between gap-3 border-t border-white/10 pt-6 text-xs text-[#A6ADA7] sm:flex-row">
            <p>© {new Date().getFullYear()} Sabihub. All rights reserved.</p>
            <p>Learn smarter. Go further.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default LandingPage;
