import React, { useState } from 'react';
import { ArrowUpRight, CalendarDays, Sparkles } from 'lucide-react';
import { Button } from '../ui';
import { useBilling } from '../../context/BillingContext';

const PLAN_ORDER = ['basic', 'student', 'pro', 'premium'];

function recommendedPlan(planCode, featureCode) {
  if (featureCode === 'AI_TUTOR_ADVANCED') return planCode === 'premium' ? null : 'pro';
  if (featureCode === 'TEST_PREP_ADVANCED' && planCode === 'basic') return 'student';
  const index = Math.max(0, PLAN_ORDER.indexOf(planCode));
  return PLAN_ORDER[index + 1] || null;
}

export function SubscriptionQuotaPanel({ featureCode, title, compact = false }) {
  const { entitlements, plans, canAccess, getLimit, getUsage, getRemaining, startCheckout, loading } = useBilling();
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const planCode = entitlements?.plan?.effectiveCode || entitlements?.plan?.code || 'basic';
  const planName = plans.find((plan) => plan.code === planCode)?.name || `${planCode.slice(0, 1).toUpperCase()}${planCode.slice(1)}`;
  const enabled = canAccess(featureCode);
  const limit = getLimit(featureCode);
  const usage = getUsage(featureCode);
  const remaining = getRemaining(featureCode);
  const unlimited = enabled && limit == null;
  const exhausted = enabled && !unlimited && Number(remaining) <= 0;
  const resetLabel = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1)
    .toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const nextPlan = recommendedPlan(planCode, featureCode);
  const percentage = unlimited || !limit ? 0 : Math.min(100, Math.round((usage / limit) * 100));

  const handleUpgrade = async () => {
    if (!nextPlan || checkoutLoading) return;
    setCheckoutLoading(true);
    try {
      await startCheckout(nextPlan);
    } catch (_) {
      // BillingContext already reports checkout errors through the app toast.
    } finally {
      setCheckoutLoading(false);
    }
  };

  return (
    <section className={`rounded-card border border-border bg-white shadow-tactile-surface dark:border-[#AAD2B9]/10 dark:bg-[#10271E] ${compact ? 'p-3' : 'p-4'}`} aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold text-ink dark:text-white">{title}</p>
          <p className="mt-1 text-[11px] text-muted">{loading ? 'Loading your plan…' : `${planName} plan`}</p>
        </div>
        <Sparkles className="h-4 w-4 shrink-0 text-academic" aria-hidden="true" />
      </div>

      {!loading && (
        <>
          {enabled ? (
            <>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <span className="text-sm font-bold tabular-nums text-ink dark:text-white">
                  {unlimited ? 'Unlimited' : `${Math.max(0, remaining)} remaining`}
                </span>
                <span className="text-[11px] text-muted tabular-nums">
                  {unlimited ? `${usage} used this month` : `${usage} / ${limit} this month`}
                </span>
              </div>
              {!unlimited && (
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-canvas dark:bg-white/10" role="progressbar" aria-label={`${title} monthly usage`} aria-valuemin={0} aria-valuemax={limit || 0} aria-valuenow={Math.min(usage, limit || 0)}>
                  <div className={`h-full rounded-full transition-[width] ${exhausted ? 'bg-danger' : 'bg-academic'}`} style={{ width: `${percentage}%` }} />
                </div>
              )}
              <p className="mt-2 flex items-center gap-1.5 text-[10px] text-muted">
                <CalendarDays className="h-3 w-3" aria-hidden="true" /> Resets {resetLabel}
              </p>
            </>
          ) : (
            <div className="mt-3 rounded-btn border border-amber-200 bg-amber-50 p-2.5 text-[11px] leading-relaxed text-amber-950 dark:border-amber-300/20 dark:bg-amber-300/10 dark:text-amber-100">
              This feature is not included in your current plan.
            </div>
          )}

          {(exhausted || !enabled) && nextPlan && (
            <Button variant="academic" size="sm" className="mt-3 w-full justify-center gap-1.5" onClick={handleUpgrade} disabled={checkoutLoading}>
              {checkoutLoading ? 'Opening checkout…' : `Upgrade to ${plans.find((plan) => plan.code === nextPlan)?.name || nextPlan}`}
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
          {exhausted && !nextPlan && <p className="mt-2 text-[11px] text-muted">Your monthly allowance is used. It resets next month.</p>}
        </>
      )}
    </section>
  );
}
