import React, { useEffect, useState } from 'react';
import { CallingState, StreamVideo, useCalls } from '@stream-io/video-react-sdk';
import { getStreamVideoClient } from '../../lib/stream/client';
import { StudoraCallModal } from './StudoraCallModal';

function IncomingCallPrompt({ onAccept, onDecline, hidden }) {
  const calls = useCalls();
  const incomingCall = calls.find((call) =>
    !call.isCreatedByMe && call.state.callingState === CallingState.RINGING
  );

  if (!incomingCall || hidden) return null;

  const callerName = incomingCall.state.createdBy?.name || 'Studora user';
  const callType = incomingCall.state.custom?.callType === 'audio' ? 'audio' : 'video';

  return (
    <div
      role="alertdialog"
      aria-live="assertive"
      aria-label={`Incoming ${callType} call`}
      className="fixed inset-x-4 top-4 z-[70] mx-auto flex max-w-sm items-center gap-3 rounded-2xl border border-white/15 bg-navy-950/95 p-4 text-white shadow-2xl backdrop-blur-xl"
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">Incoming {callType === 'audio' ? 'voice' : 'video'} call</p>
        <p className="mt-0.5 truncate text-xs text-white/70">{callerName} is calling</p>
      </div>
      <button type="button" onClick={() => onDecline(incomingCall)} className="rounded-full px-3 py-2 text-xs font-semibold text-white/80 hover:bg-white/10">
        Decline
      </button>
      <button type="button" onClick={() => onAccept(incomingCall, callType, callerName)} className="rounded-full bg-academic px-4 py-2 text-xs font-semibold text-white hover:bg-academic-700">
        Answer
      </button>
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

  useEffect(() => {
    const userId = currentUser?.id || currentUser?.uid;
    if (!userId) {
      setVideoClient(null);
      return undefined;
    }

    let cancelled = false;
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

  const acceptCall = async (call, type, name) => {
    try {
      await call.join();
      setActiveCall(call);
      setCallType(type);
      setCallerName(name);
    } catch (error) {
      showToast?.({ type: 'error', title: 'Call Error', message: error.message || 'Unable to answer the call.' });
    }
  };

  const declineCall = async (call) => {
    try {
      await call.leave({ reject: true, reason: 'decline' });
    } catch (error) {
      console.warn('[call-presence] Failed to decline incoming call:', error);
    }
  };

  const closeCall = async () => {
    const call = activeCall;
    setActiveCall(null);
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
      />
      {activeCall && (
        <StudoraCallModal
          isOpen
          call={activeCall}
          callType={callType}
          recipientName={callerName}
          onClose={closeCall}
        />
      )}
    </StreamVideo>
  );
}
