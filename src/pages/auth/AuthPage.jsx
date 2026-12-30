import React, { useState, useEffect } from 'react';
import authBrandBackground from '../../images/Modern University Campus in Daylight.png';
import { 
  GraduationCap, 
  ArrowRight, 
  Mail, 
  Lock, 
  User, 
  School, 
  Check, 
  Sparkles, 
  ArrowLeft,
  Loader2,
  TriangleAlert,
  Eye,
  EyeOff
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
  required = false,
  autoComplete,
  error
}) {
  const inputId = id || (label ? label.toLowerCase().replace(/[^a-z0-9]/g, '-') : undefined);
  const [showPassword, setShowPassword] = useState(false);
  const isPassword = type === 'password';
  const effectiveType = isPassword && showPassword ? 'text' : type;

  return (
    <div className="w-full space-y-1.5">
      {label && (
        <label
          htmlFor={inputId}
          className="block text-[13px] font-semibold text-[#172033] dark:text-slate-200 tracking-tight"
        >
          {label} {required && <span className="text-[#176B4D] dark:text-emerald-400">*</span>}
        </label>
      )}
      <div className={`neu-auth-field group relative flex items-center px-2.5 ${error ? 'border-red-400 dark:border-red-500/70' : ''}`}>
        {Icon && (
          <div className="neu-auth-icon-badge flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-slate-100/90 text-slate-500 transition-colors duration-180 group-focus-within:bg-[#176B4D]/12 group-focus-within:text-[#176B4D] dark:bg-white/5 dark:text-slate-400 dark:group-focus-within:bg-emerald-400/15 dark:group-focus-within:text-emerald-300 pointer-events-none mr-2.5">
            <Icon className="w-4 h-4" />
          </div>
        )}
        <input
          id={inputId}
          type={effectiveType}
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          required={required}
          autoComplete={autoComplete}
          aria-invalid={Boolean(error)}
          className="w-full min-h-[50px] bg-transparent text-[#172033] dark:text-slate-100 text-[15px] placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            aria-pressed={showPassword}
            className="ml-1 -mr-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:text-[#172033] dark:text-slate-400 dark:hover:text-slate-200 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#176B4D]/50"
          >
            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400 pl-0.5">
          {error}
        </p>
      )}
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
  const [registerStep, setRegisterStep] = useState(1);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [institution, setInstitution] = useState('');
  const [department, setDepartment] = useState('');
  const [academicLevel, setAcademicLevel] = useState('Year 1');
  const [fieldErrors, setFieldErrors] = useState({});

  const REGISTRATION_STEPS = [
    { id: 1, label: 'Personal' },
    { id: 2, label: 'Academics' },
    { id: 3, label: 'Security' },
    { id: 4, label: 'Review' },
  ];

  const ACADEMIC_LEVELS = [
    'Year 1',
    'Year 2',
    'Year 3',
    'Year 4',
    'Year 5',
    'Postgraduate',
  ];

  const validateStep = (step) => {
    const nextErrors = {};
    if (step === 1) {
      if (!fullName.trim()) {
        nextErrors.fullName = 'Please enter your full name.';
      }
      const trimmedEmail = email.trim();
      if (!trimmedEmail) {
        nextErrors.email = 'Please enter your academic email.';
      } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        nextErrors.email = 'Please enter a valid email address.';
      }
    } else if (step === 3) {
      if (!password || password.length < 6) {
        nextErrors.password = 'Password must be at least 6 characters.';
      }
      if (confirmPassword !== password) {
        nextErrors.confirmPassword = 'Passwords do not match.';
      }
    }
    setFieldErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleNextStep = () => {
    setError('');
    if (validateStep(registerStep)) {
      setRegisterStep((prev) => Math.min(4, prev + 1));
    }
  };

  const handlePrevStep = () => {
    setError('');
    setFieldErrors({});
    setRegisterStep((prev) => Math.max(1, prev - 1));
  };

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
      if (loading) return;
      if (registerStep < 4) {
        handleNextStep();
        return;
      }
      if (!validateStep(1) || !validateStep(3)) {
        setError('Please complete all required fields before creating your account.');
        return;
      }
      if (!termsAccepted) {
        setError('You must agree to the Terms & Conditions and acknowledge the Privacy Policy to create an account.');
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
    <div className="auth-page box-border min-h-[100dvh] w-full min-w-0 text-[#111827] dark:text-slate-100 flex flex-col justify-between relative overflow-x-hidden selection:bg-[#176B4D]/20 selection:text-[#176B4D] font-sans pb-[env(safe-area-inset-bottom)]">
      {/* Full-screen university campus background image */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <img
          src={authBrandBackground}
          alt=""
          className="h-full w-full object-cover"
        />
        {/* Left-weighted forest-green gradient overlay (desktop) & darkened overlay (mobile) */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#0E392B]/85 via-[#0E392B]/65 to-[#071510]/80 lg:bg-gradient-to-r lg:from-[#0E392B]/92 lg:via-[#176B4D]/70 lg:to-[#F6F7F3]/35 dark:lg:to-[#071510]/80" />
      </div>

      {/* Main Full-Screen Desktop Split Layout */}
      <main className="relative z-10 flex-1 w-full max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 items-center gap-8 px-5 py-6 sm:px-8 lg:px-12 lg:py-10">
        {/* LEFT SIDE — Brand Experience */}
        <div className="lg:col-span-6 flex flex-col justify-between text-white space-y-6 lg:space-y-10 lg:pr-8">
          <div className="flex items-center justify-between">
            <div className="inline-flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/15 backdrop-blur-md border border-white/25 shadow-sm">
                <StudoraMark className="w-6 h-6 text-white" strokeWidth={2.4} />
              </div>
              <div>
                <span className="font-bold text-xl tracking-tight text-white block leading-none">Sabihub</span>
                <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-emerald-200/90 mt-1 block">
                  Academic Operating System
                </span>
              </div>
            </div>
            {onBackToLanding && (
              <button
                type="button"
                onClick={onBackToLanding}
                className="lg:hidden inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-white/90 hover:text-white bg-white/10 backdrop-blur-md border border-white/15 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
          </div>

          <div className="space-y-4 max-w-lg">
            <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-[1.08] text-white">
              Your academic life, organized.
            </h2>
            <p className="text-sm sm:text-base text-emerald-50/90 leading-relaxed max-w-md">
              Study smarter, learn better, and achieve more with Sabihub — your all-in-one academic companion.
            </p>

            {/* Three compact feature highlights (desktop & tablet) */}
            <div className="hidden sm:grid grid-cols-3 gap-3 pt-2">
              {[
                { label: 'Track Your Progress', icon: Sparkles },
                { label: 'Find Expert Tutors', icon: GraduationCap },
                { label: 'Get AI Assistance', icon: School },
              ].map(({ label, icon: FeatureIcon }) => (
                <div
                  key={label}
                  className="flex items-center gap-2 rounded-xl bg-white/10 backdrop-blur-md border border-white/15 px-3 py-2.5 text-xs font-semibold text-white/95"
                >
                  <FeatureIcon className="w-4 h-4 shrink-0 text-emerald-300" />
                  <span className="leading-tight">{label}</span>
                </div>
              ))}
            </div>
          </div>

          <p className="hidden lg:block text-xs font-medium tracking-wide text-emerald-100/70">
            Sabihub Academic Platform
          </p>
        </div>

        {/* RIGHT SIDE — Transparent Glassmorphism Form Container */}
        <div className="lg:col-span-6 flex flex-col items-center lg:items-end justify-center w-full">
          <div className="w-full max-w-[490px] rounded-[28px] bg-white/62 dark:bg-[#0B1D16]/68 backdrop-blur-2xl backdrop-saturate-150 border border-white/75 dark:border-white/15 ring-1 ring-inset ring-white/40 dark:ring-white/5 shadow-[0_32px_64px_-20px_rgba(17,24,39,0.32)] p-7 sm:p-10 space-y-5">
            {onBackToLanding && (
              <div className="hidden lg:flex items-center">
                <button
                  type="button"
                  onClick={onBackToLanding}
                  className="inline-flex min-h-9 items-center gap-1.5 text-xs font-semibold text-[#172033]/80 dark:text-slate-300 hover:text-[#176B4D] dark:hover:text-white transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Sabihub</span>
                </button>
              </div>
            )}

            {/* Segmented Tab Switcher */}
            {!showForgotPassword && (
              <div className="auth-mode-switch grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsRegistering(false);
                    setError('');
                  }}
                  className={`auth-mode-option min-h-11 rounded-[10px] px-3 py-2 text-sm font-semibold transition-all duration-200 cursor-pointer ${
                    !isRegistering
                      ? 'is-active text-[#172033] dark:text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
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
                  className={`auth-mode-option min-h-11 rounded-[10px] px-3 py-2 text-sm font-semibold transition-all duration-200 cursor-pointer ${
                    isRegistering
                      ? 'is-active text-[#172033] dark:text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
                  }`}
                >
                  Create Account
                </button>
              </div>
            )}

            <div className="space-y-1">
              <h1 className="text-[26px] sm:text-[28px] font-extrabold tracking-tight text-[#172033] dark:text-white leading-tight">
                {showForgotPassword
                  ? 'Reset password'
                  : isRegistering
                  ? registerStep === 1
                    ? "Let's get to know you"
                    : registerStep === 2
                    ? 'Your academic journey'
                    : registerStep === 3
                    ? 'Secure your account'
                    : "You're almost there!"
                  : 'Welcome back'}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {showForgotPassword
                  ? "Enter your registered email and we'll send a secure reset link."
                  : isRegistering
                  ? registerStep === 1
                    ? 'Tell us a little about yourself to get started.'
                    : registerStep === 2
                    ? 'Help us personalize your Sabihub experience.'
                    : registerStep === 3
                    ? 'Create a secure password for your Sabihub account.'
                    : 'Review your information before creating your account.'
                  : 'Continue your academic journey with Sabihub.'}
              </p>
            </div>

            <div className="auth-form-wrap box-border w-full min-w-0 space-y-5">
            {/* Selected Plan Banner */}
            {selectedPlanCode && selectedPlanCode !== 'basic' && (
              <div className="p-3.5 rounded-2xl bg-white/70 dark:bg-[#10271E]/80 backdrop-blur-md border border-[#176B4D]/20 text-xs flex items-center justify-between gap-3 text-slate-700 dark:text-slate-200 shadow-sm">
                <span className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[#176B4D] animate-pulse" />
                  <span>Selected Plan: <strong className="capitalize text-[#176B4D] dark:text-emerald-400 font-bold">{selectedPlanCode}</strong></span>
                </span>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 text-[#176B4D] dark:text-emerald-400 font-semibold border border-slate-200/60 dark:border-slate-700">
                  Paystack Checkout Next
                </span>
              </div>
            )}

            {/* 4-Step Registration Progress Indicator */}
            {isRegistering && !showForgotPassword && (
              <nav aria-label="Registration progress" className="space-y-2">
                <div className="relative flex items-center justify-between">
                  <div className="absolute left-4 right-4 top-3.5 h-0.5 bg-slate-200/80 dark:bg-white/10 -z-0" aria-hidden="true">
                    <div
                      className="h-full bg-[#176B4D] dark:bg-emerald-400 transition-all duration-300 ease-out"
                      style={{ width: `${((registerStep - 1) / (REGISTRATION_STEPS.length - 1)) * 100}%` }}
                    />
                  </div>
                  {REGISTRATION_STEPS.map((step) => {
                    const isCompleted = registerStep > step.id;
                    const isCurrent = registerStep === step.id;
                    return (
                      <div key={step.id} className="relative z-10 flex flex-col items-center gap-1">
                        <span
                          aria-current={isCurrent ? 'step' : undefined}
                          className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition-all duration-200 ${
                            isCompleted
                              ? 'bg-[#176B4D] text-white dark:bg-emerald-500 dark:text-[#071510]'
                              : isCurrent
                              ? 'bg-[#176B4D] text-white ring-4 ring-[#176B4D]/20 dark:bg-emerald-500 dark:text-[#071510] dark:ring-emerald-400/25'
                              : 'bg-white/85 text-slate-500 border border-slate-200 dark:bg-[#10271E] dark:text-slate-400 dark:border-white/15'
                          }`}
                        >
                          {isCompleted ? <Check className="w-3.5 h-3.5 stroke-[2.6]" /> : step.id}
                        </span>
                        <span
                          className={`text-[11px] font-semibold tracking-tight ${
                            isCurrent
                              ? 'text-[#176B4D] dark:text-emerald-300'
                              : isCompleted
                              ? 'text-[#172033] dark:text-slate-200'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {step.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </nav>
            )}
            {!showForgotPassword && (
              <div className="auth-mode-switch grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsRegistering(false);
                    setError('');
                  }}
                  className={`auth-mode-option min-h-11 rounded-[10px] px-3 py-2 text-sm font-semibold transition-all duration-200 cursor-pointer ${
                    !isRegistering
                      ? 'is-active text-[#172033] dark:text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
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
                  className={`auth-mode-option min-h-11 rounded-[10px] px-3 py-2 text-sm font-semibold transition-all duration-200 cursor-pointer ${
                    isRegistering
                      ? 'is-active text-[#172033] dark:text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
                  }`}
                >
                  Create Account
                </button>
              </div>
            )}

            {/* Info Message Box (e.g. Email verification notice) */}
            {infoMessage && (
              <div className="p-3.5 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/60 backdrop-blur-sm border border-emerald-200/80 dark:border-emerald-800/60 text-xs font-semibold text-[#176B4D] dark:text-emerald-300 flex items-start gap-2.5">
                <Sparkles className="w-4 h-4 shrink-0 text-[#176B4D] dark:text-emerald-400 mt-0.5" />
                <span className="leading-snug">{infoMessage}</span>
              </div>
            )}

            {/* Error Message Box */}
            {error && (
              <div role="alert" className="p-3.5 rounded-2xl bg-red-50/90 dark:bg-red-950/50 backdrop-blur-sm border border-red-200/80 dark:border-red-800/60 text-xs font-semibold text-red-700 dark:text-red-300 flex items-start gap-2.5">
                <TriangleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="leading-snug">{error}</span>
              </div>
            )}

            {showForgotPassword ? (
              /* Dedicated Supabase Password Reset View */
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/60 text-xs space-y-1.5 text-slate-700 dark:text-slate-300">
                  <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-[#16694a] dark:text-emerald-400" />
                    Reset Your Password
                  </p>
                  <p className="text-slate-500 dark:text-slate-400 text-[11px] leading-relaxed">
                    Enter your registered email address and we'll send you a secure link to reset your account password.
                  </p>
                </div>

                {resetSuccess ? (
                  <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 text-xs text-[#16694a] dark:text-emerald-300 space-y-2">
                    <p className="font-bold flex items-center gap-1.5">
                      <Check className="w-4 h-4 text-[#16694a] dark:text-emerald-400" />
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
                      className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-[#16694a] dark:text-emerald-400 font-bold mt-2 cursor-pointer"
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
                        className="auth-primary-action flex-1 py-3 px-4 rounded-xl text-white flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer disabled:opacity-60 transition-colors"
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
            ) : isRegistering ? (
              /* 4-Step Registration Wizard */
              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                {registerStep === 1 && (
                  <div className="space-y-4 auth-step-enter">
                    <NeuInput
                      label="Full Name"
                      id="fullName"
                      placeholder="e.g. Maya Lin"
                      icon={User}
                      required
                      autoComplete="name"
                      value={fullName}
                      error={fieldErrors.fullName}
                      onChange={(e) => {
                        setFullName(e.target.value);
                        if (fieldErrors.fullName) setFieldErrors((prev) => ({ ...prev, fullName: '' }));
                      }}
                    />

                    <NeuInput
                      label="Academic Email"
                      id="email"
                      type="email"
                      placeholder="student@university.edu"
                      icon={Mail}
                      required
                      autoComplete="email"
                      value={email}
                      error={fieldErrors.email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: '' }));
                      }}
                    />

                    <button
                      type="button"
                      onClick={handleNextStep}
                      className="auth-primary-action w-full py-3.5 px-5 rounded-xl text-white flex items-center justify-center gap-2 text-sm font-semibold shadow-sm cursor-pointer transition-all mt-2"
                    >
                      <span>Continue</span>
                      <ArrowRight className="w-4 h-4 stroke-[2.2]" />
                    </button>
                  </div>
                )}

                {registerStep === 2 && (
                  <div className="space-y-4 auth-step-enter">
                    <NeuInput
                      label="University / Institution (Optional)"
                      id="institution"
                      placeholder="e.g. Apex Tech"
                      icon={School}
                      value={institution}
                      onChange={(e) => setInstitution(e.target.value)}
                    />

                    <NeuInput
                      label="Department (Optional)"
                      id="department"
                      placeholder="e.g. Computer Science"
                      icon={GraduationCap}
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                    />

                    <div className="w-full space-y-1.5">
                      <label
                        htmlFor="academicLevel"
                        className="block text-[13px] font-semibold text-[#172033] dark:text-slate-200 tracking-tight"
                      >
                        Academic Level
                      </label>
                      <div className="neu-auth-field relative flex items-center px-3.5">
                        <select
                          id="academicLevel"
                          value={academicLevel}
                          onChange={(e) => setAcademicLevel(e.target.value)}
                          className="w-full min-h-[50px] bg-transparent text-[#172033] dark:text-slate-100 text-[15px] focus:outline-none cursor-pointer"
                        >
                          {ACADEMIC_LEVELS.map((lvl) => (
                            <option key={lvl} value={lvl} className="bg-white dark:bg-[#10271E] text-[#172033] dark:text-slate-100">
                              {lvl}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={handlePrevStep}
                        className="min-h-[48px] py-3 px-4 rounded-xl border border-slate-200/90 dark:border-white/15 bg-white/75 dark:bg-[#10271E]/80 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-[#132D22] cursor-pointer transition-colors flex items-center gap-1.5"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        <span>Back</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleNextStep}
                        className="auth-primary-action flex-1 min-h-[48px] py-3 px-5 rounded-xl text-white flex items-center justify-center gap-2 text-sm font-semibold shadow-sm cursor-pointer transition-all"
                      >
                        <span>Continue</span>
                        <ArrowRight className="w-4 h-4 stroke-[2.2]" />
                      </button>
                    </div>
                  </div>
                )}

                {registerStep === 3 && (
                  <div className="space-y-4 auth-step-enter">
                    <NeuInput
                      label="Password"
                      id="password"
                      type="password"
                      placeholder="••••••••••••"
                      icon={Lock}
                      required
                      autoComplete="new-password"
                      value={password}
                      error={fieldErrors.password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: '' }));
                      }}
                    />

                    <NeuInput
                      label="Confirm Password"
                      id="confirmPassword"
                      type="password"
                      placeholder="••••••••••••"
                      icon={Lock}
                      required
                      autoComplete="new-password"
                      value={confirmPassword}
                      error={fieldErrors.confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        if (fieldErrors.confirmPassword) setFieldErrors((prev) => ({ ...prev, confirmPassword: '' }));
                      }}
                    />

                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed pl-0.5">
                      Use at least 6 characters. A mix of letters and numbers is recommended.
                    </p>

                    <div className="flex items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={handlePrevStep}
                        className="min-h-[48px] py-3 px-4 rounded-xl border border-slate-200/90 dark:border-white/15 bg-white/75 dark:bg-[#10271E]/80 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-[#132D22] cursor-pointer transition-colors flex items-center gap-1.5"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        <span>Back</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleNextStep}
                        className="auth-primary-action flex-1 min-h-[48px] py-3 px-5 rounded-xl text-white flex items-center justify-center gap-2 text-sm font-semibold shadow-sm cursor-pointer transition-all"
                      >
                        <span>Continue</span>
                        <ArrowRight className="w-4 h-4 stroke-[2.2]" />
                      </button>
                    </div>
                  </div>
                )}

                {registerStep === 4 && (
                  <div className="space-y-4 auth-step-enter">
                    <div className="rounded-2xl bg-white/75 dark:bg-[#10271E]/80 backdrop-blur-md border border-white/85 dark:border-white/10 p-4 space-y-3 text-xs shadow-sm">
                      <div className="flex items-center justify-between border-b border-slate-200/60 dark:border-white/10 pb-2">
                        <span className="font-bold text-[#172033] dark:text-white">Personal</span>
                        <button
                          type="button"
                          onClick={() => setRegisterStep(1)}
                          className="text-[#176B4D] dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                        >
                          Edit
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-slate-600 dark:text-slate-300">
                        <div>
                          <span className="block text-[11px] text-slate-400 dark:text-slate-400">Full Name</span>
                          <span className="font-semibold text-[#172033] dark:text-white">{fullName.trim()}</span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-slate-400 dark:text-slate-400">Email</span>
                          <span className="font-semibold text-[#172033] dark:text-white break-all">{email.trim()}</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between border-b border-slate-200/60 dark:border-white/10 pb-2 pt-1">
                        <span className="font-bold text-[#172033] dark:text-white">Academics</span>
                        <button
                          type="button"
                          onClick={() => setRegisterStep(2)}
                          className="text-[#176B4D] dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                        >
                          Edit
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-slate-600 dark:text-slate-300">
                        <div>
                          <span className="block text-[11px] text-slate-400 dark:text-slate-400">University</span>
                          <span className="font-semibold text-[#172033] dark:text-white">{institution.trim() || 'General Academy'}</span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-slate-400 dark:text-slate-400">Department</span>
                          <span className="font-semibold text-[#172033] dark:text-white">{department.trim() || 'General Studies'}</span>
                        </div>
                        <div className="col-span-2">
                          <span className="block text-[11px] text-slate-400 dark:text-slate-400">Academic Level</span>
                          <span className="font-semibold text-[#172033] dark:text-white">{academicLevel || 'Year 1'}</span>
                        </div>
                      </div>
                    </div>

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

                    <div className="flex items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={handlePrevStep}
                        disabled={loading}
                        className="min-h-[48px] py-3 px-4 rounded-xl border border-slate-200/90 dark:border-white/15 bg-white/75 dark:bg-[#10271E]/80 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-[#132D22] cursor-pointer transition-colors flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        <span>Back</span>
                      </button>
                      <button
                        type="submit"
                        disabled={loading}
                        className="auth-primary-action flex-1 min-h-[48px] py-3 px-5 rounded-xl text-white flex items-center justify-center gap-2 text-sm font-semibold shadow-sm cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed transition-all"
                      >
                        {loading ? (
                          <Loader2 className="w-4 h-4 animate-spin text-white" />
                        ) : (
                          <>
                            <span>Create Account</span>
                            <ArrowRight className="w-4 h-4 stroke-[2.2]" />
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </form>
            ) : (
              /* Sign In Form */
              <form onSubmit={handleSubmit} className="space-y-4">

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
                        className="inline-flex min-h-9 items-center px-1 text-sm text-slate-500 dark:text-slate-400 hover:text-[#16694a] dark:hover:text-emerald-400 transition-colors font-semibold cursor-pointer"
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
                          className="inline-flex min-h-9 items-center px-0.5 align-middle text-[#16694a] dark:text-emerald-400 hover:underline font-semibold"
                        >
                          Terms of Service
                        </button>{' '}
                        and acknowledge the{' '}
                        <button
                          type="button"
                          onClick={() => onNavigateLegal?.('privacy')}
                          className="inline-flex min-h-9 items-center px-0.5 align-middle text-[#16694a] dark:text-emerald-400 hover:underline font-semibold"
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
                  className="auth-primary-action w-full py-3.5 px-5 rounded-xl text-white flex items-center justify-center gap-2 text-sm font-semibold shadow-sm cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed transition-all mt-2"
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
            {!showForgotPassword && (
              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setIsRegistering(!isRegistering);
                    setError('');
                  }}
                  className="inline-flex min-h-11 items-center px-3 text-sm text-slate-600 dark:text-slate-300 hover:text-[#176B4D] dark:hover:text-emerald-400 transition-colors font-medium cursor-pointer"
                >
                  {isRegistering
                    ? 'Already have an account? Sign In'
                    : "Don't have an account? Create Account"}
                </button>
              </div>
            )}
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <Footer
        onNavigate={onNavigateLegal}
        onOpenCookieSettings={onOpenCookieSettings}
        className="auth-footer relative z-10 border-0 bg-transparent"
      />
    </div>
  );
}
