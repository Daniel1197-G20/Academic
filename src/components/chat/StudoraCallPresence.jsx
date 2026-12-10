import React, { useEffect, useState } from 'react';
import { CallingState, StreamVideo, useCalls } from '@stream-io/video-react-sdk';
import { Phone, PhoneOff, Video } from 'lucide-react';
import { getStreamVideoClient } from '../../lib/stream/client';
import { StudoraCallModal } from './StudoraCallModal';

function IncomingCallPrompt({ onAccept, onDecline, hidden }) {
  const calls = useCalls();
  const incomingCall = calls.find((call) =>
    !call.isCreatedByMe && call.state.callingState === CallingState.RINGING
  );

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
          <div><strong>{callerName}</strong><p>is calling you</p></div>
        </div>
        <div className="studora-incoming-call-actions">
          <button type="button" onClick={() => onDecline(incomingCall)} className="studora-incoming-decline"><PhoneOff size={18} />Decline</button>
          <button type="button" onClick={() => onAccept(incomingCall, callType, callerName, callerImage)} className="studora-incoming-answer"><Phone size={18} />Answer</button>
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

  const acceptCall = async (call, type, name, image) => {
    try {
      if (type === 'audio') await call.camera?.disable();
      await call.join();
      setActiveCall(call);
      setCallType(type);
      setCallerName(name);
      setCallerImage(image || null);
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
          recipientImage={callerImage}
          onClose={closeCall}
        />
      )}
    </StreamVideo>
  );
}
