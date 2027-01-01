/**
 * AiTutorPage.jsx
 *
 * Interactive AI Academic Tutor Workspace for Studora.
 * Supports xAI Grok API, multi-turn conversation history, starter prompts,
 * and monthly quota tracking based on user subscription entitlements.
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { PrismLight as SyntaxHighlighter } from 'react-syntax-highlighter';
import oneDark from 'react-syntax-highlighter/dist/esm/styles/prism/one-dark';
import javascript from 'react-syntax-highlighter/dist/esm/languages/prism/javascript';
import jsx from 'react-syntax-highlighter/dist/esm/languages/prism/jsx';
import typescript from 'react-syntax-highlighter/dist/esm/languages/prism/typescript';
import tsx from 'react-syntax-highlighter/dist/esm/languages/prism/tsx';
import python from 'react-syntax-highlighter/dist/esm/languages/prism/python';
import bash from 'react-syntax-highlighter/dist/esm/languages/prism/bash';
import json from 'react-syntax-highlighter/dist/esm/languages/prism/json';
import css from 'react-syntax-highlighter/dist/esm/languages/prism/css';

SyntaxHighlighter.registerLanguage('javascript', javascript);
SyntaxHighlighter.registerLanguage('js', javascript);
SyntaxHighlighter.registerLanguage('jsx', jsx);
SyntaxHighlighter.registerLanguage('typescript', typescript);
SyntaxHighlighter.registerLanguage('ts', typescript);
SyntaxHighlighter.registerLanguage('tsx', tsx);
SyntaxHighlighter.registerLanguage('python', python);
SyntaxHighlighter.registerLanguage('bash', bash);
SyntaxHighlighter.registerLanguage('json', json);
SyntaxHighlighter.registerLanguage('css', css);
const SUPPORTED_CODE_LANGUAGES = new Set(['javascript', 'js', 'jsx', 'typescript', 'ts', 'tsx', 'python', 'bash', 'json', 'css']);
import {
  Sparkles,
  Send,
  Plus,
  Trash2,
  MessageSquare,
  Loader2,
  AlertCircle,
  Check,
  Copy,
  ChevronRight,
  RefreshCw,
  Crown,
  ArrowRight,
  BarChart2,
  FileText,
  X,
  CalendarDays,
} from 'lucide-react';
import { Button, Badge } from '../../components/ui';
import { api } from '../../services/api/client';
import { syncEngine, SYNC_EVENTS } from '../../lib/sync/syncEngine';
import { useBilling } from '../../context/BillingContext';
import { useLearningActivityTracker } from '../../hooks/useLearningActivityTracker';
import { AcademicAnalysisSection } from '../../components/study/AcademicAnalysisSection';
import { DocumentLearningSection } from '../../components/study/DocumentLearningSection';
import './nexa-chat.css';

const STARTER_PROMPTS = [
  { label: "My Strengths", prompt: "What are my strongest subjects and topics based on my verified records?" },
  { label: "Areas to Improve", prompt: "Which topics should I focus on next to improve my academic performance?" },
  { label: "Today's Study Plan", prompt: "What should I study today based on my active adaptive plan?" },
  { label: "Study Progress", prompt: "Am I making consistent study progress, and how many verified hours have I logged?" },
  { label: "L'Hôpital's Rule", prompt: "Explain L'Hôpital's Rule step-by-step with a limits example." },
  { label: 'QuickSort Complexity', prompt: 'Analyze the best, average, and worst-case time complexity of QuickSort.' },
  { label: 'Microservices vs Monolith', prompt: 'Compare Monolithic vs Microservices architecture for scalable web apps.' },
  { label: 'Organic Reactions', prompt: 'Summarize key nucleophilic substitution (SN1 vs SN2) mechanisms.' },
];

function revealChunkEnd(text, start, chunkSize) {
  const target = Math.min(text.length, start + chunkSize);
  if (target >= text.length) return text.length;
  const maxBoundary = Math.min(text.length, target + 12);
  const space = text.indexOf(' ', target);
  const newline = text.indexOf('\n', target);
  const candidates = [space, newline].filter((index) => index >= target && index <= maxBoundary);
  return candidates.length ? Math.min(...candidates) + 1 : target;
}

// Used only when the server explicitly marks a completed answer. Real provider
// SSE deltas bypass this timed reveal and are painted as they arrive.
function revealCompletedAnswer(text, signal, onReveal) {
  const reducedMotion = typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!text || reducedMotion) {
    onReveal(text);
    return Promise.resolve();
  }

  const chunkSize = text.length < 80 ? 8 : text.length < 400 ? 16 : 28;
  const interval = text.length < 80 ? 38 : 26;
  return new Promise((resolve, reject) => {
    let index = 0;
    let timeoutId;
    const cleanup = () => {
      clearTimeout(timeoutId);
      signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      const abortError = new Error('Response reveal stopped');
      abortError.name = 'AbortError';
      reject(abortError);
    };
    const revealNextChunk = () => {
      if (signal.aborted) return onAbort();
      index = revealChunkEnd(text, index, chunkSize);
      onReveal(text.slice(0, index));
      if (index >= text.length) {
        cleanup();
        resolve();
      } else {
        timeoutId = setTimeout(revealNextChunk, interval);
      }
    };
    signal.addEventListener('abort', onAbort, { once: true });
    revealNextChunk();
  });
}

function TypingDots() {
  return (
    <span className="nexa-typing-dots" role="status" aria-label="NEXA response pending">
      <i /><i /><i />
    </span>
  );
}

function AssistantMarkdown({ content, streaming = false }) {
  if (streaming && !content) {
    return <div className="py-2"><TypingDots /></div>;
  }
  return (
    <div className="nexa-markdown min-w-0 text-sm leading-7 text-ink dark:text-navy-100">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h1 className="mt-6 mb-3 text-2xl font-bold leading-tight first:mt-0">{children}</h1>,
          h2: ({ children }) => <h2 className="mt-6 mb-3 text-xl font-bold leading-tight first:mt-0">{children}</h2>,
          h3: ({ children }) => <h3 className="mt-5 mb-2 text-lg font-semibold leading-tight first:mt-0">{children}</h3>,
          p: ({ children }) => <p className="my-3 first:mt-0 last:mb-0">{children}</p>,
          ul: ({ children }) => <ul className="my-3 list-disc space-y-1 pl-6">{children}</ul>,
          ol: ({ children }) => <ol className="my-3 list-decimal space-y-1 pl-6">{children}</ol>,
          li: ({ children }) => <li className="pl-1">{children}</li>,
          blockquote: ({ children }) => <blockquote className="my-4 border-l-4 border-academic/50 pl-4 text-muted dark:text-navy-300">{children}</blockquote>,
          a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer" className="text-academic underline underline-offset-2 break-words">{children}</a>,
          hr: () => <hr className="my-5 border-border dark:border-navy-700" />,
          table: ({ children }) => <div className="my-4 max-w-full overflow-x-auto rounded-xl border border-border dark:border-navy-700"><table className="w-full min-w-max border-collapse text-left text-xs">{children}</table></div>,
          th: ({ children }) => <th className="bg-academic/10 px-3 py-2 font-semibold dark:bg-academic/20">{children}</th>,
          td: ({ children }) => <td className="border-t border-border px-3 py-2 align-top dark:border-navy-700">{children}</td>,
          code: ({ className, children, ...props }) => {
            const language = /language-([\w-]+)/.exec(className || '')?.[1]?.toLowerCase();
            if (language && SUPPORTED_CODE_LANGUAGES.has(language)) {
              return <SyntaxHighlighter language={language} style={oneDark} customStyle={{ margin: 0, padding: '1rem', background: 'transparent', fontSize: '0.75rem', lineHeight: '1.5rem' }} PreTag="div">{String(children).replace(/\n$/, '')}</SyntaxHighlighter>;
            }
            return <code className={`${className || ''} rounded bg-black/5 px-1.5 py-0.5 font-mono text-[0.9em] text-academic dark:bg-white/10 dark:text-emerald-300`} {...props}>{children}</code>;
          },
          pre: ({ children }) => <div className="my-4 max-w-full overflow-x-auto rounded-xl border border-navy-800 bg-[#101820] text-slate-100 [&_code]:block [&_code]:whitespace-pre [&_code]:p-4 [&_code]:text-xs [&_code]:leading-5">{children}</div>,
        }}
      >
        {content || ''}
      </ReactMarkdown>
      {streaming && <span aria-hidden="true" className="nexa-stream-cursor ml-1 inline-block h-4 w-1 rounded-full bg-academic align-middle" />}
    </div>
  );
}

const ChatMessage = React.memo(function ChatMessage({ message, streaming, copiedMsgId, onCopy }) {
  const isUser = message.sender === 'user';
  return (
    <div className={`nexa-message-row mx-auto flex w-full max-w-3xl items-start gap-3 ${isUser ? 'flex-row-reverse' : ''}`}>
      <div className={`w-8 h-8 rounded-xl font-bold text-xs flex items-center justify-center shrink-0 shadow-tactile-surface ${isUser ? 'bg-navy text-white dark:bg-academic-active' : 'bg-academic text-white'}`}>
        {isUser ? 'You' : <Sparkles className="w-4 h-4" />}
      </div>
      <div className={`nexa-message-content min-w-0 max-w-[92%] relative ${isUser
        ? 'nexa-chat-user rounded-2xl rounded-tr-sm bg-navy dark:bg-academic-active px-4 py-3 text-sm leading-6 text-white shadow-tactile-surface'
        : 'nexa-chat-assistant flex-1 py-1 text-ink dark:text-white'
      }`}>
        {!isUser && (
          <button type="button" onClick={() => onCopy(message.content, message.id)} className="absolute top-2 right-2 z-10 grid h-8 w-8 place-items-center rounded-lg text-muted transition-colors hover:bg-academic/10 hover:text-ink dark:hover:bg-white/10 dark:hover:text-white" title="Copy text" aria-label="Copy NEXA response">
            {copiedMsgId === message.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        )}
        {isUser
          ? <div className="whitespace-pre-wrap break-words font-sans">{message.content}</div>
          : <AssistantMarkdown content={message.content} streaming={streaming} />}
        {message.incomplete && <span className="mt-2 block text-[10px] text-muted">Response interrupted</span>}
        <span className={`block text-[10px] font-mono mt-2 ${isUser ? 'text-white/60 text-right' : 'text-muted'}`}>
          {new Date(message.created_at || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
      </div>
    </div>
  );
});

export function AiTutorPage({ onNavigate, showToast }) {
  useLearningActivityTracker('nexa_session');
  const { canAccess, getLimit, getUsage, getRemaining, entitlements, plans, refetchBilling, loading: billingLoading } = useBilling();
  const [activeTab, setActiveTab] = useState('tutor'); // 'tutor' | 'analysis' | 'documents'
  const [nexaMode, setNexaMode] = useState('standard');
  const [conversations, setConversations] = useState([]);
  const [conversationsLoading, setConversationsLoading] = useState(true);
  const [conversationsError, setConversationsError] = useState(false);
  const [activeConvId, setActiveConvId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [inputPrompt, setInputPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [fetchingMsgs, setFetchingMsgs] = useState(false);
  const [error, setError] = useState(null);
  const [failedPrompt, setFailedPrompt] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);

  const messagesContainerRef = useRef(null);
  const workspaceRef = useRef(null);
  const promptRef = useRef(null);
  const isAutoScrollEnabledRef = useRef(true);
  const conversationsRequestIdRef = useRef(0);
  const streamAbortRef = useRef(null);
  const isSendingRef = useRef(false);

  useEffect(() => {
    const textarea = promptRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 128)}px`;
  }, [inputPrompt]);

  // Let only the active NEXA mobile route follow the visual viewport when the
  // software keyboard opens. The rest of the application keeps its own sizing.
  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth >= 1280) return undefined;
    const viewport = window.visualViewport;
    const appShell = workspaceRef.current?.closest('.app-responsive-shell');
    if (!appShell || !viewport) return undefined;

    const updateViewportHeight = () => {
      appShell.style.setProperty('--nexa-visual-height', `${Math.round(viewport.height)}px`);
    };
    updateViewportHeight();
    viewport.addEventListener('resize', updateViewportHeight);
    window.addEventListener('resize', updateViewportHeight);
    return () => {
      viewport.removeEventListener('resize', updateViewportHeight);
      window.removeEventListener('resize', updateViewportHeight);
      appShell.style.removeProperty('--nexa-visual-height');
    };
  }, []);

  // Scroll only the messages container, never the window or outer page
  const scrollToBottom = (behavior = 'smooth') => {
    const container = messagesContainerRef.current;
    if (!container) return;
    container.scrollTo({
      top: container.scrollHeight,
      behavior,
    });
  };

  // Detect if user has scrolled up to read older messages
  const handleScroll = () => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const { scrollTop, scrollHeight, clientHeight } = container;
    // If within 80px of bottom, consider user pinned to bottom
    const isNearBottom = scrollHeight - scrollTop - clientHeight <= 80;
    isAutoScrollEnabledRef.current = isNearBottom;
  };

  useEffect(() => {
    if (messages.length > 0 && isAutoScrollEnabledRef.current) {
      scrollToBottom(loading ? 'auto' : 'smooth');
    }
  }, [messages, loading]);

  useEffect(() => () => streamAbortRef.current?.abort(), []);

  useEffect(() => {
    if (activeTab !== 'tutor') streamAbortRef.current?.abort();
  }, [activeTab]);

  // Fetch conversation list
  const fetchConversations = useCallback(async () => {
    const requestId = ++conversationsRequestIdRef.current;
    setConversationsLoading(true);
    setConversationsError(false);
    try {
      const data = await api.getNexaConversations();
      if (requestId !== conversationsRequestIdRef.current) return;
      if (Array.isArray(data?.conversations)) {
        setConversations(data.conversations);
      } else {
        throw new Error('Conversation history response was invalid');
      }
    } catch (err) {
      if (requestId === conversationsRequestIdRef.current) {
        console.warn('Failed to load conversations:', err);
        setConversationsError(true);
      }
    } finally {
      if (requestId === conversationsRequestIdRef.current) {
        setConversationsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchConversations();

    const unsub = syncEngine.subscribe(SYNC_EVENTS.ACADEMIC_UPDATED, () => {
      fetchConversations();
    });

    return () => unsub();
  }, [fetchConversations]);

  // Fetch messages for active conversation
  const loadMessages = useCallback(async (convId) => {
    if (!convId) {
      setMessages([]);
      return;
    }
    setFetchingMsgs(true);
    try {
      const data = await api.getNexaMessages(convId);
      if (data && data.messages) {
        setMessages(data.messages);
      }
    } catch (err) {
      showToast?.({ type: 'error', title: 'Error', message: 'Failed to load message history.' });
    } finally {
      setFetchingMsgs(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (activeConvId) {
      loadMessages(activeConvId);
    } else {
      setMessages([]);
    }
  }, [activeConvId, loadMessages]);

  // Handle message submit
  const handleSendMessage = async (promptOverride) => {
    const text = (promptOverride || inputPrompt).trim();
    if (!text || loading || isSendingRef.current) return;
    const quotaFeature = nexaMode === 'advanced' ? 'AI_TUTOR_ADVANCED' : 'AI_TUTOR';
    if (!canAccess(quotaFeature) || getRemaining(quotaFeature) === 0) {
      setError(!canAccess(quotaFeature)
        ? 'This NEXA mode is not included in your current plan. Choose another mode or upgrade.'
        : 'Your monthly allowance for this NEXA mode is used. Upgrade or return after the monthly reset.');
      return;
    }

    setInputPrompt('');
    setError(null);
    setFailedPrompt('');
    isSendingRef.current = true;

    // Optimistically add user message
    const tempUserMsg = {
      id: 'temp_' + Date.now(),
      sender: 'user',
      content: text,
      created_at: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, tempUserMsg]);
    setLoading(true);
    const controller = new AbortController();
    streamAbortRef.current = controller;

    let streamAssistantId = `stream_${Date.now()}`;
    let streamedContent = '';
    try {
      // Setup placeholder streaming assistant message
      let streamConversationId = activeConvId;

      setMessages((prev) => [
        ...prev.filter((m) => m.id !== tempUserMsg.id),
        { id: 'user_' + Date.now(), sender: 'user', content: text, created_at: new Date().toISOString() },
        { id: streamAssistantId, sender: 'assistant', content: '', created_at: new Date().toISOString() }
      ]);

      const response = await api.streamNexaChat({
          prompt: text,
          conversationId: activeConvId || null,
          mode: nexaMode,
          stream: true
        }, { signal: controller.signal });

      if (!response.ok) {
        const errJson = await response.json().catch(() => ({}));
        throw new Error(errJson.error || `Server responded with ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let streamFailure = null;
      let receivedFinal = false;
      let paintFrame = null;

      const paintProviderContent = () => {
        if (paintFrame !== null) return;
        paintFrame = requestAnimationFrame(() => {
          paintFrame = null;
          setMessages((prev) => prev.map((message) => (
            message.id === streamAssistantId ? { ...message, content: streamedContent } : message
          )));
        });
      };

      const flushProviderContent = () => {
        if (paintFrame !== null) cancelAnimationFrame(paintFrame);
        paintFrame = null;
        setMessages((prev) => prev.map((message) => (
          message.id === streamAssistantId ? { ...message, content: streamedContent } : message
        )));
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n\r?\n/);
        buffer = lines.pop(); // keep remainder

        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith('data: ')) {
            let event;
            try {
              event = JSON.parse(trimmed.slice(6));
            } catch (parseErr) {
              // Ignore non-json lines
              continue;
            }

            if (event.type === 'start') {
              if (event.conversationId) streamConversationId = event.conversationId;
            } else if (event.type === 'token') {
              streamedContent += event.token;
              paintProviderContent();
            } else if (event.type === 'complete') {
              // Dev/local fallback returns a full answer. Reveal it progressively
              // while preserving its complete server-side saved form.
              const completeContent = event.fullContent || '';
              if (!streamedContent && completeContent) {
                if (paintFrame !== null) cancelAnimationFrame(paintFrame);
                paintFrame = null;
                await revealCompletedAnswer(completeContent, controller.signal, (visibleContent) => {
                  streamedContent = visibleContent;
                  setMessages((prev) => prev.map((message) => (
                    message.id === streamAssistantId ? { ...message, content: visibleContent } : message
                  )));
                });
              }
            } else if (event.type === 'done') {
              receivedFinal = true;
              if (paintFrame !== null) cancelAnimationFrame(paintFrame);
              paintFrame = null;
              if (!activeConvId && streamConversationId) setActiveConvId(streamConversationId);
              const finalContent = streamedContent || event.fullContent || '';
              setMessages((prev) => finalContent
                ? prev.map((message) => (
                  message.id === streamAssistantId
                    ? { ...message, id: event.messageId || message.id, content: finalContent }
                    : message
                ))
                : prev.filter((message) => message.id !== streamAssistantId));
              fetchConversations();
              if (finalContent) {
                api.recordStreakActivity('nexa_session', event.conversationId || activeConvId || 'nexa').catch(() => {});
              }
            } else if (event.type === 'error') {
              streamFailure = event.error || 'NEXA could not complete this response.';
            }
          }
        }
      }
      decoder.decode();
      if (paintFrame !== null) flushProviderContent();
      if (streamFailure) throw new Error(streamFailure);
      if (!receivedFinal) throw new Error('The NEXA connection ended before the response was saved. Please retry.');
    } catch (err) {
      const wasCancelled = err.name === 'AbortError' || controller.signal.aborted;
      if (!wasCancelled) {
        setFailedPrompt(text);
        setError(err.message || 'AI request failed');
        showToast?.({ type: 'error', title: 'AI Limit or Error', message: err.message });
      }
      setMessages((prev) => prev.flatMap((message) => {
        if (message.id === tempUserMsg.id) return [];
        if (message.id !== streamAssistantId) return [message];
        if (!streamedContent) return [];
        return [{ ...message, id: `partial_${Date.now()}`, content: streamedContent, incomplete: true }];
      }));
    } finally {
      streamAbortRef.current = null;
      isSendingRef.current = false;
      setLoading(false);
      refetchBilling();
    }
  };

  const handleNewChat = () => {
    streamAbortRef.current?.abort();
    setActiveConvId(null);
    setMessages([]);
    setError(null);
    setHistoryOpen(false);
  };

  const handleSelectConversation = (conversationId) => {
    setHistoryOpen(false);
    if (conversationId === activeConvId) return;
    streamAbortRef.current?.abort();
    setActiveConvId(conversationId);
  };

  const handleDeleteConversation = async (convId, e) => {
    e.stopPropagation();
    try {
      await api.deleteNexaConversation(convId);
      if (activeConvId === convId) {
        handleNewChat();
      }
      fetchConversations();
      showToast?.({ type: 'info', title: 'Deleted', message: 'Chat conversation removed.' });
    } catch (err) {
      showToast?.({ type: 'error', title: 'Error', message: 'Failed to delete chat.' });
    }
  };

  const handleCopyCode = useCallback((text, msgId) => {
    navigator.clipboard.writeText(text);
    setCopiedMsgId(msgId);
    setTimeout(() => setCopiedMsgId(null), 2000);
  }, []);

  const handleAskCoachFromAnalysis = (question) => {
    setInputPrompt(question);
    setActiveTab('tutor');
  };

  const verifiedPlanCode = entitlements?.plan?.effectiveCode || entitlements?.plan?.code || null;
  const planCode = verifiedPlanCode || 'basic';
  const planName = plans.find((plan) => plan.code === planCode)?.name || `${planCode[0]?.toUpperCase()}${planCode.slice(1)}`;
  const showGetProBanner = !billingLoading && String(verifiedPlanCode || '').toLowerCase() === 'basic';
  const aiLimit = getLimit('AI_TUTOR');
  const aiUsage = getUsage('AI_TUTOR');
  const aiRemaining = getRemaining('AI_TUTOR');
  const aiUnlimited = canAccess('AI_TUTOR') && aiLimit == null;
  const nextResetDate = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1)
    .toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const quotaPercent = aiUnlimited || !aiLimit ? 0 : Math.min(100, Math.round((aiUsage / aiLimit) * 100));

  return (
    <div ref={workspaceRef} className="nexa-workspace max-w-[1440px] space-y-5 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:pb-8">
      {/* ── Page Header ── */}
      <div className="nexa-page-heading flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-2">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-2xl bg-academic-100 dark:bg-academic/20 border border-academic-200 dark:border-academic/30 flex items-center justify-center text-academic dark:text-emerald-200 shrink-0 shadow-tactile-surface">
            <Sparkles className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 mb-0.5">
              <Badge variant="academic">NEXA by Sabihub</Badge>
            </div>
            <span className="nexa-mobile-brand" aria-hidden="true">NEXA</span>
            <h1 className="text-xl sm:text-2xl font-bold text-ink dark:text-[#F1F7F3] tracking-tight">
              NEXA — Your Academic Copilot
            </h1>
            <p className="text-xs sm:text-sm text-muted dark:text-[#A8B8AE] mt-0.5">
              Ask, learn and achieve more with NEXA.
            </p>
          </div>
        </div>

        <div className="shrink-0 flex items-center gap-2" />
      </div>

      {activeTab === 'tutor' && (
        <section className="nexa-usage grid gap-3 sm:grid-cols-[1fr_auto] sm:items-center" aria-live="polite" aria-label="NEXA monthly usage">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-ink dark:text-white">{billingLoading ? 'Loading plan…' : `${planName} plan`}</span>
              <span className="rounded-full border border-academic/20 bg-academic/5 px-2.5 py-1 text-[11px] font-semibold text-academic dark:bg-academic/15 dark:text-emerald-200">NEXA AI · monthly</span>
              {canAccess('AI_TUTOR_ADVANCED') && <span className="text-[11px] text-muted">Advanced mode included</span>}
            </div>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <strong className="text-lg tabular-nums text-ink dark:text-white">{billingLoading ? '—' : aiUnlimited ? 'Unlimited' : `${Math.max(0, aiRemaining ?? 0)} left`}</strong>
              <span className="text-xs text-muted">{aiUnlimited ? `${aiUsage} used this month` : `${aiUsage} of ${aiLimit ?? 0} queries used`}</span>
            </div>
            {!billingLoading && !aiUnlimited && <div className="mt-2 h-1.5 max-w-xl overflow-hidden rounded-full bg-academic/10 dark:bg-white/10" role="progressbar" aria-label="NEXA monthly query usage" aria-valuemin={0} aria-valuemax={aiLimit || 0} aria-valuenow={Math.min(aiUsage, aiLimit || 0)}><div className="h-full rounded-full bg-academic transition-[width] motion-reduce:transition-none" style={{ width: `${quotaPercent}%` }} /></div>}
          </div>
          <p className="flex items-center gap-1.5 text-xs text-muted"><CalendarDays className="h-4 w-4 text-academic" aria-hidden="true" /> Resets {nextResetDate}</p>
        </section>
      )}

      {showGetProBanner && (
        <button
          type="button"
          onClick={() => onNavigate?.('settings/subscription')}
          className="nexa-pro-banner"
          aria-label="Get Pro. Unlock more powerful learning with NEXA"
        >
          <span className="nexa-pro-banner-icon" aria-hidden="true">
            <Crown className="h-4 w-4" />
          </span>
          <span className="nexa-pro-banner-copy">
            <span className="nexa-pro-banner-title">Get Pro</span>
            <span className="nexa-pro-banner-sub">Unlock more powerful learning with NEXA.</span>
          </span>
          <span className="nexa-pro-banner-cta" aria-hidden="true">
            <span>Upgrade</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </span>
        </button>
      )}

      {/* ── Tab Switcher ── */}
      <div className="nexa-tabs inline-flex max-w-full items-center gap-1 overflow-x-auto" role="tablist" aria-label="NEXA workspace">
        <button
          type="button"
          onClick={() => setActiveTab('tutor')}
          role="tab" aria-selected={activeTab === 'tutor'}
          className={`flex min-h-10 shrink-0 items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-all duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-academic ${activeTab === 'tutor'
              ? 'bg-academic text-white shadow-sm dark:bg-academic-active'
              : 'text-muted hover:bg-academic/10 hover:text-ink dark:hover:bg-white/5 dark:hover:text-white'
            }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span className="nexa-tab-full-label">Ask NEXA</span><span className="nexa-tab-mobile-label">Chat</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('analysis')}
          role="tab" aria-selected={activeTab === 'analysis'}
          className={`flex min-h-10 shrink-0 items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-all duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-academic ${activeTab === 'analysis'
              ? 'bg-academic text-white shadow-sm dark:bg-academic-active'
              : 'text-muted hover:bg-academic/10 hover:text-ink dark:hover:bg-white/5 dark:hover:text-white'
            }`}
        >
          <BarChart2 className="w-3.5 h-3.5" />
          <span className="nexa-tab-full-label">Academic Intelligence & Performance</span><span className="nexa-tab-mobile-label">Insights</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('documents')}
          role="tab" aria-selected={activeTab === 'documents'}
          className={`flex min-h-10 shrink-0 items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold transition-all duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-academic ${activeTab === 'documents'
              ? 'bg-academic text-white shadow-sm dark:bg-academic-active'
              : 'text-muted hover:bg-academic/10 hover:text-ink dark:hover:bg-white/5 dark:hover:text-white'
            }`}
        >
          <FileText className="w-3.5 h-3.5" />
          <span className="nexa-tab-full-label">Course Materials & Documents</span><span className="nexa-tab-mobile-label">Materials</span>
        </button>
      </div>

      {/* ── Tab Contents ── */}
      {activeTab === 'analysis' ? (
        <AcademicAnalysisSection onAskCoach={handleAskCoachFromAnalysis} showToast={showToast} />
      ) : activeTab === 'documents' ? (
        <DocumentLearningSection
          onAskAiAboutDocument={(promptText) => {
            setInputPrompt(promptText);
            setActiveTab('tutor');
          }}
          showToast={showToast}
        />
      ) : (
        /* ── Chat Container Grid ── */
        <div className="nexa-chat-shell flex min-h-[min(690px,72vh)] gap-3 md:h-[min(720px,calc(100vh-260px))] md:min-h-[540px]">
          <div className="nexa-mobile-chat-nav" aria-label="Chat controls">
            <button type="button" className="nexa-discussions-trigger" onClick={() => setHistoryOpen(true)} aria-controls="nexa-history" aria-expanded={historyOpen}>
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              <span>Discussions</span>
              <span className="nexa-discussions-count">{conversations.length}</span>
            </button>
            <Button variant="academic" size="sm" onClick={handleNewChat} icon={Plus} className="nexa-mobile-new-chat min-h-9">New chat</Button>
          </div>
          <section className="nexa-chat-workspace flex min-w-0 flex-1 flex-col overflow-hidden" aria-label="NEXA conversation">
            {/* Messages Area */}
            <div
              ref={messagesContainerRef}
              onScroll={handleScroll}
              className="nexa-chat-messages min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-4 sm:p-6 md:p-8"
            >
              {messages.length === 0 && !loading ? (
                <div className="nexa-welcome mx-auto flex min-h-full max-w-2xl flex-col justify-center py-6 text-center">
                  <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl border border-academic/20 bg-academic/10 text-academic shadow-sm dark:border-academic/30 dark:bg-academic/20 dark:text-emerald-200">
                    <Sparkles className="h-6 w-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold tracking-tight text-ink dark:text-[#F1F7F3]">NEXA — Your Academic Copilot</h3>
                    <p className="mx-auto mt-1.5 max-w-lg text-sm leading-6 text-muted dark:text-[#A8B8AE]">
                      What are you working through today? Bring a question, a concept, or a course challenge.
                    </p>
                  </div>

                  <div className="mt-6 grid grid-cols-1 gap-2 text-left sm:grid-cols-2">
                    {STARTER_PROMPTS.slice(0, 4).map((sp) => (
                      <button key={sp.label} type="button" onClick={() => handleSendMessage(sp.prompt)} className="nexa-chat-suggestion group flex min-h-[3.25rem] items-center justify-between gap-3 rounded-xl px-4 py-3 text-left text-sm font-medium text-ink transition-colors hover:bg-academic/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-academic dark:text-[#F1F7F3] dark:hover:bg-academic/10">
                        <span>{sp.label}<span className="mt-1 block text-xs font-normal leading-5 text-muted dark:text-[#A8B8AE]">{sp.prompt}</span></span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted group-hover:text-academic dark:text-[#A8B8AE]" />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((message) => (
                  <ChatMessage key={message.id} message={message} streaming={loading && message.id.startsWith('stream_')} copiedMsgId={copiedMsgId} onCopy={handleCopyCode} />
                ))
              )}

              {loading && !messages.some((m) => m.id.startsWith('stream_')) && <TypingDots />}

              {error && (
                <div className="p-3 rounded-btn bg-danger-50 border border-danger-200 text-xs text-danger flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="flex-1">{error}</span>
                  {failedPrompt && <button type="button" onClick={() => {
                    setMessages((prev) => {
                      const lastFailed = [...prev].reverse().find((message) => message.sender === 'user' && message.content === failedPrompt);
                      return lastFailed ? prev.filter((message) => message.id !== lastFailed.id) : prev;
                    });
                    handleSendMessage(failedPrompt);
                  }} className="shrink-0 font-semibold underline underline-offset-2">Retry</button>}
                </div>
              )}
            </div>

            <div className={`nexa-chat-composer shrink-0 ${inputFocused ? 'pb-3' : 'pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:pb-4'}`}>
              <form onSubmit={(e) => { e.preventDefault(); handleSendMessage(); }} className="nexa-composer-form mx-auto flex max-w-4xl items-end gap-2">
                <label className="sr-only" htmlFor="nexa-mode">NEXA mode</label>
                <select id="nexa-mode" value={nexaMode} onChange={(event) => setNexaMode(event.target.value)} className="min-h-11 max-w-28 shrink-0 rounded-xl border border-border bg-canvas px-2 text-xs text-ink focus:ring-2 focus:ring-academic/20 dark:border-[#AAD2B9]/15 dark:bg-[#10271E] dark:text-white sm:max-w-32">
                  <option value="standard">Standard</option><option value="advanced">Advanced</option>
                </select>
                <textarea ref={promptRef} rows={1} placeholder="Ask NEXA anything about your studies…" value={inputPrompt} onChange={(e) => setInputPrompt(e.target.value)} onFocus={() => setInputFocused(true)} onBlur={() => setInputFocused(false)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); handleSendMessage(); } }} disabled={loading || !canAccess(nexaMode === 'advanced' ? 'AI_TUTOR_ADVANCED' : 'AI_TUTOR') || getRemaining(nexaMode === 'advanced' ? 'AI_TUTOR_ADVANCED' : 'AI_TUTOR') === 0} className="nexa-prompt max-h-32 min-h-11 min-w-0 flex-1 resize-y rounded-xl border border-border bg-canvas px-3 py-3 text-base leading-5 text-ink placeholder:text-muted focus:border-academic focus:outline-none focus:ring-2 focus:ring-academic/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-[#AAD2B9]/12 dark:bg-[#10271E] dark:text-white sm:text-sm" aria-label="Write a message to NEXA" />
                <Button variant="academic" size="md" type="submit" disabled={loading || !inputPrompt.trim() || !canAccess(nexaMode === 'advanced' ? 'AI_TUTOR_ADVANCED' : 'AI_TUTOR') || getRemaining(nexaMode === 'advanced' ? 'AI_TUTOR_ADVANCED' : 'AI_TUTOR') === 0} icon={loading ? Loader2 : Send} className="min-h-11 min-w-11 shrink-0 shadow-tactile-btn">Send</Button>
                {loading && <button type="button" onClick={() => streamAbortRef.current?.abort()} className="min-h-11 rounded-xl border border-border px-3 py-2 text-xs font-medium text-muted hover:text-ink dark:border-navy-700" aria-label="Stop generation">Stop</button>}
              </form>
              <p className="mx-auto mt-2 hidden max-w-4xl text-[10px] text-muted sm:block">Enter to send · Shift + Enter for a new line</p>
            </div>
          </section>

          <div className={`${historyOpen ? 'absolute inset-0 z-50 flex' : 'hidden'} md:relative md:z-auto md:flex md:w-64 lg:w-72 md:shrink-0`}>
          {historyOpen && <button type="button" aria-label="Close conversation history" className="absolute inset-0 bg-black/40 md:hidden" onClick={() => setHistoryOpen(false)} />}
          <aside id="nexa-history" aria-label="Conversation history" className="nexa-chat-history relative z-10 flex w-[min(21rem,88vw)] flex-col gap-3 overflow-hidden p-4 md:w-full">
            <div className="flex flex-col min-h-0 flex-1">
              <div className="mb-3 flex items-center justify-between px-1">
                <span className="text-xs font-bold text-ink dark:text-[#F1F7F3] flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-academic" />
                  Conversations
                </span>
                <div className="flex items-center gap-1">
                <button type="button" onClick={handleNewChat} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-academic transition-colors hover:bg-academic/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-academic" aria-label="Start a new chat">
                  <Plus className="h-3.5 w-3.5" /> New chat
                </button>
                <button
                  type="button"
                  onClick={fetchConversations}
                  disabled={conversationsLoading}
                  className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:text-ink hover:bg-canvas dark:text-[#A8B8AE] dark:hover:text-[#F1F7F3] dark:hover:bg-[#FFFFFF]/[0.06] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-academic disabled:opacity-50"
                  title="Refresh saved chats"
                  aria-label="Refresh saved chats"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${conversationsLoading ? 'animate-spin' : ''}`} />
                </button>
                <button type="button" onClick={() => setHistoryOpen(false)} className="grid h-10 w-10 place-items-center rounded-lg text-muted hover:bg-canvas md:hidden" aria-label="Close history"><X className="h-4 w-4" /></button>
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain pr-1">
                {conversationsLoading ? (
                  <div role="status" className="py-8 text-center text-xs text-muted">Loading saved chats…</div>
                ) : conversationsError ? (
                  <div role="alert" className="space-y-3 py-6 text-center text-xs text-muted">
                    <p>Couldn’t load saved chats. Check your connection and retry.</p>
                    <Button variant="secondary" size="sm" onClick={fetchConversations} icon={RefreshCw}>Retry</Button>
                  </div>
                ) : conversations.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted">
                    No saved chats yet. Start a new conversation!
                  </div>
                ) : (
                  conversations.map((c) => (
                    <div
                      key={c.id}
                      data-active={activeConvId === c.id ? 'true' : undefined}
                      className={`nexa-chat-history-item group flex items-center justify-between gap-2 rounded-xl border p-2.5 text-xs transition-colors ${activeConvId === c.id
                          ? 'border-academic/30 bg-academic/5 text-academic dark:bg-academic/15 dark:text-emerald-100'
                          : 'border-transparent text-ink hover:border-border hover:bg-canvas dark:text-[#DCE9E0] dark:hover:border-[#AAD2B9]/10 dark:hover:bg-[#0B1D16]/70'
                        }`}
                    >
                      <button type="button" onClick={() => handleSelectConversation(c.id)} aria-current={activeConvId === c.id ? 'true' : undefined} className="min-w-0 flex-1 cursor-pointer text-left focus-visible:rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-academic">
                        <span className="block truncate font-semibold">{c.title || 'Untitled conversation'}</span>
                        {c.updated_at && <span className="mt-1 block text-[10px] font-normal text-muted">{new Date(c.updated_at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteConversation(c.id, e)}
                        className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 text-muted hover:text-danger dark:text-[#A8B8AE] dark:hover:text-[#F19A9A] transition-opacity p-1 focus-visible:opacity-100"
                        title="Delete chat" aria-label={`Delete ${c.title || 'conversation'}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

          </aside>
          </div>
        </div>
      )}
    </div>
  );
}
