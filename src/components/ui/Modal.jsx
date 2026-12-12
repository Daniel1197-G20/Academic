import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export function Modal({
  isOpen,
  closing = false,
  onClose,
  closeOnBackdrop = true,
  closeOnEscape = true,
  mobileSheet = false,
  title,
  description,
  headerIcon,
  children,
  footer,
  footerClassName = '',
  maxWidth = 'max-w-lg',
  className = '',
  bodyClassName = 'p-5 sm:p-6'
}) {
  const panelRef = useRef(null);
  const closeRef = useRef(onClose);
  const closeOnEscapeRef = useRef(closeOnEscape);
  const closingRef = useRef(closing);
  const titleId = useId();
  const descriptionId = useId();
  closeRef.current = onClose;
  closeOnEscapeRef.current = closeOnEscape;
  closingRef.current = closing;

  useEffect(() => {
    if (!isOpen) return undefined;
    const previouslyFocused = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    const previousDocumentOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    panelRef.current?.focus({ preventScroll: true });

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && closeOnEscapeRef.current && !closingRef.current) {
        event.preventDefault();
        closeRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = panelRef.current?.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!focusable?.length) {
        event.preventDefault();
        panelRef.current?.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (document.activeElement === panelRef.current && event.shiftKey) {
        event.preventDefault();
        last.focus();
      } else if (document.activeElement === panelRef.current) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.documentElement.style.overflow = previousDocumentOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) previouslyFocused.focus();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return createPortal(
    <div className={`fixed inset-0 z-50 flex justify-center overflow-hidden ${mobileSheet ? 'items-end p-0 pt-[env(safe-area-inset-top)] sm:items-center sm:p-4' : 'items-center p-4 sm:p-6'}`}>
      <div
        aria-hidden="true"
        className={`fixed inset-0 bg-[#101A16]/40 backdrop-blur-[4px] transition-opacity duration-200 ${closing ? 'opacity-0' : 'opacity-100'}`}
        onClick={() => closeOnBackdrop && !closing && closeRef.current?.()}
      />
      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`modal-panel-enter relative z-10 flex w-full min-h-0 flex-col overflow-hidden border border-border bg-white shadow-[0_28px_80px_-30px_rgba(13,43,31,0.48)] outline-none dark:border-white/10 dark:bg-[#10231B] ${mobileSheet ? `max-h-[calc(100dvh-env(safe-area-inset-top))] rounded-t-[28px] pb-[env(safe-area-inset-bottom)] sm:max-h-[calc(100dvh-32px)] sm:rounded-[24px] ${maxWidth}` : `max-h-[calc(100dvh-32px)] rounded-[24px] ${maxWidth}`} ${closing ? 'modal-panel-closing' : ''} ${className}`}
      >
        {(title || description) && (
          <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border/80 px-5 py-4 dark:border-white/10 sm:px-7 sm:py-[18px]">
            <div className="flex min-w-0 items-center gap-3.5 pr-2">
              {headerIcon && <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[#176B4D]/[0.08] text-[#176B4D] dark:bg-[#8FC9AE]/10 dark:text-[#B8E5C8]">{headerIcon}</span>}
              <div className="min-w-0">
                {title && <h2 id={titleId} className="text-lg font-bold tracking-tight text-ink dark:text-white sm:text-xl">{title}</h2>}
                {description && <p id={descriptionId} className="mt-0.5 text-sm leading-relaxed text-muted dark:text-white/65">{description}</p>}
              </div>
            </div>
            <button
              type="button"
              onClick={() => !closing && closeRef.current?.()}
              disabled={closing || !closeOnEscape && !closeOnBackdrop}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-white text-muted transition-colors hover:bg-canvas hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#176B4D] disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.04] dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-white"
              aria-label="Close dialog"
            >
              <X className="h-4 w-4" />
            </button>
          </header>
        )}
        <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${bodyClassName}`}>{children}</div>
        {footer && <div className={`z-10 shrink-0 border-t border-border bg-white/95 backdrop-blur dark:border-white/10 dark:bg-[#10231B]/95 ${footerClassName}`}>{footer}</div>}
      </section>
    </div>,
    document.body
  );
}
