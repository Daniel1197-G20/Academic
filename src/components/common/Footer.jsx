import React, { useState } from 'react';
import { Shield, FileText, Cookie, Mail } from 'lucide-react';
import { Modal, Button } from '../ui';

export function Footer({ onNavigate, onOpenCookieSettings, className = '' }) {
  const [showContactModal, setShowContactModal] = useState(false);

  return (
    <>
      <footer className={`w-full py-8 px-4 sm:px-6 mt-auto text-xs text-muted ${className || 'bg-white dark:bg-canvas border-t border-border dark:border-white/[0.08]'}`}>
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6">
          {/* Brand & Legal Disclaimer */}
          <div className="flex flex-col items-center md:items-start text-center md:text-left space-y-1">
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-ink dark:text-white tracking-tight font-sans">
                Studora
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded font-mono bg-academic-50 text-academic border border-academic-100 font-semibold">
                v1.0
              </span>
            </div>
            <p className="text-[11px] text-muted max-w-md">
              © {new Date().getFullYear()} Studora. Study smarter. Go further.
            </p>
          </div>

          {/* Legal Navigation Links */}
          <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6 text-xs">
            <button
              type="button"
              onClick={() => onNavigate?.('privacy')}
              className="min-h-11 px-1 text-muted hover:text-academic transition-colors flex items-center gap-1.5"
            >
              <Shield className="w-3.5 h-3.5" />
              Privacy Policy
            </button>
            <button
              type="button"
              onClick={() => onNavigate?.('terms')}
              className="min-h-11 px-1 text-muted hover:text-academic transition-colors flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" />
              Terms of Service
            </button>
            <button
              type="button"
              onClick={() => onNavigate?.('privacy-settings')}
              className="min-h-11 px-1 text-muted hover:text-academic transition-colors flex items-center gap-1.5"
            >
              <Shield className="w-3.5 h-3.5" />
              Privacy Settings
            </button>
            <button
              type="button"
              onClick={onOpenCookieSettings}
              className="min-h-11 px-1 text-muted hover:text-academic transition-colors flex items-center gap-1.5"
            >
              <Cookie className="w-3.5 h-3.5" />
              Cookie Settings
            </button>
            <button
              type="button"
              onClick={() => setShowContactModal(true)}
              className="min-h-11 px-1 text-muted hover:text-academic transition-colors flex items-center gap-1.5"
            >
              <Mail className="w-3.5 h-3.5" />
              Contact
            </button>
          </div>
        </div>
      </footer>

      {/* Contact & Inquiries Modal */}
      <Modal
        isOpen={showContactModal}
        onClose={() => setShowContactModal(false)}
        title="Contact & Support"
        description="Official contact channels for academic inquiries, data protection requests, and platform support."
        size="md"
      >
        <div className="space-y-4 text-xs text-ink dark:text-white/80">
          <div className="p-4 rounded-card bg-canvas dark:bg-surface-raised border border-border dark:border-white/[0.09] shadow-tactile-surface dark:shadow-none space-y-1.5">
            <h4 className="font-semibold text-ink dark:text-white/90 flex items-center gap-1.5">
              <Mail className="w-4 h-4 text-academic" />
              Privacy & Data Inquiries
            </h4>
            <p className="text-muted dark:text-white/55 leading-relaxed">
              For student data export requests, account deletion verification, or questions regarding our data practices:
            </p>
            <div className="font-mono text-academic bg-white dark:bg-surface-inset p-2.5 rounded-btn border border-border dark:border-white/[0.10] shadow-tactile-inset-sm dark:shadow-none text-[11px] select-all">
              privacy@studora.app
            </div>
          </div>

          <div className="p-4 rounded-card bg-canvas dark:bg-surface-raised border border-border dark:border-white/[0.09] shadow-tactile-surface dark:shadow-none space-y-1.5">
            <h4 className="font-semibold text-ink dark:text-white/90 flex items-center gap-1.5">
              <Shield className="w-4 h-4 text-academic" />
              Academic Inquiries & Feedback
            </h4>
            <p className="text-muted dark:text-white/55 leading-relaxed">
              For institution partnerships, grading scale adjustments, or bug reports:
            </p>
            <div className="font-mono text-academic bg-white dark:bg-surface-inset p-2.5 rounded-btn border border-border dark:border-white/[0.10] shadow-tactile-inset-sm dark:shadow-none text-[11px] select-all">
              support@studora.app
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowContactModal(false)}
            >
              Close
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
