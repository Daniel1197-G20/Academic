/**
 * src/components/chat/StudoraChat.jsx
 *
 * Studora × GetStream Chat — Native React UI Integration
 *
 * ARCHITECTURE MANDATES:
 * - GetStream Chat is the source of truth for messaging, channel state, real-time events,
 *   typing indicators, unread counts, attachments, reactions, threads, and presence.
 * - Official stream-chat-react components (Chat, Channel, Window, MessageList,
 *   MessageComposer, TypingIndicator, Thread) are composed as the messaging foundation.
 * - Supabase is the authority for authentication, user profiles, directory search,
 *   and application permissions. No auth or profile logic is duplicated here.
 * - GetStream Video is kept strictly separate via StudoraCallModal.
 * - Stream API secrets are never exposed to the client.
 * - Server-side token generation is preserved exactly as-is.
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  MessageSquare,
  RefreshCw,
  Search,
  ArrowLeft,
  ArrowUpRight,
  User,
  AlertCircle,
  WifiOff,
  Wifi,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  Video,
  Clock3,
  Plus,
  X,
  Users,
  Loader2,
  Edit3,
  Bell,
  BellOff,
} from 'lucide-react';

// Official GetStream Chat React SDK — v14 components
import {
  Chat,
  Channel,
  Window,
  MessageList,
  MessageComposer,
  TypingIndicator,
  Thread,
  useChannelStateContext,
} from 'stream-chat-react';
import 'stream-chat-react/dist/css/index.css';

// Studora × Stream theme override — applied on top of Stream's base CSS
import '../../styles/stream-studora.css';

// Internal Studora services
import {
  connectStreamUser,
  disconnectStreamUser,
  getStreamClient,
  getStreamVideoClient,
  logStreamCallDiagnostic,
} from '../../lib/stream/client';
import { isStreamConfigured } from '../../config/clientConfig';
import { supabase } from '../../lib/supabase/client';
import { loadNotificationSettings } from '../../lib/notifications/userSettings';
import { api } from '../../services/api/client';
import { getCallRecordDetails, recordStreamCallOutcome } from '../../lib/stream/callHistory';
import { Avatar, Badge, Button } from '../ui';
import { rankUserSearchResults } from '../../lib/search/userSearchEngine';
import { StudoraCallModal } from './StudoraCallModal';
import { StreamVideo } from '@stream-io/video-react-sdk';

// ─── Relative Time Formatter ──────────────────────────────────────────────────
function formatRelativeTime(date) {
  if (!date) return '';
  const now = Date.now();
  const ts = typeof date === 'string' ? new Date(date).getTime() : date.getTime?.() ?? date;
  const diffMs = now - ts;
  const diffMin = Math.floor(diffMs / 60000);
  const diffHr = Math.floor(diffMs / 3600000);

  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffMs / 86400000);
  if (diffDay === 1) return 'yesterday';
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function CallsDashboard({ calls, loading, error, currentUserId, onRefresh, onCallBack, onOpenMessages }) {
  const [filter, setFilter] = useState('all');
  const filteredCalls = filter === 'missed'
    ? calls.filter((call) => getCallRecordDetails(call, currentUserId).wasMissed)
    : calls;

  return (
    <section className="studora-calls-page" aria-labelledby="calls-heading">
      <header className="studora-calls-heading">
        <div>
          <p className="studora-eyebrow">YOUR COMMUNICATION</p>
          <h1 id="calls-heading">Calls</h1>
          <p>Voice and video activity from your Stream conversations.</p>
        </div>
        <button type="button" onClick={onRefresh} disabled={loading} className="studora-icon-button" aria-label="Refresh call history">
          <RefreshCw className={loading ? 'animate-spin' : ''} size={18} />
        </button>
      </header>

      <div className="studora-call-filters" role="tablist" aria-label="Call history filters">
        {[
          { id: 'all', label: 'All calls' },
          { id: 'missed', label: 'Missed' },
        ].map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={filter === item.id}
            className={filter === item.id ? 'is-selected' : ''} onClick={() => setFilter(item.id)}>
            {item.label}
          </button>
        ))}
      </div>

      <div className="studora-call-history" aria-live="polite">
        {loading ? (
          <div className="studora-call-empty"><Loader2 className="animate-spin" size={22} /><span>Loading call history…</span></div>
        ) : error ? (
          <div className="studora-call-empty is-error"><AlertCircle size={22} /><span>{error}</span><button type="button" onClick={onRefresh}>Try again</button></div>
        ) : filteredCalls.length === 0 ? (
          <div className="studora-call-empty">
            <span className="studora-call-empty-icon"><PhoneCall size={22} /></span>
            <strong>{filter === 'missed' ? 'No missed calls' : 'No calls yet'}</strong>
            <span>{filter === 'missed' ? 'Missed calls from Stream will appear here.' : 'Calls you place or receive through Studora will appear here.'}</span>
            {filter === 'all' && <button type="button" onClick={onOpenMessages}>Start from a conversation <ArrowUpRight size={15} /></button>}
          </div>
        ) : (
          filteredCalls.map((call) => {
            const details = getCallRecordDetails(call, currentUserId);
            const Icon = details.isOutgoing ? PhoneOutgoing : details.wasMissed ? PhoneMissed : PhoneIncoming;
            const name = details.participant?.name || 'Studora participant';
            const callDate = details.createdAt ? new Date(details.createdAt) : null;
            const dateLabel = callDate && !Number.isNaN(callDate.getTime())
              ? `${callDate.toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${callDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
              : 'Recent call';
            return (
              <article className="studora-call-row" key={call.cid || call.id}>
                <Avatar name={name} src={details.participant?.image || null} size="lg" />
                <div className="studora-call-row-main">
                  <strong>{name}</strong>
                  <div className="studora-call-row-meta">
                    <span className={`studora-call-direction ${details.wasMissed ? 'is-missed' : ''}`}><Icon size={14} />{details.isOutgoing ? 'Outgoing' : 'Incoming'} · {details.callType === 'audio' ? 'Voice' : 'Video'}</span>
                    <span>{dateLabel}</span>
                    {details.duration && <span><Clock3 size={13} />{details.duration}</span>}
                  </div>
                </div>
                <span className={`studora-call-status is-${details.statusClass}`}>{details.status}</span>
                <button type="button" className="studora-call-back" onClick={() => onCallBack(call, details)} disabled={!details.channelId} aria-label={`Call ${name} back`} title={details.channelId ? 'Call back' : 'This call has no linked conversation'}>
                  <Phone size={17} /><span>Call back</span>
                </button>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}

// ─── Studora Conversation Header ─────────────────────────────────────────────
/**
 * Custom header rendered above Stream's Window.
 * Provides: avatar, participant name, presence, session badge, call controls,
 * and mobile back navigation. All channel state consumed from Stream's context.
 */
function StudoraConversationHeader({
  currentUserId,
  onBack,
  onVoiceCall,
  onVideoCall,
  startingCall,
}) {
  const { channel } = useChannelStateContext('StudoraConversationHeader');
  const [muted, setMuted] = useState(() => channel?.muteStatus?.().muted === true);
  const [muteUpdating, setMuteUpdating] = useState(false);

  useEffect(() => {
    let active = true;
    setMuteUpdating(true);
    loadNotificationSettings(currentUserId)
      .then(async ({ data, error }) => {
        if (!active) return;
        if (error) {
          console.warn('[chat] Could not load muted channel preferences:', error.message);
          setMuted(channel?.muteStatus?.().muted === true);
          return;
        }
        const persistedMuted = !error && data?.muted_notification_channel_ids?.includes(channel?.id);
        const streamMuted = channel?.muteStatus?.().muted === true;
        if (persistedMuted && !streamMuted) await channel?.mute().catch(() => {});
        if (!persistedMuted && streamMuted) await channel?.unmute().catch(() => {});
        if (active) setMuted(Boolean(persistedMuted));
      })
      .catch((error) => {
        if (!active) return;
        console.warn('[chat] Could not load muted channel preferences:', error?.message || error);
        setMuted(channel?.muteStatus?.().muted === true);
      })
      .finally(() => { if (active) setMuteUpdating(false); });
    return () => { active = false; };
  }, [channel, currentUserId]);

  const toggleConversationMute = async () => {
    if (!channel || muteUpdating) return;
    setMuteUpdating(true);
    try {
      const nextMuted = !muted;
      if (nextMuted) await channel.mute();
      else await channel.unmute();
      const { data: settings, error: settingsError } = await loadNotificationSettings(currentUserId);
      if (settingsError) throw settingsError;
      const current = new Set(settings?.muted_notification_channel_ids || []);
      if (nextMuted) current.add(channel.id);
      else current.delete(channel.id);
      const { error: persistError } = await supabase.from('user_settings').upsert({
        user_id: currentUserId,
        muted_notification_channel_ids: [...current],
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });
      if (persistError) {
        if (nextMuted) await channel.unmute().catch(() => {});
        else await channel.mute().catch(() => {});
        throw persistError;
      }
      setMuted(nextMuted);
      const mutedChannelIds = [...current];
      window.dispatchEvent(new CustomEvent('studora:muted-channel-settings', { detail: mutedChannelIds }));
    } catch (error) {
      console.warn('[chat] Could not update conversation mute:', error?.message);
    } finally {
      setMuteUpdating(false);
    }
  };

  const getOtherParticipant = () => {
    if (!channel?.state?.members) return null;
    const members = Object.values(channel.state.members);
    const other = members.find((m) => m.user?.id !== currentUserId);
    return other?.user || null;
  };

  const other = getOtherParticipant();
  const isOnline = other?.online === true;
  const isBookingChannel = !!channel?.data?.booking_id;
  const subject = channel?.data?.subject;
  const displayName = other?.name || channel?.data?.name || 'Studora Chat';

  return (
    <div className="studora-conversation-header">
      <div className="flex items-center gap-3 min-w-0">
        {/* Mobile Back Button */}
        <button
          type="button"
          onClick={onBack}
          className="studora-icon-button md:hidden"
          aria-label="Back to conversations"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        {/* Participant info */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative shrink-0">
            <Avatar
              name={displayName}
              src={other?.image || null}
              size="lg"
            />
            {isOnline && (
              <span
                className="absolute bottom-0 right-0 w-3 h-3 bg-emerald-500 rounded-full border-2 border-white dark:border-navy-900 shadow-sm"
                title="Online"
              />
            )}
          </div>

          <div className="min-w-0">
            <h3 className="text-sm font-bold text-ink dark:text-white truncate leading-tight">
              {displayName}
            </h3>
            <p className="studora-participant-subtitle">
              {subject
                ? `Subject: ${subject}`
                : isOnline
                  ? 'Online'
                  : 'Private conversation'}
            </p>
          </div>
        </div>
      </div>

      {/* Call Controls */}
      <div className="flex items-center gap-1 shrink-0">
        {isBookingChannel && (
          <Badge variant="academic" size="sm" className="mr-2 hidden sm:flex">
            Tutoring
          </Badge>
        )}
        <button
          type="button"
          onClick={toggleConversationMute}
          disabled={muteUpdating}
          className="studora-header-call-button"
          title={muted ? 'Unmute message sounds for this conversation' : 'Mute message sounds for this conversation'}
          aria-label={muted ? 'Unmute conversation notifications' : 'Mute conversation notifications'}
          aria-pressed={muted}
        >
          {muted ? <BellOff className="w-[17px] h-[17px]" /> : <Bell className="w-[17px] h-[17px]" />}
        </button>
        <button
          type="button"
          onClick={onVoiceCall}
          disabled={startingCall}
          className="studora-header-call-button"
          title="Start voice call (Stream Video)"
          aria-label="Start voice call"
        >
          <Phone className="w-[17px] h-[17px]" />
        </button>

        <button
          type="button"
          onClick={onVideoCall}
          disabled={startingCall}
          className="studora-header-call-button is-video"
          title={
            isBookingChannel
              ? 'Join Live Video Tutoring Room'
              : 'Start video call (Stream Video)'
          }
          aria-label="Start video call"
        >
          <Video className="w-[17px] h-[17px]" />
        </button>
      </div>
    </div>
  );
}

// ─── Main StudoraChat Component ───────────────────────────────────────────────

export function StudoraChat({
  currentUser,
  userProfile,
  initialChannelId = null,
  initialRecipientId = null,
  initialView = 'messages',
  showToast,
  onNavigate,
}) {
  const [activeView, setActiveView] = useState(initialView);
  const [chatClient, setChatClient] = useState(null);
  const [channels, setChannels] = useState([]);
  const [activeChannel, setActiveChannel] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isMobileThreadOpen, setIsMobileThreadOpen] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState(() => (navigator.onLine ? 'online' : 'offline'));
  const [callHistory, setCallHistory] = useState([]);
  const [callHistoryLoading, setCallHistoryLoading] = useState(false);
  const [callHistoryError, setCallHistoryError] = useState('');

  // Find People (directory) — shown via modal/overlay triggered from sidebar header
  const [showFindPeople, setShowFindPeople] = useState(false);
  const [directorySearchQuery, setDirectorySearchQuery] = useState('');
  const [directoryResults, setDirectoryResults] = useState([]);
  const [loadingDirectory, setLoadingDirectory] = useState(false);
  const [directoryError, setDirectoryError] = useState(null);

  // New Chat modal & floating action menu
  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [showNewActionMenu, setShowNewActionMenu] = useState(false);

  useEffect(() => {
    if (!showNewActionMenu) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setShowNewActionMenu(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showNewActionMenu]);
  const [modalSearchQuery, setModalSearchQuery] = useState('');
  const [modalUsers, setModalUsers] = useState([]);
  const [loadingModalUsers, setLoadingModalUsers] = useState(false);
  const [connectingUserId, setConnectingUserId] = useState(null);
  const [groupSelectionMode, setGroupSelectionMode] = useState(false);
  const [selectedGroupStudentIds, setSelectedGroupStudentIds] = useState([]);
  const [creatingClassroom, setCreatingClassroom] = useState(false);

  // Stream Video call state
  const [activeCall, setActiveCall] = useState(null);
  const [activeCallType, setActiveCallType] = useState('video');
  const [activeCallRecipientName, setActiveCallRecipientName] = useState('Participant');
  const [activeCallRecipientImage, setActiveCallRecipientImage] = useState(null);
  const [showCallModal, setShowCallModal] = useState(false);
  const [startingCall, setStartingCall] = useState(false);
  const [streamVideoClient, setStreamVideoClient] = useState(null);

  // Determine dark mode from document class
  const [isDark, setIsDark] = useState(() =>
    document.documentElement.classList.contains('dark')
  );

  const searchDebounceRef = useRef(null);
  const currentUserId = userProfile?.id || currentUser?.id || currentUser?.uid;
  const isTutor = String(userProfile?.role || currentUser?.role || '').toLowerCase() === 'tutor';

  useEffect(() => { setActiveView(initialView); }, [initialView]);

  useEffect(() => {
    const activeChannelId = activeChannel?.id || null;
    window.dispatchEvent(new CustomEvent('studora:active-chat-channel', {
      detail: { channelId: activeChannelId, isViewingMessages: activeView === 'messages' && Boolean(activeChannelId) }
    }));
    return () => {
      window.dispatchEvent(new CustomEvent('studora:active-chat-channel', {
        detail: { channelId: null, isViewingMessages: false }
      }));
    };
  }, [activeChannel?.id, activeView]);

  useEffect(() => {
    const updateNetwork = () => setConnectionStatus(navigator.onLine ? 'online' : 'offline');
    window.addEventListener('online', updateNetwork);
    window.addEventListener('offline', updateNetwork);
    return () => {
      window.removeEventListener('online', updateNetwork);
      window.removeEventListener('offline', updateNetwork);
    };
  }, []);

  // Observe dark-mode class changes on the html element
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setIsDark(document.documentElement.classList.contains('dark'));
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, []);

  // ── 1. Connect to Stream Chat ─────────────────────────────────────────────
  const initChat = useCallback(async () => {
    if (!currentUserId) return;
    setLoading(true);
    setError(null);

    let timeoutId;
    try {
      if (!isStreamConfigured()) {
        setError('GetStream Chat service is not configured on this environment.');
        setLoading(false);
        return;
      }

      // 15-second connection watchdog timeout to prevent infinite hanging
      const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error('Connection timed out. Please check your network or try reconnecting.'));
        }, 15000);
      });

      const connectPromise = (async () => {
        const { client, userId } = await connectStreamUser({
          name: userProfile?.full_name || currentUser?.displayName || 'Student',
          image: userProfile?.avatar_url || null,
        });

        setChatClient(client);

        const filter = {
          type: 'messaging',
          members: { $in: [userId] },
        };
        const sort = [{ last_message_at: -1 }, { updated_at: -1 }];

        const userChannels = await client.queryChannels(filter, sort, {
          watch: true,
          state: true,
          presence: true,
        });

        // Video stays connected while chat is open so this account can receive rings.
        try {
          const videoClient = await getStreamVideoClient({
            id: userId,
            name: userProfile?.full_name || currentUser?.displayName || 'Studora User',
            image: userProfile?.avatar_url || currentUser?.photoURL || '',
          });
          if (videoClient) setStreamVideoClient(videoClient);
        } catch (videoError) {
          console.warn('[chat] Stream Video unavailable; messaging remains connected:', videoError.message);
        }

        return { client, userChannels };
      })();

      const { client, userChannels } = await Promise.race([connectPromise, timeoutPromise]);
      clearTimeout(timeoutId);

      setChannels(userChannels);

      if (initialChannelId) {
        const found = userChannels.find((c) => c.id === initialChannelId);
        if (found) {
          setActiveChannel(found);
          setIsMobileThreadOpen(true);
        } else {
          try {
          // ASVS V4.1 (Generic Web Service Security): resolve deep links through a membership-scoped channel query.
          const matches = await client.queryChannels({
              type: 'messaging',
              id: { $eq: initialChannelId },
              members: { $in: [currentUserId] },
            }, [], { watch: true, state: true, presence: true, limit: 1 });
            const authorizedChannel = matches[0];
            if (authorizedChannel) {
              setChannels((prev) => [authorizedChannel, ...prev.filter((c) => c.id !== authorizedChannel.id)]);
              setActiveChannel(authorizedChannel);
              setIsMobileThreadOpen(true);
            }
          } catch (e) {
            console.warn('[chat] Could not load authorized initial channel:', e.message);
          }
        }
      } else if (initialRecipientId) {
        const existing = userChannels.find((ch) => {
          const members = Object.values(ch.state?.members || {});
          return members.length === 2 && members.some((m) => m.user?.id === currentUserId) && members.some((m) => m.user?.id === initialRecipientId);
        });
        if (existing) {
          setActiveChannel(existing);
          setIsMobileThreadOpen(true);
        }
      } else if (userChannels.length > 0) {
        setActiveChannel(userChannels[0]);
      }
    } catch (err) {
      if (timeoutId) clearTimeout(timeoutId);
      console.error('[chat] Initialization error:', err);
      setError(err.message || 'Failed to initialize chat connection.');
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      setLoading(false);
    }
  }, [currentUserId, userProfile, currentUser, initialChannelId, initialRecipientId]);

  useEffect(() => {
    initChat();
  }, [initChat]);

  // ── 2. Listen to new channels appearing in real-time ──────────────────────
  useEffect(() => {
    if (!chatClient) return;

    const handleChannelVisible = (event) => {
      if (!event.channel) return;
      setChannels((prev) => {
        if (prev.some((c) => c.id === event.channel.id)) return prev;
        return [event.channel, ...prev];
      });
    };

    const handleMessageNew = (event) => {
      // Re-sort channels when a new message comes in so latest rises to top
      setChannels((prev) => {
        const updated = [...prev];
        const idx = updated.findIndex((c) => c.id === event.channel_id);
        if (idx > 0) {
          const [moved] = updated.splice(idx, 1);
          updated.unshift(moved);
        }
        return updated;
      });
    };

    const sub1 = chatClient.on('channel.visible', handleChannelVisible);
    const sub2 = chatClient.on('message.new', handleMessageNew);

    return () => {
      sub1?.unsubscribe?.();
      sub2?.unsubscribe?.();
    };
  }, [chatClient]);

  useEffect(() => {
    if (!chatClient) return undefined;
    const subscription = chatClient.on('connection.changed', (event) => {
      setConnectionStatus(!navigator.onLine ? 'offline' : event.online ? 'online' : 'reconnecting');
    });
    return () => subscription?.unsubscribe?.();
  }, [chatClient]);

  const loadCallHistory = useCallback(async () => {
    if (!currentUserId) return;
    if (!streamVideoClient) {
      setCallHistory([]);
      setCallHistoryError('Stream Video is unavailable. Reconnect to load call history.');
      return;
    }
    setCallHistoryLoading(true);
    setCallHistoryError('');
    try {
      const response = await streamVideoClient.queryCalls({
        filter_conditions: {
          $or: [
            { created_by_user_id: currentUserId },
            { members: { $in: [currentUserId] } },
          ],
        },
        sort: [{ field: 'created_at', direction: -1 }],
        limit: 50,
      });
      setCallHistory(response.calls || []);
    } catch (err) {
      console.error('[chat] Call history query failed:', err);
      setCallHistoryError('Call history could not be loaded. Check your connection and retry.');
    } finally {
      setCallHistoryLoading(false);
    }
  }, [streamVideoClient, currentUserId]);

  useEffect(() => {
    if (activeView === 'calls') loadCallHistory();
  }, [activeView, streamVideoClient, loadCallHistory]);

  useEffect(() => {
    if (activeView !== 'calls' || !streamVideoClient) return undefined;
    let refreshTimer = null;
    const refreshFromStreamEvent = (event) => {
      if (!event?.call_cid && !event?.call?.cid) return;
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => loadCallHistory(), 250);
    };
    const eventTypes = [
      'call.ring',
      'call.accepted',
      'call.rejected',
      'call.missed',
      'call.ended',
      'call.session_started',
      'call.session_participant_joined',
      'call.session_participant_left',
      'call.session_ended',
      'call.updated',
    ];
    const subscriptions = eventTypes.map((eventType) => streamVideoClient.on(eventType, refreshFromStreamEvent));
    return () => {
      window.clearTimeout(refreshTimer);
      subscriptions.forEach((unsubscribe) => unsubscribe?.());
    };
  }, [activeView, streamVideoClient, loadCallHistory]);

  // ── 3. Helper: other participant ──────────────────────────────────────────
  const getOtherParticipant = useCallback(
    (channel) => {
      if (!channel?.state?.members) return null;
      const members = Object.values(channel.state.members);
      const other = members.find((m) => m.user?.id !== currentUserId);
      return other?.user || null;
    },
    [currentUserId]
  );

  // ── 4. Filtered conversation list ─────────────────────────────────────────
  const filteredChannels = useMemo(() => {
    if (!searchQuery.trim()) return channels;
    const q = searchQuery.toLowerCase();
    return channels.filter((ch) => {
      const other = getOtherParticipant(ch);
      const name = other?.name || ch.data?.name || '';
      const lastMsg = ch.state?.messages?.[ch.state.messages.length - 1]?.text || '';
      return name.toLowerCase().includes(q) || lastMsg.toLowerCase().includes(q);
    });
  }, [channels, searchQuery, getOtherParticipant]);

  // ── 5. Supabase user directory search ─────────────────────────────────────
  const searchUsersInDatabase = useCallback(
    async (searchTerm = '') => {
      // ASVS V1.2/V2.2: constrain search input before interpolating it into PostgREST's filter grammar.
      const normalizedQuery = (searchTerm || '').trim().replace(/[^\p{L}\p{N}\s]/gu, '').slice(0, 80);
      if (normalizedQuery.length < 2) {
        setLoadingDirectory(false);
        setDirectoryError(null);
        return [];
      }

      setLoadingDirectory(true);
      setDirectoryError(null);

      try {
        const filter = `full_name.ilike.%${normalizedQuery}%,department.ilike.%${normalizedQuery}%,institution.ilike.%${normalizedQuery}%`;
        const { data, error: err } = await supabase
          .from('profiles')
          .select('id, full_name, avatar_url, institution, department, academic_level, role, is_public')
          .eq('is_public', true)
          .neq('id', currentUserId)
          .or(filter)
          .limit(50);

        if (err) throw err;

        const ranked = rankUserSearchResults(data || [], normalizedQuery, 25);
        return ranked;
      } catch (err) {
        console.warn('[chat] User directory search error:', err.message);
        setDirectoryError(err.message || 'Failed to search users.');
        return [];
      } finally {
        setLoadingDirectory(false);
      }
    },
    [currentUserId]
  );

  // Debounced directory search (for Find People panel)
  useEffect(() => {
    if (!showFindPeople) return;

    const trimmed = (directorySearchQuery || '').trim();
    if (trimmed.length < 2) {
      setDirectoryResults([]);
      setLoadingDirectory(false);
      setDirectoryError(null);
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      return;
    }

    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(async () => {
      const results = await searchUsersInDatabase(directorySearchQuery);
      setDirectoryResults(results);
    }, 250);

    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, [directorySearchQuery, showFindPeople, searchUsersInDatabase]);

  // Modal search
  useEffect(() => {
    if (!showNewChatModal) {
      setModalUsers([]);
      setLoadingModalUsers(false);
      return;
    }

    const trimmed = (modalSearchQuery || '').trim();
    if (trimmed.length < 2) {
      setModalUsers([]);
      setLoadingModalUsers(false);
      return;
    }

    let isCancelled = false;
    setLoadingModalUsers(true);

    const timer = setTimeout(async () => {
      const results = await searchUsersInDatabase(modalSearchQuery);
      if (!isCancelled) {
        setModalUsers(results);
        setLoadingModalUsers(false);
      }
    }, 250);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [showNewChatModal, modalSearchQuery, searchUsersInDatabase]);

  // ── 6. Open or create conversation ────────────────────────────────────────
  const handleOpenOrCreateConversation = async (targetUser) => {
    if (!targetUser?.id) return;

    if (targetUser.id === currentUserId) {
      showToast?.({
        type: 'error',
        title: 'Action Not Allowed',
        message: 'You cannot start a private conversation with yourself.',
      });
      return;
    }

    setConnectingUserId(targetUser.id);

    try {
      const existingChannel = channels.find((ch) => {
        const members = Object.values(ch.state?.members || {});
        return members.length === 2 && members.some((m) => m.user?.id === currentUserId) && members.some((m) => m.user?.id === targetUser.id);
      });

      if (existingChannel) {
        setActiveChannel(existingChannel);
        setIsMobileThreadOpen(true);
        setShowNewChatModal(false);
        setShowFindPeople(false);
        return;
      }

      const res = await api.getOrCreateStreamConversation({
        recipientId: targetUser.id,
        channelName: targetUser.full_name,
      });

      if (!res?.channelId) {
        throw new Error('Failed to retrieve channel identifier from server.');
      }

      if (chatClient) {
        const ch = chatClient.channel('messaging', res.channelId);
        await ch.watch({ presence: true });

        setChannels((prev) => {
          if (prev.some((c) => c.id === ch.id)) return prev;
          return [ch, ...prev];
        });
        setActiveChannel(ch);
        setIsMobileThreadOpen(true);
      }

      setShowNewChatModal(false);
      setShowFindPeople(false);
      showToast?.({
        type: 'success',
        title: 'Chat Ready',
        message: `Connected with ${targetUser.full_name}. You can send a message now.`,
      });
    } catch (err) {
      console.error('[chat] Failed to connect conversation:', err);
      showToast?.({
        type: 'error',
        title: 'Conversation Failed',
        message: err.message || 'Could not connect with selected user.',
      });
    } finally {
      setConnectingUserId(null);
    }
  };

  const toggleGroupStudent = (student) => {
    if (String(student?.role || '').toLowerCase() !== 'student') return;
    setSelectedGroupStudentIds((previous) => previous.includes(student.id)
      ? previous.filter((id) => id !== student.id)
      : previous.length < 8 ? [...previous, student.id] : previous);
  };

  const createBookedClassroom = async () => {
    if (selectedGroupStudentIds.length < 2) return;
    setCreatingClassroom(true);
    try {
      const result = await api.createBookedClassroomConversation(selectedGroupStudentIds);
      const channel = chatClient.channel('messaging', result.channelId);
      await channel.watch({ presence: true });
      setChannels((previous) => [channel, ...previous.filter((item) => item.id !== channel.id)]);
      setActiveChannel(channel);
      setIsMobileThreadOpen(true);
      setShowNewChatModal(false);
      setShowFindPeople(false);
      setGroupSelectionMode(false);
      setSelectedGroupStudentIds([]);
      showToast?.({ type: 'success', title: 'Group class ready', message: 'Paid, confirmed students were added. Start a video call to ring the class.' });
    } catch (classError) {
      console.error('[chat] Could not create booked group class:', classError);
      showToast?.({ type: 'error', title: 'Group class unavailable', message: classError.message || 'Could not verify the selected students’ bookings.' });
    } finally {
      setCreatingClassroom(false);
    }
  };

  // ── 7. Call handlers ───────────────────────────────────────────────────────
  const startStreamCall = async (type = 'video', channelToCall = activeChannel) => {
    if (!channelToCall) {
      showToast?.({
        type: 'warning',
        title: 'No Conversation Selected',
        message: 'Please select a conversation before initiating a call.',
      });
      return;
    }

    if (startingCall) return;
    setStartingCall(true);

    const other = getOtherParticipant(channelToCall);
    const targetUserId = other?.id;
    let callMemberIds = [...new Set(Object.values(channelToCall.state?.members || {})
      .map((member) => member.user?.id)
      .filter(Boolean))];
    let recipientDisplayName = other?.name || channelToCall.data?.name || 'Participant';

    if (!targetUserId) {
      showToast?.({
        type: 'error',
        title: 'Call Failed',
        message: 'Could not determine recipient participant for this call.',
      });
      setStartingCall(false);
      return;
    }

    let call;
    let callId = null;
    try {
      const classroomBookingIds = channelToCall.data?.classroom_booking_ids?.length
        ? [...new Set(channelToCall.data.classroom_booking_ids)]
        : channelToCall.data?.booking_id ? [channelToCall.data.booking_id] : [];
      if (classroomBookingIds.length) {
        // A paid individual booking grants its own session access, independent of plan entitlements.
        const { data: bookings, error: bookingError } = await supabase
          .from('tutor_bookings')
          .select('id, student_id, tutor_id, status, payment_status, scheduled_at, session_started_at')
          .in('id', classroomBookingIds);
        if (bookingError) throw new Error('Unable to verify this tutoring booking. Please try again later.');
        const bookingRows = bookings || [];
        const tutorId = bookingRows[0]?.tutor_id;
        const isPaidAndStarted = bookingRows.length === classroomBookingIds.length
          && bookingRows.every((booking) => booking.status === 'confirmed'
            && booking.payment_status === 'paid'
            && booking.tutor_id === tutorId
            && booking.session_started_at
            && booking.scheduled_at
            && new Date(booking.scheduled_at).getTime() <= Date.now());
        const isParticipant = bookingRows.some((booking) => booking.student_id === currentUserId || booking.tutor_id === currentUserId);
        if (!isPaidAndStarted || !isParticipant || (classroomBookingIds.length > 1 && tutorId !== currentUserId)) {
          throw new Error('This tutoring call is available after the paid session has been started at its scheduled time.');
        }
        const expectedMembers = [...new Set([tutorId, ...bookingRows.map((booking) => booking.student_id)])];
        if (expectedMembers.some((memberId) => !callMemberIds.includes(memberId)) || callMemberIds.some((memberId) => !expectedMembers.includes(memberId))) {
          throw new Error('This class channel does not match its verified booking participants.');
        }
        callMemberIds = expectedMembers;
      }

      if (!callMemberIds.includes(currentUserId) || callMemberIds.length < 2) {
        throw new Error('This conversation does not have an eligible call participant.');
      }
      if (!classroomBookingIds.length && callMemberIds.length > 2) {
        recipientDisplayName = channelToCall.data?.name || `${callMemberIds.length - 1} participants`;
      }

      const videoClient = await getStreamVideoClient({
        id: currentUserId,
        name: userProfile?.full_name || currentUser?.displayName || 'Studora User',
        image: userProfile?.avatar_url || currentUser?.photoURL || '',
      });

      if (!videoClient) {
        throw new Error('Could not establish Stream Video connection.');
      }

      setStreamVideoClient(videoClient);

      const uniqueCallId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      // Keep the random portion at the front of the bounded ID so long
      // conversation identifiers can never truncate uniqueness away.
      callId = `call-${uniqueCallId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);

      logStreamCallDiagnostic('outgoing-call-request', {
        callerId: currentUserId,
        recipientId: targetUserId,
        callId,
        callType: type,
      });
      call = videoClient.call('default', callId);
      const invitation = await call.getOrCreate({
        ring: true,
        video: type === 'video',
        data: {
          members: callMemberIds.map((user_id) => ({ user_id, role: 'call_member' })),
          custom: {
            channelId: channelToCall.id,
            bookingId: classroomBookingIds.length === 1 ? classroomBookingIds[0] : null,
            bookingIds: classroomBookingIds,
            classroomId: classroomBookingIds.length ? channelToCall.id : null,
            participantCount: callMemberIds.length,
            callType: type,
            startedBy: currentUserId,
            initiatedAt: new Date().toISOString(),
          },
        },
      });
      logStreamCallDiagnostic('invitation-created', {
        callerId: currentUserId,
        recipientId: targetUserId,
        callId,
        callType: type,
        created: Boolean(invitation.created),
        callCid: invitation.call?.cid,
      });

      // Stream's ring flow joins the caller when the first callee accepts.
      // Joining here would create an unnecessary local session before answer.
      if (type === 'audio' && call.camera) await call.camera.disable();

      setActiveCall(call);
      setActiveCallType(type);
      setActiveCallRecipientName(recipientDisplayName);
      setActiveCallRecipientImage(other?.image || null);
      setShowCallModal(true);

      showToast?.({
        type: 'success',
        title: `${type === 'video' ? 'Video' : 'Voice'} Call Initiated`,
        message: `Connecting to ${recipientDisplayName}…`,
      });
    } catch (callErr) {
      logStreamCallDiagnostic('invitation-created', {
        callerId: currentUserId,
        recipientId: targetUserId,
        callId,
        callType: type,
        result: 'failed',
      });
      console.error('[StudoraChat] Failed to initiate call:', callErr);
      if (call) {
        await recordStreamCallOutcome(call, 'failed', currentUserId, { failureStage: 'initiation' });
        try { await call.leave({ reject: true, reason: 'cancel' }); }
        catch (endError) { console.warn('[chat] Could not cancel failed call invitation:', endError); }
      }
      showToast?.({
        type: 'error',
        title: 'Call Error',
        message: callErr.message || 'Unable to start call. Please verify device permissions.',
      });
    } finally {
      setStartingCall(false);
    }
  };

  const handleCallBack = async (_callRecord, details) => {
    if (!chatClient || !details?.channelId) return;
    try {
      const matches = await chatClient.queryChannels({
        type: 'messaging',
        id: { $eq: details.channelId },
        members: { $in: [currentUserId] },
      }, [], { watch: true, state: true, presence: true, limit: 1 });
      const channel = matches[0];
      if (!channel) throw new Error('The original conversation is no longer available to this account.');
      setChannels((previous) => [channel, ...previous.filter((item) => item.id !== channel.id)]);
      setActiveChannel(channel);
      setIsMobileThreadOpen(true);
      await startStreamCall(details.callType === 'audio' ? 'audio' : 'video', channel);
    } catch (err) {
      showToast?.({ type: 'error', title: 'Call back unavailable', message: err.message || 'Could not reopen the conversation for this call.' });
    }
  };

  const handleVoiceCallClick = () => startStreamCall('audio');

  const handleVideoCallClick = () => startStreamCall('video');

  const handleCallModalClose = () => {
    setShowCallModal(false);
    setActiveCall(null);
    window.setTimeout(loadCallHistory, 700);
  };

  // ── 8. Loading state ───────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="studora-chat-loading" role="status" aria-live="polite">
        <div className="studora-chat-loading-sidebar"><span /><span /><span /><span /></div>
        <div className="studora-chat-loading-main"><Loader2 className="animate-spin" size={24} /><strong>Connecting your messages</strong><span>Securely opening your conversations…</span></div>
      </div>
    );
  }

  // ── 9. Error state ─────────────────────────────────────────────────────────
  if (error) {
    return (
      <div className="studora-chat-error" role="alert">
        <span className="studora-chat-error-icon"><WifiOff size={23} /></span>
        <h2>Messages can’t connect right now</h2>
        <p>{error}</p>
        <div className="studora-chat-error-actions">
          <Button variant="academic" size="sm" icon={RefreshCw} onClick={initChat}>Retry connection</Button>
          {onNavigate && <Button variant="ghost" size="sm" onClick={() => onNavigate('dashboard')}>Back to overview</Button>}
        </div>
      </div>
    );
  }

  // ── 10. Main Render ────────────────────────────────────────────────────────
  const chatView = (
    <Chat
      client={chatClient}
      theme={isDark ? 'str-chat__theme-dark' : 'str-chat__theme-light'}
    >
      <div className="studora-communications">
        <header className="studora-communications-toolbar">
          <div className="studora-communications-title">
            <p className="studora-eyebrow">SABIHUB CHAT</p>
            <h1>{activeView === 'calls' ? 'Calls' : 'Messages'}</h1>
          </div>
          <nav className="studora-communications-tabs" aria-label="Messages and calls">
            <button type="button" aria-current={activeView === 'messages' ? 'page' : undefined}
              className={activeView === 'messages' ? 'is-active' : ''}
              onClick={() => { setActiveView('messages'); onNavigate?.('messages'); }}>
              <MessageSquare size={16} /> Messages
            </button>
            <button type="button" aria-current={activeView === 'calls' ? 'page' : undefined}
              className={activeView === 'calls' ? 'is-active' : ''}
              onClick={() => { setActiveView('calls'); onNavigate?.('calls'); }}>
              <PhoneCall size={16} /> Calls
            </button>
          </nav>
          <div className={`studora-connection-status is-${connectionStatus}`} role="status" aria-live="polite">
            {connectionStatus === 'online' ? <Wifi size={14} /> : <WifiOff size={14} />}
            <span>{connectionStatus === 'online' ? 'Connected' : connectionStatus === 'offline' ? 'Offline' : 'Reconnecting'}</span>
          </div>
        </header>

        {/* Stream remains the source of truth for messages, typing, receipts and attachments. */}
        <div className={`studora-messages-shell ${activeView === 'calls' ? 'is-hidden' : ''}`}>

        {/* ── LEFT: Conversation Sidebar ──────────────────────────────────── */}
        <div
          className={`studora-conversation-sidebar ${isMobileThreadOpen ? 'is-mobile-hidden' : ''}`}
        >
          {/* Sidebar Header */}
          <div className="studora-conversation-sidebar-header relative">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-lg font-bold text-ink dark:text-white tracking-tight">Sabihub Chat</h2>
                <p className="mt-0.5 text-xs text-muted dark:text-navy-400">Your conversations</p>
              </div>

              <div className="flex items-center gap-1.5 relative">
                <button
                  type="button"
                  onClick={() => setShowNewActionMenu((prev) => !prev)}
                  className="studora-icon-button"
                  title="New conversation"
                  aria-label="New conversation menu"
                  aria-expanded={showNewActionMenu}
                  aria-haspopup="menu"
                >
                  <Plus className={`w-4 h-4 transition-transform duration-200 ${showNewActionMenu ? 'rotate-45' : ''}`} />
                </button>

                <button
                  type="button"
                  onClick={initChat}
                  className="studora-icon-button"
                  title="Refresh conversations"
                  aria-label="Refresh conversations"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {showNewActionMenu && (
              <>
                <div
                  className="fixed inset-0 z-30 bg-ink/15 dark:bg-black/40 backdrop-blur-[1px]"
                  onClick={() => setShowNewActionMenu(false)}
                  aria-hidden="true"
                />
                <div
                  role="menu"
                  aria-label="New conversation options"
                  className="studora-floating-action-menu absolute right-4 top-14 z-40 w-56 rounded-2xl border border-border-subtle dark:border-white/10 bg-surface dark:bg-[#10271E] p-1.5 shadow-xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowNewActionMenu(false);
                      setShowFindPeople(false);
                      setGroupSelectionMode(false);
                      setShowNewChatModal(true);
                    }}
                    className="flex w-full min-h-11 items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium text-ink dark:text-white hover:bg-academic-50 dark:hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-academic-100 dark:bg-academic-600/30 text-academic-600 dark:text-emerald-300">
                      <Edit3 className="w-4 h-4" />
                    </span>
                    <span>
                      <span className="block font-semibold leading-tight">New Chat</span>
                      <span className="block text-[11px] text-muted dark:text-navy-300">Message a peer or tutor</span>
                    </span>
                  </button>

                  {onNavigate && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowNewActionMenu(false);
                        onNavigate('tutors');
                      }}
                      className="flex w-full min-h-11 items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium text-ink dark:text-white hover:bg-academic-50 dark:hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-academic-100 dark:bg-academic-600/30 text-academic-600 dark:text-emerald-300">
                        <User className="w-4 h-4" />
                      </span>
                      <span>
                        <span className="block font-semibold leading-tight">Find Tutor</span>
                        <span className="block text-[11px] text-muted dark:text-navy-300">Browse verified tutors</span>
                      </span>
                    </button>
                  )}

                  {userRole === 'tutor' && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowNewActionMenu(false);
                        setShowFindPeople(false);
                        setGroupSelectionMode(true);
                        setShowNewChatModal(true);
                      }}
                      className="flex w-full min-h-11 items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium text-ink dark:text-white hover:bg-academic-50 dark:hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-academic-100 dark:bg-academic-600/30 text-academic-600 dark:text-emerald-300">
                        <Users className="w-4 h-4" />
                      </span>
                      <span>
                        <span className="block font-semibold leading-tight">New Group</span>
                        <span className="block text-[11px] text-muted dark:text-navy-300">Create a study group</span>
                      </span>
                    </button>
                  )}
                </div>
              </>
            )}

            {/* Search Field */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted/60 dark:text-navy-500 pointer-events-none" />
              <input
                type="text"
                placeholder="Search conversations..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="studora-conversation-search"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-muted dark:text-navy-400 hover:text-ink dark:hover:text-white rounded"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Conversation List */}
          <div className="studora-conversation-list">
            {filteredChannels.length === 0 ? (
              <div className="studora-list-empty">
                <div className="studora-list-empty-icon">
                  <MessageSquare className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-ink dark:text-navy-100">
                    {searchQuery ? 'No results found' : 'No conversations yet'}
                  </p>
                  <p className="text-xs text-muted dark:text-navy-400 mt-1 max-w-xs mx-auto leading-relaxed">
                    {searchQuery
                      ? 'Try a different search or find someone new.'
                      : 'Start a conversation with a tutor or peer student.'}
                  </p>
                </div>
                {!searchQuery && (
                  <button
                    onClick={() => setShowNewChatModal(true)}
                    className="studora-primary-button mt-2"
                  >
                    <Users className="w-3.5 h-3.5" />
                    Find people
                  </button>
                )}
              </div>
            ) : (
              <div className="py-1">
                {filteredChannels.map((ch) => {
                  const other = getOtherParticipant(ch);
                  const isActive = activeChannel?.id === ch.id;
                  const unreadCount = ch.countUnread();
                  const lastMsg = ch.state?.messages?.[ch.state.messages.length - 1];
                  const isGroupChannel = ch.data?.member_count > 2 || ch.data?.type === 'group';
                  const isOnline = other?.online === true;
                  const displayName = isGroupChannel
                    ? ch.data?.name || 'Study group'
                    : other?.name || ch.data?.name || 'Direct conversation';
                  const preview = lastMsg?.text || (lastMsg?.attachments?.length ? 'Attachment' : '');

                  return (
                    <button
                      key={ch.id}
                      onClick={() => {
                        setActiveChannel(ch);
                        setIsMobileThreadOpen(true);
                      }}
                      aria-current={isActive ? 'true' : undefined}
                      className={`studora-conversation-row ${isActive ? 'is-active' : ''}`}
                    >
                      {/* Active indicator */}
                      {isActive && (
                        <span className="studora-conversation-active-mark" />
                      )}

                      {/* Avatar with online dot */}
                      <div className="relative shrink-0">
                        <Avatar
                          name={displayName}
                          src={other?.image || null}
                          size="md"
                        />
                        {isOnline && (
                          <span className="studora-online-indicator" aria-label="Online" />
                        )}
                      </div>

                      {/* Text content */}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 mb-0.5">
                          <p
                            className={`studora-conversation-name truncate ${unreadCount > 0 ? 'font-bold' : 'font-semibold'}`}
                            title={displayName}
                          >
                            {displayName}
                          </p>
                          {lastMsg?.created_at && (
                            <span
                              className={`text-[10px] shrink-0 ${
                                unreadCount > 0
                                  ? 'text-academic font-semibold'
                                  : 'text-muted/70 dark:text-navy-500'
                              }`}
                            >
                              {formatRelativeTime(lastMsg.created_at)}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <p
                            className={`studora-conversation-preview truncate ${unreadCount > 0 ? 'font-medium' : ''}`}
                          >
                            {preview || (isGroupChannel ? `${ch.data?.member_count || 'Group'} members` : isOnline ? 'Online' : 'No messages yet')}
                          </p>

                          {unreadCount > 0 && (
                            <span className="studora-unread-badge">
                              {unreadCount > 99 ? '99+' : unreadCount}
                            </span>
                          )}
                        </div>

                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Find People footer button */}
          <div className="studora-conversation-sidebar-footer">
            <button
              onClick={() => setShowNewChatModal(true)}
              className="studora-new-conversation-button"
            >
              <Plus className="w-3.5 h-3.5" />
              New conversation
            </button>
          </div>
        </div>

        {/* ── RIGHT: Stream-native conversation panel ──────────────────────── */}
        <div
          className={`studora-conversation-panel ${!isMobileThreadOpen ? 'is-mobile-hidden' : ''}`}
        >
          {activeChannel ? (
            <Channel channel={activeChannel}>
              {/* Studora custom header — consumes channel context */}
              <StudoraConversationHeader
                currentUserId={currentUserId}
                onBack={() => setIsMobileThreadOpen(false)}
                onVoiceCall={handleVoiceCallClick}
                onVideoCall={handleVideoCallClick}
                startingCall={startingCall}
              />

              {/*
               * Window: Stream's layout container. Renders:
               *   - MessageList (official, paginated, virtualized optional)
               *   - MessageComposer (official, with attachment, emoji, send)
               *   - Thread (opened via reply actions)
               */}
              <Window>
                {/* Official Stream MessageList with Studora theme */}
                <MessageList />

                {/* Official Stream typing indicator */}
                <TypingIndicator />

                {/* Official Stream MessageComposer (with Voice & Attachment controls) */}
                <MessageComposer audioRecordingEnabled={true} />
              </Window>

              {/* Official Thread panel: slides open on reply */}
              <Thread />
            </Channel>
          ) : (
            /* Empty state: no conversation selected */
            <div className="studora-message-empty">
              <div className="studora-message-empty-icon">
                <MessageSquare className="w-7 h-7" />
              </div>
              <div className="max-w-sm">
                <h3 className="text-lg font-bold text-ink dark:text-white">
                  Your next conversation starts here
                </h3>
                <p className="text-sm text-muted dark:text-navy-400 mt-2 leading-relaxed">
                  Select a conversation or find a student or tutor to message.
                </p>
              </div>
              <button
                onClick={() => setShowNewChatModal(true)}
                className="studora-primary-button"
              >
                <Plus className="w-4 h-4" />
                Start New Chat
              </button>
            </div>
          )}
        </div>

        {/* ── MODAL: New Message / User Discovery ─────────────────────────── */}
        {showNewChatModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/40 dark:bg-navy-950/70 backdrop-blur-sm">
            <div className="bg-white dark:bg-navy-900 rounded-2xl border border-border/60 dark:border-navy-800 shadow-[0_8px_32px_rgba(17,24,39,0.12),0_1px_4px_rgba(17,24,39,0.06)] w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95 duration-150">
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-border/60 dark:border-navy-800 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-ink dark:text-white">
                    {groupSelectionMode ? 'Create Group Class' : 'New Message'}
                  </h3>
                  <p className="text-[11px] text-muted dark:text-navy-400 mt-0.5">
                    {groupSelectionMode ? 'Select students with paid, confirmed bookings' : 'Find a student or tutor to message'}
                  </p>
                </div>
                {isTutor && <button type="button" className="text-[11px] font-semibold text-academic" onClick={() => { setGroupSelectionMode((value) => !value); setSelectedGroupStudentIds([]); }}>{groupSelectionMode ? 'New message' : 'Group class'}</button>}
                <button
                  onClick={() => { setShowNewChatModal(false); setGroupSelectionMode(false); setSelectedGroupStudentIds([]); }}
                  className="w-8 h-8 flex items-center justify-center rounded-full text-muted dark:text-navy-400 hover:text-ink dark:hover:text-white hover:bg-canvas dark:hover:bg-navy-800 border border-border/60 dark:border-navy-700 transition-all"
                  aria-label="Close modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Modal Search */}
              <div className="px-5 py-3 border-b border-border/60 dark:border-navy-800 bg-canvas/40 dark:bg-navy-950/50">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted/60 dark:text-navy-400 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="Search by name…"
                    value={modalSearchQuery}
                    onChange={(e) => setModalSearchQuery(e.target.value)}
                    autoFocus
                    className="w-full pl-9 pr-8 py-2 text-xs bg-white dark:bg-navy-900 border border-border/60 dark:border-navy-800 rounded-full text-ink dark:text-white placeholder:text-muted/50 dark:placeholder:text-navy-500 focus:outline-none focus:border-academic/50 focus:ring-2 focus:ring-academic/10 transition-all"
                  />
                  {modalSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setModalSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-muted dark:text-navy-400 hover:text-ink dark:hover:text-white rounded"
                      aria-label="Clear query"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Results */}
              <div className="max-h-72 overflow-y-auto divide-y divide-border/40 dark:divide-navy-800/60">
                {(modalSearchQuery || '').trim().length < 2 ? (
                  <div className="p-8 text-center space-y-3">
                    <div className="w-10 h-10 rounded-full bg-canvas dark:bg-navy-800 flex items-center justify-center mx-auto text-muted dark:text-navy-400">
                      <Search className="w-4 h-4 text-academic" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-ink dark:text-navy-100">
                        Search for people
                      </p>
                      <p className="text-[11px] text-muted dark:text-navy-400 mt-1 max-w-xs mx-auto">
                        Type at least 2 characters to find students and tutors.
                      </p>
                    </div>
                  </div>
                ) : loadingModalUsers ? (
                  <div className="p-8 text-center space-y-2">
                    <Loader2 className="w-6 h-6 text-academic animate-spin mx-auto" />
                    <p className="text-xs text-muted dark:text-navy-400">
                      Searching…
                    </p>
                  </div>
                ) : modalUsers.length === 0 ? (
                  <div className="p-8 text-center space-y-2">
                    <User className="w-8 h-8 text-muted dark:text-navy-400 mx-auto" />
                    <p className="text-xs font-semibold text-ink dark:text-navy-100">
                      No users found
                    </p>
                    <p className="text-[11px] text-muted dark:text-navy-400">
                      Try searching for another name or check spelling.
                    </p>
                  </div>
                ) : (
                  modalUsers.map((u) => {
                    const isConnecting = connectingUserId === u.id;
                    return (
                    <button
                        key={u.id}
                        disabled={groupSelectionMode ? String(u.role || '').toLowerCase() !== 'student' : isConnecting}
                        onClick={() => groupSelectionMode ? toggleGroupStudent(u) : handleOpenOrCreateConversation(u)}
                        className={`w-full text-left px-5 py-3 flex items-center justify-between hover:bg-canvas dark:hover:bg-navy-800/60 transition-colors disabled:opacity-50 ${selectedGroupStudentIds.includes(u.id) ? 'bg-academic/5' : ''}`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar name={u.full_name} src={u.avatar_url || null} size="md" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="text-xs font-semibold text-ink dark:text-navy-100 truncate">
                                {u.full_name}
                              </p>
                              {u.matchMeta?.priority === 1 && (
                                <span className="text-[9px] px-1 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-semibold border border-emerald-200 dark:border-emerald-800">
                                  Exact
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-muted dark:text-navy-400 truncate">
                              {u.institution || 'Studora Academy'}
                              {u.department ? ` • ${u.department}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="shrink-0 flex items-center gap-2">
                          <Badge variant={u.role === 'tutor' ? 'accent' : 'secondary'} size="sm">
                            {u.role === 'tutor' ? 'Tutor' : 'Student'}
                          </Badge>
                          {isConnecting ? (
                            <Loader2 className="w-3.5 h-3.5 text-academic animate-spin" />
                          ) : (
                            <span className="text-xs text-academic font-semibold">{groupSelectionMode ? (selectedGroupStudentIds.includes(u.id) ? 'Selected' : 'Add to class') : 'Message →'}</span>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {/* Footer */}
              <div className="px-5 py-3 border-t border-border/60 dark:border-navy-800 bg-canvas/30 dark:bg-navy-950/40 flex items-center justify-between">
                {groupSelectionMode && <button type="button" disabled={selectedGroupStudentIds.length < 2 || creatingClassroom} onClick={() => void createBookedClassroom()} className="inline-flex items-center gap-2 rounded-full bg-academic px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"><Users className="w-3.5 h-3.5" />{creatingClassroom ? 'Verifying bookings…' : `Create class (${selectedGroupStudentIds.length})`}</button>}
                <button
                  onClick={() => { setShowNewChatModal(false); setGroupSelectionMode(false); setSelectedGroupStudentIds([]); }}
                  className="px-4 py-2 text-xs font-semibold text-muted dark:text-navy-300 hover:text-ink dark:hover:text-white hover:bg-canvas dark:hover:bg-navy-800 rounded-full border border-border/60 dark:border-navy-700 transition-all"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        </div>

        {activeView === 'calls' && (
          <CallsDashboard
            calls={callHistory}
            loading={callHistoryLoading}
            error={callHistoryError}
            currentUserId={currentUserId}
            onRefresh={loadCallHistory}
            onCallBack={handleCallBack}
            onOpenMessages={() => { setActiveView('messages'); onNavigate?.('messages'); }}
          />
        )}

        {showCallModal && activeCall && streamVideoClient && (
          <StudoraCallModal
            isOpen={showCallModal}
            call={activeCall}
            callType={activeCallType}
            recipientName={activeCallRecipientName}
            recipientImage={activeCallRecipientImage}
            onClose={handleCallModalClose}
          />
        )}
      </div>
    </Chat>
  );

  if (!streamVideoClient) return chatView;

  return (
    <StreamVideo client={streamVideoClient}>
      {chatView}
    </StreamVideo>
  );
}
