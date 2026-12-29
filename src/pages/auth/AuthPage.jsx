import React, { useState, useEffect } from 'react';
import authCampusImg from '../../images/Screenshot From 2026-12-22 06-28-18.png';
import { 
  GraduationCap, 
  ArrowRight, 
  ShieldCheck, 
  Mail, 
  Lock, 
  User, 
  School, 
  Check, 
  Sparkles, 
  ArrowLeft,
  Loader2,
  BookOpen,
  Award,
  Shield
} from 'lucide-react';
import { Footer } from '../../components/common/Footer';
import { api } from '../../services/api/client';
import { supabase } from '../../lib/supabase/client';
import { StudoraMark } from '../../components/ui';

/**
 * Dedicated Neumorphic Input Component
 * Sunken debossed well with soft dual shadow and focus indicator
 */
function NeuInput({ 
  label, 
  id, 
  icon: Icon, 
  type = 'text', 
  value, 
  onChange, 
  placeholder, 
  required = false 
}) {
  const inputId = id || (label ? label.toLowerCase().replace(/[^a-z0-9]/g, '-') : undefined);

  return (
    <div className="w-full space-y-1.5">
      {label && (
        <label 
          htmlFor={inputId} 
          className="block text-xs font-semibold text-slate-700 dark:text-slate-300 tracking-tight"
        >
          {label} {required && <span className="text-[#176B4D] dark:text-emerald-400">*</span>}
        </label>
      )}
      <div className="relative flex items-center rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-white/90 dark:bg-slate-800/80 px-3.5 py-0.5 shadow-sm transition-all focus-within:border-[#176B4D] dark:focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-[#176B4D]/15 dark:focus-within:ring-emerald-500/20">
        {Icon && (
          <div className="text-slate-400 dark:text-slate-500 shrink-0 pointer-events-none mr-2.5">
            <Icon className="w-4 h-4" />
          </div>
        )}
        <input
          id={inputId}
          type={type}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          required={required}
          className="w-full min-h-11 bg-transparent text-slate-900 dark:text-slate-100 text-sm placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
        />
      </div>
    </div>
  );
}

/**
 * Dedicated Neumorphic Checkbox Component
 * Physical tactile click with debossed/extruded state transitions
 */
function NeuCheckbox({ 
  checked = false, 
  onChange, 
  ariaLabel 
}) {
  const [animating, setAnimating] = useState(false);

  const handleClick = (e) => {
    e.stopPropagation();
    if (animating) return;

    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      onChange && onChange(!checked);
      return;
    }

    setAnimating(true);
    setTimeout(() => {
      onChange && onChange(!checked);
      setAnimating(false);
    }, 120);
  };

  return (
    <span className="w-11 h-11 -ml-3 -my-3 flex items-center justify-center shrink-0">
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={ariaLabel}
        onClick={handleClick}
        className={`relative w-5 h-5 shrink-0 transition-transform duration-100 ease-out select-none flex items-center justify-center cursor-pointer focus:outline-none ${
          animating ? 'scale-90' : 'scale-100'
        } ${checked ? 'neu-checkbox-checked' : 'neu-checkbox-unchecked'}`}
      >
        <Check
          className={`w-3.5 h-3.5 stroke-[2.8] transition-opacity duration-150 ${
            checked ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </button>
    </span>
  );
}

/**
 * Map Supabase and network errors to clean, friendly user-facing messages
 */
export function mapAuthError(err) {
  if (!err) return 'An error occurred during authentication.';
  const msg = (err.message || err.toString() || '').toLowerCase();

  if (
    msg.includes('invalid login credentials') || 
    msg.includes('invalid credentials') || 
    msg.includes('email not confirmed') ||
    msg.includes('invalid email or password')
  ) {
    return 'Email or password is incorrect.';
  }
  if (
    msg.includes('user already registered') || 
    msg.includes('already exists') || 
    msg.includes('duplicate')
  ) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (
    msg.includes('fetch') || 
    msg.includes('network') || 
    msg.includes('failed to fetch') || 
    msg.includes('connection')
  ) {
    return "We couldn't connect to Sabihub. Please check your internet connection and try again.";
  }
  if (msg.includes('password should be at least')) {
    return 'Password must be at least 6 characters.';
  }
  if (msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'Too many attempts. Please wait a moment and try again.';
  }

  return err.message || 'An error occurred. Please try again.';
}

export function AuthPage({ 
  onLoginSuccess, 
  onNavigateLegal, 
  onOpenCookieSettings, 
  initialMode = 'login',
  onBackToLanding,
  selectedPlanCode 
}) {
  const [isRegistering, setIsRegistering] = useState(initialMode === 'register');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');

  // Password Reset States
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetSuccess, setResetSuccess] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState('');

  // Form states
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [institution, setInstitution] = useState('');
  const [department, setDepartment] = useState('');
  const [academicLevel, setAcademicLevel] = useState('Year 1');

  // Consent states
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [analyticsConsent, setAnalyticsConsent] = useState(false);

  // Handle Supabase Password Reset
  const handlePasswordReset = async (e) => {
    e.preventDefault();
    setResetError('');
    setResetSuccess(false);

    const trimmed = resetEmail.toLowerCase().trim();
    if (!trimmed) {
      setResetError('Please enter your email address.');
      return;
    }

    setResetLoading(true);
    try {
      const redirectUrl = typeof window !== 'undefined' ? `${window.location.origin}/auth?reset=true` : undefined;
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(trimmed, {
        redirectTo: redirectUrl
      });
      if (resetErr) {
        throw resetErr;
      }
      setResetSuccess(true);
    } catch (err) {
      setResetError(mapAuthError(err));
    } finally {
      setResetLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    const trimmedEmail = email.toLowerCase().trim();

    if (isRegistering) {
      if (!termsAccepted) {
        setError('You must agree to the Terms & Conditions and acknowledge the Privacy Policy to create an account.');
        return;
      }
      if (!fullName.trim()) {
        setError('Please enter your full name.');
        return;
      }
      if (!password || password.length < 6) {
        setError('Password must be at least 6 characters.');
        return;
      }

      setLoading(true);

      try {
        // Supabase Auth signUp
        const { data: authData, error: signUpError } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            data: {
              fullName: fullName.trim(),
              full_name: fullName.trim(),
              institution: institution.trim() || 'General Academy',
              department: department.trim() || 'General Studies',
              academicLevel: academicLevel || 'Year 1',
              academic_level: academicLevel || 'Year 1'
            }
          }
        });

        if (signUpError) {
          throw new Error(mapAuthError(signUpError));
        }

        const user = authData.user;
        const session = authData.session;
        if (!user) {
          throw new Error('Registration failed. Please try again.');
        }

        // Section 19: Check if email verification is required
        if (user && !session) {
          setInfoMessage("Account created successfully! We've sent a verification link to your email. Please check your inbox and verify your email to log in.");
          setIsRegistering(false);
          return;
        }

        // STEP 10: Legal Consent Records (associated with authenticated Supabase user)
        try {
          const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : 'browser';
          const consentPayload = [
            {
              id: `c_${Date.now()}_terms`,
              user_id: user.id,
              consent_type: 'terms_and_conditions',
              consent_status: 'granted',
              policy_version: '1.0',
              context: 'registration',
              user_agent: userAgent
            },
            {
              id: `c_${Date.now()}_privacy`,
              user_id: user.id,
              consent_type: 'privacy_policy',
              consent_status: 'granted',
              policy_version: '1.0',
              context: 'registration',
              user_agent: userAgent
            }
          ];

          // Auto-persist consent to localStorage so new users don't see consent banner immediately
          try {
            const consentPrefs = {
              necessary: true,
              analytics: Boolean(analyticsConsent),
              functional: true,
              updatedAt: new Date().toISOString(),
              policyVersion: '1.0'
            };
            localStorage.setItem('academic_consent_preferences', JSON.stringify(consentPrefs));
            localStorage.setItem('academic_consent_timestamp', new Date().toISOString());
          } catch (storageErr) {
            console.warn('Could not persist consent to localStorage:', storageErr);
          }

          // Record optional analytics consent only if explicitly opted in
          if (analyticsConsent) {
            consentPayload.push({
              id: `c_${Date.now()}_analytics`,
              user_id: user.id,
              consent_type: 'analytics_cookies',
              consent_status: 'granted',
              policy_version: '1.0',
              context: 'registration',
              user_agent: userAgent
            });
          }

          await supabase.from('consent_records').insert(consentPayload);
        } catch (consentErr) {
          console.warn('Consent recording notice:', consentErr.message);
        }

        // Fetch user profile provisioned by database trigger
        let profile = null;
        let selectedScale = '5.0';
        try {
          const { data: prof } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', user.id)
            .maybeSingle();
          profile = prof;

          const { data: settings } = await supabase
            .from('user_settings')
            .select('selected_scale')
            .eq('user_id', user.id)
            .maybeSingle();
          if (settings?.selected_scale) {
            selectedScale = settings.selected_scale;
          }
        } catch (fetchErr) {
          console.warn('Profile fetch notice:', fetchErr.message);
        }

        if (!profile) {
          profile = {
            id: user.id,
            full_name: fullName.trim(),
            role: 'student',
            institution: institution.trim() || 'General Academy',
            department: department.trim() || 'General Studies',
            academic_level: academicLevel || 'Year 1'
          };
        }

        if (session?.access_token) {
          api.setToken(session.access_token);
        }

        onLoginSuccess({
          token: session?.access_token,
          user: {
            id: user.id,
            email: user.email,
            role: profile.role || 'student'
          },
          profile,
          selectedScale
        });
      } catch (err) {
        setError(mapAuthError(err));
      } finally {
        setLoading(false);
      }
    } else {
      // Login Mode
      setLoading(true);

      try {
        // Authoritative: Authenticate against Supabase Auth
        const { data: authData, error: signInError } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password
        });

        if (signInError) {
          // If this is the development demo account, allow fallback to local API sandbox
          if (trimmedEmail === 'alexander.vance@tech-academy.edu') {
            const response = await fetch('/api/auth/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: trimmedEmail, password })
            });
            const data = await response.json();
            if (!response.ok) {
              throw new Error(data.error || 'Authentication failed');
            }
            if (data.token) {
              api.setToken(data.token);
            }
            onLoginSuccess(data);
            return;
          }

          throw new Error(mapAuthError(signInError));
        }

        const user = authData.user;
        const session = authData.session;

        if (session?.access_token) {
          api.setToken(session.access_token);
        }

        // Fetch user profile and settings from authoritative Supabase database
        const { data: profile } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', user.id)
          .maybeSingle();

        const { data: settings } = await supabase
          .from('user_settings')
          .select('selected_scale')
          .eq('user_id', user.id)
          .maybeSingle();

        const userRole = profile?.role || 'student';

        onLoginSuccess({
          token: session?.access_token,
          user: {
            id: user.id,
            email: user.email,
            role: userRole
          },
          profile: profile || {
            id: user.id,
            full_name: user.user_metadata?.full_name || user.email.split('@')[0],
            role: 'student',
            institution: 'General Academy',
            department: 'General Studies',
            academic_level: 'Year 1'
          },
          selectedScale: settings?.selected_scale || '5.0'
        });
      } catch (err) {
        setError(mapAuthError(err));
      } finally {
        setLoading(false);
      }
    }
  };

  return (
    <div className="box-border min-h-[100dvh] w-full min-w-0 bg-[#F7F6F2] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col justify-between relative overflow-x-hidden selection:bg-[#176B4D]/20 selection:text-[#176B4D] font-sans pb-[env(safe-area-inset-bottom)]">
      {/* Main Split-Screen Container */}
      <div className="flex-1 flex flex-col lg:flex-row w-full min-w-0">
        {/* LEFT SIDE — BRAND EXPERIENCE (Full-height on desktop, compact atmospheric header on mobile) */}
        <div className="relative w-full lg:w-[50%] xl:w-[52%] shrink-0 overflow-hidden bg-[#0E392B]">
          {/* Campus Photographic Background */}
          <img
            src={authCampusImg}
            alt=""
            aria-hidden="true"
            fetchPriority="high"
            decoding="async"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center brightness-[0.82] contrast-[1.06] scale-[1.01]"
          />
          {/* Deep Forest-Green Gradient Overlays */}
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#0B2E21]/88 via-[#0E392B]/72 to-[#13583F]/58 dark:from-[#071F17]/92 dark:via-[#0B2E21]/80 dark:to-[#0E392B]/68"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#071F17]/85 via-transparent to-[#071F17]/40"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(51,143,106,0.22),transparent_60%)]"
            aria-hidden="true"
          />

          {/* Mobile Compact Brand Header */}
          <div className="relative z-10 lg:hidden px-5 pt-[max(1.5rem,env(safe-area-inset-top))] pb-7 flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/12 backdrop-blur-md border border-white/15 flex items-center justify-center text-white shrink-0">
                <StudoraMark className="w-5 h-5 text-white" strokeWidth={2.4} />
              </div>
              <span className="font-bold text-xl tracking-tight text-white">
                Sabihub
              </span>
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight leading-snug">
                Your academic life, organized.
              </h1>
              <p className="text-xs sm:text-sm text-emerald-50/85 mt-1 leading-relaxed max-w-md">
                Bring your academics, learning, tutoring and AI assistance together in one place.
              </p>
            </div>
          </div>

          {/* Desktop Brand Experience */}
          <div className="relative z-10 hidden lg:flex flex-col justify-between h-full min-h-[640px] p-10 xl:p-14 max-w-2xl mx-auto">
            {/* Top Brand Lockup */}
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-2xl bg-white/12 backdrop-blur-md border border-white/15 flex items-center justify-center text-white shadow-sm">
                <StudoraMark className="w-6 h-6 text-white" strokeWidth={2.4} />
              </div>
              <div>
                <span className="font-bold text-2xl tracking-tight text-white">
                  Sabihub
                </span>
                <p className="text-xs font-medium text-emerald-100/75">
                  Academic Operating System
                </p>
              </div>
            </div>

            {/* Center Editorial Narrative & 3 Compact Glass Panels */}
            <div className="space-y-6 my-auto py-8">
              <div className="space-y-3">
                <h1 className="text-3xl xl:text-4xl font-bold text-white leading-[1.18] tracking-tight">
                  Your academic life, organized.
                </h1>
                <p className="text-sm xl:text-base text-emerald-50/85 leading-relaxed max-w-md">
                  Bring your academics, learning, tutoring and AI assistance together in one place.
                </p>
              </div>

              {/* Three Compact Glass Information Panels */}
              <div className="space-y-3 pt-2 max-w-md">
                <div className="bg-white/[0.08] backdrop-blur-md border border-white/[0.12] rounded-2xl px-4 py-3.5 flex items-center gap-3.5">
                  <div className="w-8 h-8 rounded-xl bg-white/12 flex items-center justify-center text-emerald-200 shrink-0">
                    <Award className="w-4 h-4 stroke-[2.2]" />
                  </div>
                  <span className="text-sm font-medium text-white tracking-tight">
                    Precision Grade Accounting
                  </span>
                </div>

                <div className="bg-white/[0.08] backdrop-blur-md border border-white/[0.12] rounded-2xl px-4 py-3.5 flex items-center gap-3.5">
                  <div className="w-8 h-8 rounded-xl bg-white/12 flex items-center justify-center text-emerald-200 shrink-0">
                    <BookOpen className="w-4 h-4 stroke-[2.2]" />
                  </div>
                  <span className="text-sm font-medium text-white tracking-tight">
                    Structured Study Habits
                  </span>
                </div>

                <div className="bg-white/[0.08] backdrop-blur-md border border-white/[0.12] rounded-2xl px-4 py-3.5 flex items-center gap-3.5">
                  <div className="w-8 h-8 rounded-xl bg-white/12 flex items-center justify-center text-emerald-200 shrink-0">
                    <Shield className="w-4 h-4 stroke-[2.2]" />
                  </div>
                  <span className="text-sm font-medium text-white tracking-tight">
                    Data Privacy and Sovereignty
                  </span>
                </div>
              </div>
            </div>

            {/* Subtle Bottom Spacer */}
            <div className="text-xs text-emerald-100/60 font-medium">
              Sabihub Academic Platform
            </div>
          </div>
        </div>

        {/* RIGHT SIDE — AUTHENTICATION CARD */}
        <div className="box-border w-full min-w-0 lg:w-[50%] xl:w-[48%] flex flex-col justify-center items-center px-4 py-6 sm:px-8 sm:py-10 lg:p-12 bg-[#F7F6F2] dark:bg-slate-950">
          <div className="box-border w-full min-w-0 max-w-[440px] rounded-3xl bg-[#FCFBF8]/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/75 dark:border-slate-800/80 shadow-[0_12px_40px_-12px_rgba(14,57,43,0.12)] dark:shadow-[0_12px_40px_-12px_rgba(0,0,0,0.45)] p-6 sm:p-8 space-y-5">
            {/* Top Navigation Row: Back Button */}
            {onBackToLanding && (
              <button
                type="button"
                onClick={onBackToLanding}
                className="inline-flex min-h-10 items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Sabihub</span>
              </button>
            )}

            {/* Selected Plan Banner */}
            {selectedPlanCode && selectedPlanCode !== 'basic' && (
              <div className="p-3.5 rounded-2xl bg-[#176B4D]/8 dark:bg-emerald-500/10 border border-[#176B4D]/15 text-xs flex items-center justify-between gap-3 text-slate-700 dark:text-slate-200">
                <span className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[#176B4D] animate-pulse" />
                  <span>Selected Plan: <strong className="capitalize text-[#176B4D] dark:text-emerald-400 font-bold">{selectedPlanCode}</strong></span>
                </span>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 text-[#176B4D] dark:text-emerald-400 font-semibold border border-slate-200/60 dark:border-slate-700">
                  Paystack Checkout Next
                </span>
              </div>
            )}

            {/* Segmented Tab Switcher */}
            <div className="bg-slate-100/90 dark:bg-slate-800/80 p-1 rounded-xl grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => {
                  setIsRegistering(false);
                  setError('');
                }}
                className={`min-h-10 py-2 px-3 rounded-lg text-xs font-semibold transition-all duration-200 cursor-pointer ${
                  !isRegistering
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsRegistering(true);
                  setError('');
                }}
                className={`min-h-10 py-2 px-3 rounded-lg text-xs font-semibold transition-all duration-200 cursor-pointer ${
                  isRegistering
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Create Account
              </button>
            </div>

            {/* Form Header */}
            <div>
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                {isRegistering ? 'Create Account' : 'Sign In'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                {isRegistering 
                  ? 'Begin with the free plan. Plan your semester and track your CGPA.'
                  : 'Welcome back. Enter your credentials to continue.'}
              </p>
            </div>

            {/* Info Message Box (e.g. Email verification notice) */}
            {infoMessage && (
              <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 text-xs font-semibold text-[#176B4D] dark:text-emerald-300 flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 shrink-0 text-[#176B4D] dark:text-emerald-400 mt-0.5" />
                <span className="leading-snug">{infoMessage}</span>
              </div>
            )}

            {/* Error Message Box */}
            {error && (
              <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-xs font-semibold text-red-700 dark:text-red-300 flex items-start gap-2.5">
                <span className="text-sm shrink-0">⚠️</span>
                <span className="leading-snug">{error}</span>
              </div>
            )}

            {showForgotPassword ? (
              /* Dedicated Supabase Password Reset View */
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 text-xs space-y-1.5 text-slate-700 dark:text-slate-300">
                  <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-[#176B4D] dark:text-emerald-400" />
                    Reset Your Password
                  </p>
                  <p className="text-slate-500 dark:text-slate-400 text-[11px] leading-relaxed">
                    Enter your registered email address and we'll send you a secure link to reset your account password.
                  </p>
                </div>

                {resetSuccess ? (
                  <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 text-xs text-[#176B4D] dark:text-emerald-300 space-y-2">
                    <p className="font-bold flex items-center gap-1.5">
                      <Check className="w-4 h-4 text-[#176B4D] dark:text-emerald-400" />
                      Check your email!
                    </p>
                    <p className="text-[11px] leading-relaxed">
                      We've dispatched a secure password reset link to <strong className="font-mono">{resetEmail}</strong>. Follow the instructions in the email to choose a new password.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setShowForgotPassword(false);
                        setResetSuccess(false);
                        setResetEmail('');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-[#176B4D] dark:text-emerald-400 font-bold mt-2 cursor-pointer"
                    >
                      Return to Sign In
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handlePasswordReset} className="space-y-4">
                    {resetError && (
                      <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-xs font-medium text-red-700 dark:text-red-300">
                        {resetError}
                      </div>
                    )}

                    <NeuInput
                      label="Your Email"
                      id="reset-email"
                      type="email"
                      placeholder="student@university.edu"
                      icon={Mail}
                      required
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                    />

                    <div className="flex items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setShowForgotPassword(false);
                          setResetError('');
                        }}
                        className="py-3 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={resetLoading}
                        className="flex-1 py-3 px-4 rounded-xl bg-[#176B4D] hover:bg-[#13583F] text-white flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer disabled:opacity-60 transition-colors"
                      >
                        {resetLoading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <span>Send Reset Link</span>
                        )}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ) : (
              /* Standard Auth Form */
              <form onSubmit={handleSubmit} className="space-y-4">
                {isRegistering && (
                  <>
                    <NeuInput
                      label="Full Name"
                      id="fullName"
                      placeholder="e.g. Maya Lin"
                      icon={User}
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <NeuInput
                        label="Institution / University"
                        id="institution"
                        placeholder="e.g. Apex Tech"
                        icon={School}
                        value={institution}
                        onChange={(e) => setInstitution(e.target.value)}
                      />
                      <NeuInput
                        label="Department / Major"
                        id="department"
                        placeholder="e.g. Computer Science"
                        icon={GraduationCap}
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                      />
                    </div>
                  </>
                )}

                <NeuInput
                  label="Academic Email"
                  id="email"
                  type="email"
                  placeholder="student@university.edu"
                  icon={Mail}
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />

                <div className="space-y-1">
                  <NeuInput
                    label="Password"
                    id="password"
                    type="password"
                    placeholder="••••••••••••"
                    icon={Lock}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  {!isRegistering && (
                    <div className="flex justify-end pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setShowForgotPassword(true);
                          setResetEmail(email);
                          setResetError('');
                          setResetSuccess(false);
                        }}
                        className="inline-flex min-h-9 items-center px-1 text-xs text-slate-500 dark:text-slate-400 hover:text-[#176B4D] dark:hover:text-emerald-400 transition-colors font-medium cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    </div>
                  )}
                </div>

                {/* Registration Consent & Disclosures */}
                {isRegistering && (
                  <div className="space-y-3 pt-1 text-xs text-slate-600 dark:text-slate-400">
                    <div className="flex items-start gap-3 select-none">
                      <NeuCheckbox
                        checked={termsAccepted}
                        onChange={setTermsAccepted}
                        ariaLabel="Agree to Terms and Privacy Policy"
                      />
                      <span className="leading-snug text-slate-700 dark:text-slate-300 text-xs">
                        I agree to the{' '}
                        <button
                          type="button"
                          onClick={() => onNavigateLegal?.('terms')}
                          className="inline-flex min-h-9 items-center px-0.5 align-middle text-[#176B4D] dark:text-emerald-400 hover:underline font-semibold"
                        >
                          Terms of Service
                        </button>{' '}
                        and acknowledge the{' '}
                        <button
                          type="button"
                          onClick={() => onNavigateLegal?.('privacy')}
                          className="inline-flex min-h-9 items-center px-0.5 align-middle text-[#176B4D] dark:text-emerald-400 hover:underline font-semibold"
                        >
                          Privacy Policy
                        </button>
                        .
                      </span>
                    </div>

                    <div className="flex items-start gap-3 select-none">
                      <NeuCheckbox
                        checked={analyticsConsent}
                        onChange={setAnalyticsConsent}
                        ariaLabel="Allow anonymous diagnostic telemetry"
                      />
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        Allow anonymous diagnostic telemetry to help improve platform reliability (Optional).
                      </span>
                    </div>
                  </div>
                )}

                {/* Academic-Green Primary Submit Action */}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3.5 px-5 rounded-xl bg-[#176B4D] hover:bg-[#13583F] active:bg-[#104633] text-white flex items-center justify-center gap-2 text-sm font-semibold shadow-sm cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed transition-all mt-2"
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin text-white" />
                  ) : (
                    <>
                      <span>{isRegistering ? 'Create Account' : 'Sign In'}</span>
                      <ArrowRight className="w-4 h-4 stroke-[2.2]" />
                    </>
                  )}
                </button>
              </form>
            )}

            {/* Toggle Register/Login Prompt */}
            <div className="pt-1 text-center border-t border-slate-200/60 dark:border-slate-800/80">
              <button
                type="button"
                onClick={() => {
                  setIsRegistering(!isRegistering);
                  setError('');
                }}
                className="inline-flex min-h-10 items-center px-2 pt-2 text-xs text-slate-500 dark:text-slate-400 hover:text-[#176B4D] dark:hover:text-emerald-400 transition-colors font-medium cursor-pointer"
              >
                {isRegistering 
                  ? 'Already have an account? Sign In' 
                  : "Don't have an account? Register"}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Footer */}
      <Footer
        onNavigate={onNavigateLegal}
        onOpenCookieSettings={onOpenCookieSettings}
        className="bg-[#F7F6F2] dark:bg-slate-950 border-t border-slate-200/70 dark:border-slate-800/80"
      />
    </div>
  );
}
