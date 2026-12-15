import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CallingState, StreamVideo, useCalls } from '@stream-io/video-react-sdk';
import { Phone, PhoneOff, Video } from 'lucide-react';
import { getStreamVideoClient, logStreamCallDiagnostic } from '../../lib/stream/client';
import { recordStreamCallOutcome } from '../../lib/stream/callHistory';
import { loadSoundPreferences, playNotificationSound, startRingtone, stopRingtone } from '../../lib/notifications/soundService';
import { StudoraCallModal } from './StudoraCallModal';
import '../../styles/stream-studora.css';
import { clearStoredTutorCallId, clearTutorSessionCall, getTutorSessionCall, subscribeTutorSessionCall } from '../../lib/stream/sessionCallStore';
import { supabase } from '../../lib/supabase/client';

function IncomingCallPrompt({ onAccept, onDecline, hidden, recipientId }) {
  const calls = useCalls();
  const [resolvingCallId, setResolvingCallId] = useState(null);
  const [soundSettingsVersion, setSoundSettingsVersion] = useState(0);
  const incomingCall = calls.find((call) =>
    !call.isCreatedByMe && call.state.callingState === CallingState.RINGING
  );
  const incomingCallKey = incomingCall?.cid || incomingCall?.id;

  useEffect(() => {
    const update = () => setSoundSettingsVersion((value) => value + 1);
    window.addEventListener('studora:sound-preferences', update);
    return () => window.removeEventListener('studora:sound-preferences', update);
  }, []);

  useEffect(() => {
    if (!incomingCallKey || hidden) return undefined;
    startRingtone('incoming-call', incomingCallKey);
    return () => stopRingtone(incomingCallKey);
  }, [incomingCallKey, hidden, soundSettingsVersion]);

  useEffect(() => {
    if (!incomingCall) return;
    logStreamCallDiagnostic('recipient-incoming-call-state', {
      role: 'recipient',
      callerId: incomingCall.state.createdBy?.id,
      recipientId,
      callId: incomingCall.id,
      callCid: incomingCall.cid,
      callingState: incomingCall.state.callingState,
      callType: incomingCall.state.custom?.callType || 'video',
    });
  }, [incomingCall]);

  useEffect(() => {
    if (!incomingCall || !loadSoundPreferences(recipientId).browserNotifications || !('Notification' in window) || Notification.permission !== 'granted') return undefined;
    const tag = `studora-incoming-call-${incomingCall.id}`;
    const title = `${incomingCall.state.createdBy?.name || 'Studora user'} is calling`;
    const options = {
      body: incomingCall.state.custom?.callType === 'audio' ? 'Incoming voice call' : 'Incoming video call',
      icon: '/icons/studora-192.png', tag, renotify: false,
      data: { actionPath: `/calls?call_id=${encodeURIComponent(incomingCall.id)}` }
    };
    // The call event is delivered over the live Stream connection. This
    // notification is best-effort while the page remains active in a tab.
    if (navigator.serviceWorker?.controller) {
      void navigator.serviceWorker.ready.then((registration) => registration.showNotification(title, options)).catch(() => {});
      return () => { void navigator.serviceWorker.ready.then((registration) => registration.getNotifications({ tag })).then((items) => items.forEach((item) => item.close())).catch(() => {}); };
    }
    let notification;
    try {
      notification = new Notification(title, options);
      notification.onclick = () => {
        window.focus();
        window.location.assign(options.data.actionPath);
      };
    } catch { return undefined; }
    return () => notification.close();
  }, [incomingCall?.id, recipientId, soundSettingsVersion]);

  if (!incomingCall || hidden) return null;

  const callerName = incomingCall.state.createdBy?.name || 'Studora user';
  const callerImage = incomingCall.state.createdBy?.image || null;
  const callType = incomingCall.state.custom?.callType === 'audio' ? 'audio' : 'video';

  return (
    <div role="alertdialog" aria-modal="true" aria-live="assertive" aria-label={`Incoming ${callType} call`} className="studora-incoming-call-backdrop">
      <section className="studora-incoming-call-card">
        <div className="studora-incoming-call-heading"><span>{callType === 'audio' ? <Phone size={16} /> : <Video size={16} />} Incoming {callType === 'audio' ? 'voice' : 'video'} call</span><span className="studora-incoming-call-ringing">Ringing</span></div>
        <div className="studora-incoming-caller">
          {callerImage ? <img src={callerImage} alt="" /> : <span>{callerName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}</span>}
          <div><strong>{callerName}</strong><p>{incomingCall.state.custom?.bookingSubject ? `Session: ${incomingCall.state.custom.bookingSubject}` : 'is calling you'}</p></div>
        </div>
        <div className="studora-incoming-call-actions">
          <button type="button" disabled={Boolean(resolvingCallId)} onClick={async () => { setResolvingCallId(incomingCall.id); await onDecline(incomingCall); setResolvingCallId(null); }} className="studora-incoming-decline"><PhoneOff size={18} />Reject</button>
          <button type="button" disabled={Boolean(resolvingCallId)} onClick={async () => { setResolvingCallId(incomingCall.id); await onAccept(incomingCall, callType, callerName, callerImage); setResolvingCallId(null); }} className="studora-incoming-answer"><Phone size={18} />Answer</button>
        </div>
      </section>
    </div>
  );
}

/** ASVS V9.1/V9.2: Stream identity stays bound to the authenticated app user and server-issued token.
 * Keeps Stream's incoming ring listener active across authenticated dashboard routes.
 */
export function StudoraCallPresence({ currentUser, userProfile, showToast }) {
  const [videoClient, setVideoClient] = useState(null);
  const [activeCall, setActiveCall] = useState(null);
  const [callType, setCallType] = useState('video');
  const [callerName, setCallerName] = useState('Studora user');
  const [callerImage, setCallerImage] = useState(null);
  const [sessionContext, setSessionContext] = useState(null);
  const activeCallRef = useRef(null);
  const startedBookingCallsRef = useRef(new Set());
  const previousUserIdRef = useRef(currentUser?.id || currentUser?.uid || null);
  const currentUserId = currentUser?.id || currentUser?.uid || null;
  const tutorSessionCall = useSyncExternalStore(
    subscribeTutorSessionCall,
    getTutorSessionCall,
    () => null
  );

  useEffect(() => {
    const userId = currentUser?.id || currentUser?.uid;
    if (!userId) {
      setVideoClient(null);
      return undefined;
    }

    let cancelled = false;
    logStreamCallDiagnostic('authenticated-app-user', { authId: userId });
    getStreamVideoClient({
      id: userId,
      name: userProfile?.full_name || currentUser?.displayName || 'Studora User',
      image: userProfile?.avatar_url || currentUser?.photoURL || '',
    }).then((client) => {
      if (!cancelled) setVideoClient(client);
    }).catch((error) => {
      if (!cancelled) {
        console.warn('[call-presence] Stream Video unavailable:', error.message);
        setVideoClient(null);
      }
    });

    return () => { cancelled = true; };
  }, [currentUser?.id, currentUser?.uid, currentUser?.displayName, currentUser?.photoURL, userProfile?.full_name, userProfile?.avatar_url]);

  useEffect(() => {
    if (!videoClient) return undefined;
    const subscription = videoClient.on('call.ring', (event) => {
      logStreamCallDiagnostic('recipient-call-ring-event', {
        recipientId: videoClient.state?.connectedUser?.id,
        callerId: event.call?.created_by_user_id || event.call?.created_by?.id,
        callId: event.call?.id,
        callCid: event.call_cid,
      });
    });
    const missedSubscription = videoClient.on('call.missed', (event) => {
      const connectedUserId = videoClient.state?.connectedUser?.id;
      const isRecipientWhoMissed = event.members?.some((member) => member.user_id === connectedUserId || member.user?.id === connectedUserId)
        || Boolean(event.call?.missed_by?.[connectedUserId]);
      if (!connectedUserId || !isRecipientWhoMissed) return;
      playNotificationSound('missed-call', { dedupeKey: event.ring_id || event.call_cid || event.call?.id });
    });
    return () => { subscription?.(); missedSubscription?.(); };
  }, [videoClient]);

  useEffect(() => {
    if (previousUserIdRef.current !== currentUserId) {
      const previousCall = activeCallRef.current;
      activeCallRef.current = null;
      setActiveCall(null);
      setSessionContext(null);
      if (previousCall) void previousCall.leave().catch(() => {});
    }
    previousUserIdRef.current = currentUserId;
    const pendingCall = getTutorSessionCall();
    if (pendingCall && pendingCall.ownerId !== currentUserId) {
      clearTutorSessionCall(pendingCall.call.id);
      clearStoredTutorCallId(pendingCall.bookingId, pendingCall.call.id);
    }
  }, [currentUserId]);

  useEffect(() => {
    const openSessionCall = (detail) => {
      if (!detail?.call) return;
      if (!currentUserId || detail.ownerId !== currentUserId) return;
      if (activeCallRef.current?.cid === detail.call.cid) {
        setCallType('video');
        setCallerName(detail.student?.full_name || 'Student');
        setCallerImage(detail.student?.avatar_url || null);
        setSessionContext({ bookingId: detail.bookingId, subject: detail.subject || '', phase: detail.phase, error: detail.error });
        window.dispatchEvent(new CustomEvent('studora:restore-call'));
        return;
      }
      if (activeCallRef.current) return;
      activeCallRef.current = detail.call;
      setActiveCall(detail.call);
      setCallType('video');
      setCallerName(detail.student?.full_name || 'Student');
      setCallerImage(detail.student?.avatar_url || null);
      setSessionContext({ bookingId: detail.bookingId, subject: detail.subject || '', phase: detail.phase, error: detail.error });
    };
    openSessionCall(tutorSessionCall);
  }, [currentUserId, tutorSessionCall]);

  const acceptCall = async (call, type, name, image) => {
    if (activeCallRef.current) return;
    try {
      activeCallRef.current = call;
      if (type === 'audio') await call.camera?.disable();
      await call.join();
      logStreamCallDiagnostic('recipient-accept-result', {
        recipientId: videoClient?.state?.connectedUser?.id,
        callerId: call.state.createdBy?.id,
        callId: call.id,
        callCid: call.cid,
        result: 'accepted',
        callingState: call.state.callingState,
      });
      setActiveCall(call);
      setCallType(type);
      setCallerName(name);
      setCallerImage(image || null);
      setSessionContext({ bookingId: call.state.custom?.bookingId, subject: call.state.custom?.bookingSubject || '' });
    } catch (error) {
      await recordStreamCallOutcome(call, 'failed', videoClient?.state?.connectedUser?.id, { failureStage: 'accept' });
      logStreamCallDiagnostic('recipient-accept-result', {
        recipientId: videoClient?.state?.connectedUser?.id,
        callerId: call.state.createdBy?.id,
        callId: call.id,
        callCid: call.cid,
        result: 'failed',
      });
      activeCallRef.current = null;
      showToast?.({ type: 'error', title: 'Call Error', message: error.message || 'Unable to answer the call.' });
    }
  };

  const declineCall = async (call) => {
    try {
      await recordStreamCallOutcome(call, 'declined', videoClient?.state?.connectedUser?.id);
      await call.leave({ reject: true, reason: 'decline' });
      logStreamCallDiagnostic('recipient-reject-result', {
        recipientId: videoClient?.state?.connectedUser?.id,
        callerId: call.state.createdBy?.id,
        callId: call.id,
        callCid: call.cid,
        result: 'declined',
      });
    } catch (error) {
      logStreamCallDiagnostic('recipient-reject-result', {
        recipientId: videoClient?.state?.connectedUser?.id,
        callerId: call.state.createdBy?.id,
        callId: call.id,
        callCid: call.cid,
        result: 'failed',
      });
      console.warn('[call-presence] Failed to decline incoming call:', error);
    }
  };

  const markBookingStartedAfterConnection = async (call, context) => {
    const bookingId = context?.bookingId;
    if (!bookingId || !call.isCreatedByMe || startedBookingCallsRef.current.has(call.id)) return;
    startedBookingCallsRef.current.add(call.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('Sign in again to update the session status.');
      const response = await fetch('/api/tutors/booking/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ bookingId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not update the booking session status.');
      window.dispatchEvent(new CustomEvent('studora:booking-session-started', { detail: { bookingId, callId: call.id } }));
    } catch (error) {
      showToast?.({ type: 'error', title: 'Session status was not updated', message: error.message });
    }
  };

  const closeCall = async () => {
    const call = activeCall;
    activeCallRef.current = null;
    setActiveCall(null);
    setSessionContext(null);
    clearTutorSessionCall(call?.id);
    clearStoredTutorCallId(call?.state.custom?.bookingId, call?.id);
    if (!call) return;
    try {
      await call.leave();
    } catch (error) {
      console.warn('[call-presence] Failed to leave incoming call:', error);
    }
  };

  if (!videoClient) return null;

  return (
    <StreamVideo client={videoClient}>
      <IncomingCallPrompt
        hidden={Boolean(activeCall)}
        onAccept={acceptCall}
        onDecline={declineCall}
        recipientId={videoClient.state?.connectedUser?.id}
      />
      {activeCall && (
        <StudoraCallModal
          isOpen
          call={activeCall}
          callType={callType}
          recipientName={callerName}
          recipientImage={callerImage}
          sessionContext={sessionContext}
          onSessionEnded={(detail) => {
            clearTutorSessionCall(detail?.callId);
            clearStoredTutorCallId(detail?.bookingId, detail?.callId);
            window.dispatchEvent(new CustomEvent('studora:session-call-ended', { detail }));
          }}
          onConnected={markBookingStartedAfterConnection}
          onClose={closeCall}
        />
      )}
    </StreamVideo>
  );
}
