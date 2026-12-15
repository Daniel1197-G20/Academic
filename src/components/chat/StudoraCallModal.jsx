import React, { forwardRef, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  StreamCall,
  StreamTheme,
  ParticipantView,
  DefaultParticipantViewUI,
  CallingState,
  ToggleAudioOutputButton,
  useCallStateHooks,
} from '@stream-io/video-react-sdk';
import { logStreamCallDiagnostic } from '../../lib/stream/client';
import { recordStreamCallOutcome } from '../../lib/stream/callHistory';
import { playNotificationSound, startRingtone, stopRingtone } from '../../lib/notifications/soundService';
import {
  Mic,
  MicOff,
  Video as VideoIcon,
  VideoOff,
  PhoneOff,
  Loader2,
  Users,
  Phone,
  Minus,
  Maximize2,
  Minimize2,
  SwitchCamera,
  WifiOff,
  RotateCw,
  MonitorUp,
  Presentation,
} from 'lucide-react';
import { StudoraClassroomWhiteboard } from './StudoraClassroomWhiteboard';
import { requestTutorCallCancellation } from '../../lib/stream/sessionCallStore';

function getInitials(name = '') {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'S';
}

const StudoraVideoPlaceholder = forwardRef(function StudoraVideoPlaceholder({ participant, style, className, ...rest }, ref) {
  const name = participant?.name || participant?.userId || 'Studora participant';
  return (
    <div ref={ref} className={`studora-video-placeholder ${className || ''}`} style={style} aria-label={`${name} camera is off`} {...rest}>
      <div className="studora-video-placeholder-avatar">
        {participant?.image
          ? <img src={participant.image} alt="" />
          : <span>{getInitials(name)}</span>}
      </div>
      <span className="studora-video-placeholder-state">Camera off</span>
    </div>
  );
});

const StudoraVoicePlaceholder = forwardRef(function StudoraVoicePlaceholder({ participant, style, className, ...rest }, ref) {
  const name = participant?.name || participant?.userId || 'Studora participant';
  return (
    <div ref={ref} className={`studora-voice-avatar-placeholder ${participant?.isSpeaking ? 'is-speaking' : ''} ${className || ''}`} style={style} aria-label={`${name}${participant?.isSpeaking ? ' is speaking' : ''}`} {...rest}>
      <span className="studora-voice-avatar">
        {participant?.image ? <img src={participant.image} alt="" /> : getInitials(name)}
      </span>
    </div>
  );
});

function StudoraParticipantUI() {
  return <DefaultParticipantViewUI indicatorsVisible showMenuButton />;
}

function VoiceParticipantLayout() {
  const { useParticipants } = useCallStateHooks();
  const participants = useParticipants();
  return (
    <div className="studora-voice-participant-layout">
      {participants.map((participant) => (
        <ParticipantView
          key={participant.sessionId}
          participant={participant}
          trackType="none"
          VideoPlaceholder={StudoraVoicePlaceholder}
          ParticipantViewUI={StudoraParticipantUI}
        />
      ))}
    </div>
  );
}

function ScreenShareStage({ presenter, participants }) {
  return (
    <div className="studora-screen-share-layout" aria-label="Live screen presentation">
      {presenter ? (
        <div className="studora-screen-share-main">
          <ParticipantView participant={presenter} trackType="screenShareTrack" ParticipantViewUI={null} />
          <span className="studora-screen-share-presenter">{presenter.name || presenter.userId} is sharing</span>
        </div>
      ) : <div className="studora-screen-share-main" role="status">Connecting to the shared screen…</div>}
      <div className="studora-screen-share-participants" aria-label="Call participants">
        {participants.map((participant) => (
          <ParticipantView key={participant.sessionId} participant={participant} trackType="videoTrack" muteAudio VideoPlaceholder={StudoraVideoPlaceholder} ParticipantViewUI={StudoraParticipantUI} />
        ))}
      </div>
    </div>
  );
}

function WhatsAppVideoStage({ participants }) {
  const remoteParticipant = participants.find((participant) => !participant.isLocalParticipant);
  const localParticipant = participants.find((participant) => participant.isLocalParticipant);
  return (
    <div className="studora-whatsapp-video-stage" aria-label="Video call participants">
      {remoteParticipant ? (
        <ParticipantView participant={remoteParticipant} trackType="videoTrack" muteAudio VideoPlaceholder={StudoraVideoPlaceholder} ParticipantViewUI={StudoraParticipantUI} />
      ) : (
        <div className="studora-video-waiting" role="status"><span className="studora-video-placeholder-avatar"><Users size={34} /></span><strong>Waiting for participant video</strong><span>Stream is connecting the other participant.</span></div>
      )}
      {localParticipant && <div className="studora-video-self-view" aria-label="Your camera preview"><ParticipantView participant={localParticipant} trackType="videoTrack" muteAudio VideoPlaceholder={StudoraVideoPlaceholder} ParticipantViewUI={null} /><span>You</span></div>}
    </div>
  );
}

function ActiveCallContent({ call, callType = 'video', recipientName = 'Participant', recipientImage, sessionContext, onLeave, onSessionEnded, onConnected, isMinimized, onMinimize, onRestore }) {
  const {
    useCallCallingState,
    useMicrophoneState,
    useCameraState,
    useParticipantCount,
    useCallSession,
    useParticipants,
    useHasOngoingScreenShare,
    useScreenShareState,
    useOwnCapabilities,
  } = useCallStateHooks();

  const callingState = useCallCallingState();
  const micState = useMicrophoneState();
  const camState = useCameraState();
  const participantCount = useParticipantCount();
  const callSession = useCallSession();
  const participants = useParticipants();
  const hasOngoingScreenShare = useHasOngoingScreenShare();
  const { screenShare, status: screenShareStatus, isTogglePending: isScreenSharePending } = useScreenShareState();
  const ownCapabilities = useOwnCapabilities();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [endCallError, setEndCallError] = useState('');
  const [screenShareError, setScreenShareError] = useState('');
  const [showWhiteboard, setShowWhiteboard] = useState(false);
  const [showSharedScreen, setShowSharedScreen] = useState(true);
  const [callDuration, setCallDuration] = useState(0);
  const [soundSettingsVersion, setSoundSettingsVersion] = useState(0);
  const callStartedAt = useRef(null);
  const hasConnectedRef = useRef(false);
  const completedOutcomeRecordedRef = useRef(false);
  const terminalOutcomeReportedRef = useRef(false);
  const connectionSoundPlayedRef = useRef(false);
  const endedSoundPlayedRef = useRef(false);
  const stageRef = useRef(null);
  const isJoined = callingState === CallingState.JOINED;
  const isRinging = callingState === CallingState.RINGING;
  const isJoining = callingState === CallingState.JOINING;
  const isReconnecting = callingState === CallingState.RECONNECTING || callingState === CallingState.MIGRATING;
  const isReconnectFailed = callingState === CallingState.RECONNECTING_FAILED || callingState === CallingState.OFFLINE;
  const isLeft = callingState === CallingState.LEFT;
  const isConnected = isJoined && participantCount > 1;
  const hasRemoteAccepted = Object.keys(callSession?.accepted_by || {}).some((userId) => userId !== call.currentUserId);
  const remoteRejected = Object.keys(callSession?.rejected_by || {}).some((userId) => userId !== call.currentUserId);
  const remoteMissed = Object.keys(callSession?.missed_by || {}).some((userId) => userId !== call.currentUserId);
  const outgoingRinging = isJoined && call.isCreatedByMe && participantCount < 2 && !hasRemoteAccepted;
  const isInitiatingCall = call.isCreatedByMe && sessionContext?.phase === 'initiating' && callingState === CallingState.IDLE;
  const isCallSetupFailed = call.isCreatedByMe && sessionContext?.phase === 'failed';
  const isOutgoingRinging = call.isCreatedByMe
    && (isRinging || outgoingRinging || callingState === CallingState.IDLE)
    && !isInitiatingCall && !isCallSetupFailed && !hasRemoteAccepted && !remoteRejected && !remoteMissed;
  const canCancelOutgoing = call.isCreatedByMe && !hasConnectedRef.current && participantCount < 2 && !hasRemoteAccepted;
  const canCancelSetup = call.isCreatedByMe && sessionContext?.phase === 'initiating' && !hasConnectedRef.current;
  const isMicMuted = micState?.status === 'disabled';
  const isCamMuted = camState?.status === 'disabled';
  const canScreenShare = ownCapabilities?.includes('screenshare') === true;
  const isScreenSharing = screenShareStatus === 'enabled';
  const screenSharePresenter = hasOngoingScreenShare ? participants.find((participant) => participant.screenShareStream) : null;

  useEffect(() => {
    if (hasOngoingScreenShare) setShowSharedScreen(true);
  }, [hasOngoingScreenShare]);

  useEffect(() => { setEndCallError(''); }, [call]);

  useEffect(() => {
    const update = () => setSoundSettingsVersion((value) => value + 1);
    window.addEventListener('studora:sound-preferences', update);
    return () => window.removeEventListener('studora:sound-preferences', update);
  }, []);

  useEffect(() => {
    logStreamCallDiagnostic('call-state', {
      role: call.isCreatedByMe ? 'caller' : 'recipient',
      callId: call.id,
      callCid: call.cid,
      callingState,
      participantCount,
      joined: isJoined,
      bothJoined: isConnected,
      acceptedCount: Object.keys(callSession?.accepted_by || {}).length,
      rejectedCount: Object.keys(callSession?.rejected_by || {}).length,
      missedCount: Object.keys(callSession?.missed_by || {}).length,
    });
  }, [call, callingState, participantCount, isJoined, isConnected, callSession]);

  useEffect(() => {
    callStartedAt.current = null;
    hasConnectedRef.current = false;
    completedOutcomeRecordedRef.current = false;
    terminalOutcomeReportedRef.current = false;
    connectionSoundPlayedRef.current = false;
    endedSoundPlayedRef.current = false;
    setCallDuration(0);
  }, [call]);

  const ringingCallKey = call.cid || call.id;
  useEffect(() => {
    if (!isOutgoingRinging) return undefined;
    startRingtone('outgoing-call', ringingCallKey);
    return () => stopRingtone(ringingCallKey);
  }, [isOutgoingRinging, ringingCallKey, soundSettingsVersion]);

  useEffect(() => {
    if (!isConnected) {
      if (hasConnectedRef.current && callStartedAt.current) {
        setCallDuration(Math.max(0, Math.floor((Date.now() - callStartedAt.current) / 1000)));
      }
      return undefined;
    }
    if (!callStartedAt.current) callStartedAt.current = Date.now();
    hasConnectedRef.current = true;
    if (!connectionSoundPlayedRef.current) {
      connectionSoundPlayedRef.current = true;
      playNotificationSound('call-connected', { dedupeKey: ringingCallKey });
    }
    const updateDuration = () => setCallDuration(Math.floor((Date.now() - callStartedAt.current) / 1000));
    updateDuration();
    const timer = window.setInterval(updateDuration, 1000);
    return () => window.clearInterval(timer);
  }, [isConnected, ringingCallKey]);

  useEffect(() => {
    if (isConnected && call.isCreatedByMe && sessionContext?.bookingId) onConnected?.(call, sessionContext);
  }, [isConnected, call, sessionContext?.bookingId, onConnected]);

  useEffect(() => {
    if (!isLeft || !hasConnectedRef.current || endedSoundPlayedRef.current) return;
    endedSoundPlayedRef.current = true;
    playNotificationSound('call-ended', { dedupeKey: ringingCallKey });
  }, [isLeft, ringingCallKey]);

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);

  const durationLabel = `${String(Math.floor(callDuration / 60)).padStart(2, '0')}:${String(callDuration % 60).padStart(2, '0')}`;

  const toggleMic = async () => {
    try { await call.microphone?.toggle(); }
    catch (error) { console.warn('[CallModal] Microphone toggle failed:', error); }
  };

  const toggleCamera = async () => {
    try { await call.camera?.toggle(); }
    catch (error) { console.warn('[CallModal] Camera toggle failed:', error); }
  };

  const switchCamera = async () => {
    try { await call.camera.flip(); }
    catch (error) { console.warn('[CallModal] Camera switch failed:', error); }
  };

  const toggleScreenShare = async () => {
    setScreenShareError('');
    if (!isScreenSharing && !canScreenShare) {
      setScreenShareError('Screen sharing is not enabled for this call.');
      return;
    }
    if (!isScreenSharing && typeof navigator.mediaDevices?.getDisplayMedia !== 'function') {
      setScreenShareError('Screen sharing is available in supported desktop browsers.');
      return;
    }
    try {
      if (!isScreenSharing) {
        call.screenShare.setSettings({ contentHint: 'text', maxFramerate: 15 });
        call.screenShare.enableScreenShareAudio();
      }
      await screenShare.toggle();
    } catch (error) {
      console.warn('[CallModal] Screen sharing failed:', error?.message || error);
      setScreenShareError(error?.message || 'Could not start screen sharing. Check browser permissions and call permissions.');
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen?.();
      else await stageRef.current?.requestFullscreen?.();
    } catch (error) {
      setIsFullscreen((value) => !value);
    }
  };

  const minimizeCall = async () => {
    if (document.fullscreenElement === stageRef.current) {
      try { await document.exitFullscreen?.(); }
      catch (error) { console.warn('[CallModal] Could not leave fullscreen before minimizing:', error); }
    }
    onMinimize?.();
  };

  const handleEndCall = async () => {
    setEndCallError('');
    if (call.isCreatedByMe && sessionContext?.phase === 'initiating' && !hasConnectedRef.current) {
      requestTutorCallCancellation(call.id);
      return;
    }
    if (isCallSetupFailed) {
      try { await call.leave({ reject: true, reason: 'cancel' }); }
      catch (error) { console.warn('[CallModal] Failed-call cleanup warning:', error); }
      onLeave?.();
      return;
    }
    try {
      if (canCancelOutgoing) {
        await recordStreamCallOutcome(call, 'cancelled', call.currentUserId);
        await call.leave({ reject: true, reason: 'cancel' });
      } else {
        await call.endCall();
        await persistCompletedOutcome();
        if (hasConnectedRef.current && !endedSoundPlayedRef.current) {
          endedSoundPlayedRef.current = true;
          playNotificationSound('call-ended', { dedupeKey: ringingCallKey });
        }
      }
      logStreamCallDiagnostic('end-call-result', {
        callId: call.id,
        role: call.isCreatedByMe ? 'caller' : 'recipient',
        result: canCancelOutgoing ? 'cancelled' : 'ended-for-all',
      });
      onLeave?.();
    } catch (error) {
      setEndCallError('Studora could not end this call for everyone. Check Stream call-type end-call permissions and try again.');
      logStreamCallDiagnostic('end-call-result', {
        callId: call.id,
        role: call.isCreatedByMe ? 'caller' : 'recipient',
        result: 'failed',
      });
      console.warn('[CallModal] Call termination failed:', error);
    }
  };

  const persistCompletedOutcome = async () => {
    if (!hasConnectedRef.current || completedOutcomeRecordedRef.current) return;
    completedOutcomeRecordedRef.current = true;
    await recordStreamCallOutcome(call, 'completed', call.currentUserId, {
      connectedAt: callStartedAt.current ? new Date(callStartedAt.current).toISOString() : null,
      durationSeconds: callDuration,
    });
  };

  useEffect(() => {
    if ((!isLeft && !remoteRejected && !remoteMissed) || terminalOutcomeReportedRef.current) return undefined;
    terminalOutcomeReportedRef.current = true;
    void persistCompletedOutcome();
    onSessionEnded?.({ callId: call.id, bookingId: call.state.custom?.bookingId, connected: hasConnectedRef.current });
    const timer = window.setTimeout(() => onLeave?.(), hasConnectedRef.current ? 900 : 2200);
    return () => window.clearTimeout(timer);
  }, [isLeft, remoteRejected, remoteMissed, onLeave, onSessionEnded, call]);

  const stateLabel = remoteRejected
    ? 'Student Rejected'
    : remoteMissed
      ? 'Student Did Not Answer'
      : isCallSetupFailed
        ? 'Call Failed'
        : sessionContext?.phase === 'cancelling'
          ? 'Cancelling Call'
        : isInitiatingCall
          ? 'Initiating Call'
      : isReconnectFailed
    ? 'Connection lost'
    : isReconnecting
      ? 'Reconnecting'
      : isConnected
        ? 'Connected'
        : call.isCreatedByMe && hasRemoteAccepted
          ? 'Connecting'
        : isOutgoingRinging
          ? 'Ringing…'
          : isRinging
            ? 'Ringing'
            : isJoining
              ? 'Connecting'
              : isLeft
                ? 'Call ended'
                : 'Preparing call';
  const stageState = isReconnectFailed ? 'failed'
    : isCallSetupFailed ? 'failed'
    : isReconnecting ? 'reconnecting'
      : isConnected ? 'connected'
        : call.isCreatedByMe && hasRemoteAccepted ? 'connecting'
        : outgoingRinging || isRinging ? 'ringing'
          : isJoining ? 'connecting'
            : isLeft ? 'ended' : 'preparing';

  return (
    <section ref={stageRef} data-call-state={stageState} className={`studora-active-call ${isFullscreen ? 'is-fullscreen' : ''} ${isMinimized ? 'is-minimized' : ''}`} role="dialog" aria-modal={!isMinimized} aria-label={`${callType === 'audio' ? 'Voice' : 'Video'} call with ${recipientName}`}>
      <header className="studora-active-call-header">
        <div className="studora-call-identity">
          <span className={`studora-call-state-dot ${isConnected ? 'is-connected' : isReconnectFailed ? 'is-error' : ''}`} />
          <div>
            <strong>{callType === 'audio' ? 'Voice call' : 'Video call'}</strong>
            <span>{recipientName}{sessionContext?.subject ? ` · ${sessionContext.subject}` : call.state.custom?.bookingSubject ? ` · ${call.state.custom.bookingSubject}` : ''}</span>
          </div>
        </div>
        <div className="studora-call-header-meta">
          <span className={`studora-call-state-label ${isReconnectFailed ? 'is-error' : ''}`} role="status" aria-live="polite">
            {isReconnecting && <RotateCw size={13} className="animate-spin" />}
            {isReconnectFailed && <WifiOff size={13} />}
            {stateLabel}
          </span>
          {isConnected && <span className="studora-call-duration">{durationLabel}</span>}
          <span className="studora-call-participant-count"><Users size={15} />{participantCount || 1}</span>
          <button type="button" className="studora-call-icon-control studora-call-minimize-control" onClick={isMinimized ? onRestore : minimizeCall} aria-label={isMinimized ? 'Restore call window' : 'Minimize call window'} title={isMinimized ? 'Restore call window' : 'Minimize call window'}>
            {isMinimized ? <Maximize2 size={17} /> : <Minus size={17} />}
          </button>
          {isMinimized && <button type="button" className="studora-call-icon-control studora-call-mini-end" onClick={handleEndCall} aria-label="End call" title="End call"><PhoneOff size={16} /></button>}
          <button type="button" className="studora-call-icon-control studora-call-fullscreen-control" onClick={toggleFullscreen} aria-label={isFullscreen ? 'Exit full screen' : 'Enter full screen'} title={isFullscreen ? 'Exit full screen' : 'Enter full screen'}>
            {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
        </div>
      </header>

      <main className="studora-call-stage" data-call-state={stageState}>
        {isInitiatingCall && (
          <div className="studora-call-progress-state" role="status">
            <Loader2 size={28} className="animate-spin" />
            <strong>Initiating call</strong>
            <span>Preparing the Stream Video call…</span>
          </div>
        )}

        {isCallSetupFailed && (
          <div className="studora-call-progress-state is-error" role="alert">
            <PhoneOff size={26} />
            <strong>Call failed</strong>
            <span>{sessionContext?.error || 'Stream could not start the call. Close this window and try again.'}</span>
          </div>
        )}

        {isRinging && !call.isCreatedByMe && (
          <div className="studora-call-ringing-state">
            <span className="studora-call-ringing-icon"><Phone size={26} /></span>
            <h2>Incoming call</h2>
            <p>{recipientName} is calling</p>
            <span className="studora-call-ringing-caption">Answer from the incoming call prompt to join.</span>
          </div>
        )}

        {isJoining && (
          <div className="studora-call-progress-state">
            <Loader2 size={28} className="animate-spin" />
            <strong>Connecting your call</strong>
            <span>Waiting for Stream Video to connect…</span>
          </div>
        )}

        {isJoined && (
          <StreamTheme>
            <div className="studora-call-audio-anchors"><VoiceParticipantLayout /></div>
            {showWhiteboard ? (
              <>
                <div className="studora-teaching-board-stage">
                  <StudoraClassroomWhiteboard
                    call={call}
                    bookingId={call.state.custom?.bookingId}
                    bookingIds={call.state.custom?.bookingIds}
                    classroomId={call.state.custom?.classroomId || call.state.custom?.bookingId}
                    userId={call.currentUserId}
                  />
                  <div className="studora-board-video-strip" aria-label="Call participants">
                    {participants.map((participant) => <ParticipantView key={participant.sessionId} participant={participant} trackType="videoTrack" muteAudio VideoPlaceholder={StudoraVideoPlaceholder} ParticipantViewUI={StudoraParticipantUI} />)}
                  </div>
                </div>
              </>
            ) : callType === 'audio' ? (
              <VoiceParticipantLayout />
            ) : hasOngoingScreenShare && showSharedScreen ? (
              <ScreenShareStage presenter={screenSharePresenter} participants={participants} />
            ) : (
              <WhatsAppVideoStage participants={participants} />
            )}
          </StreamTheme>
        )}

        {isOutgoingRinging && (
          <div className="studora-outgoing-call-overlay" aria-live="polite">
            <span className="studora-outgoing-avatar-rings">
              {recipientImage ? <img src={recipientImage} alt="" /> : <span>{getInitials(recipientName)}</span>}
            </span>
            <h2>Calling {recipientName}</h2>
            <p>{sessionContext?.subject ? `${sessionContext.subject} · ` : ''}Ringing… Waiting for them to answer.</p>
          </div>
        )}

        {isReconnecting && (
          <div className="studora-call-reconnect-banner" role="status"><RotateCw size={15} className="animate-spin" /> Restoring your connection…</div>
        )}

        {isReconnectFailed && (
          <div className="studora-call-progress-state is-error" role="alert">
            <WifiOff size={28} />
            <strong>Call connection lost</strong>
            <span>End the call and try again when your connection is stable.</span>
          </div>
        )}

        {(remoteRejected || remoteMissed) && !isLeft && (
          <div className="studora-call-progress-state" role="status">
            <PhoneOff size={26} />
            <strong>{remoteRejected ? 'Student Rejected' : 'Student Did Not Answer'}</strong>
            <span>{remoteRejected ? 'The student declined this session call.' : 'The ringing period ended without an answer.'}</span>
          </div>
        )}

        {isLeft && (
          <div className="studora-call-progress-state">
            <PhoneOff size={26} />
            <strong>Call ended</strong>
          </div>
        )}
      </main>

      <footer className="studora-call-controls" aria-label="Call controls">
        {endCallError && <span className="studora-call-action-error" role="alert">{endCallError}</span>}
        {screenShareError && <span className="studora-call-action-error" role="alert">{screenShareError}</span>}
        <button type="button" className={`studora-call-control ${isMicMuted ? 'is-off' : 'is-on'}`} onClick={toggleMic} disabled={!isJoined} aria-label={isMicMuted ? 'Turn microphone on' : 'Mute microphone'} aria-pressed={!isMicMuted}>
          {isMicMuted ? <MicOff size={20} /> : <Mic size={20} />}<span>{isMicMuted ? 'Unmute' : 'Mute'}</span>
        </button>
        {callType === 'video' && (
          <button type="button" className={`studora-call-control ${isCamMuted ? 'is-off' : 'is-on'}`} onClick={toggleCamera} disabled={!isJoined} aria-label={isCamMuted ? 'Turn camera on' : 'Turn camera off'} aria-pressed={!isCamMuted}>
            {isCamMuted ? <VideoOff size={20} /> : <VideoIcon size={20} />}<span>{isCamMuted ? 'Camera on' : 'Camera off'}</span>
          </button>
        )}
        {isJoined && (
          <button type="button" className={`studora-call-control ${isScreenSharing ? 'is-on' : ''}`} onClick={toggleScreenShare} disabled={(!isScreenSharing && hasOngoingScreenShare) || isScreenSharePending} aria-label={isScreenSharing ? 'Stop sharing screen' : 'Share screen'} aria-pressed={isScreenSharing} title={!canScreenShare ? 'Screen sharing is not enabled for this call' : undefined}>
            <MonitorUp size={20} /><span>{isScreenSharing ? 'Stop share' : 'Share screen'}</span>
          </button>
        )}
        {isJoined && hasOngoingScreenShare && (
          <button type="button" className="studora-call-control" onClick={() => setShowSharedScreen((visible) => !visible)} aria-pressed={showSharedScreen}>
            <Users size={20} /><span>{showSharedScreen ? 'Show video' : 'Show shared screen'}</span>
          </button>
        )}
        {isJoined && callType !== 'audio' && (camState.devices?.length > 1) && (
          <button type="button" className="studora-call-control" onClick={switchCamera} disabled={isCamMuted} aria-label="Switch camera"><SwitchCamera size={20} /><span>Flip camera</span></button>
        )}
        {(call.state.custom?.bookingIds?.length || call.state.custom?.bookingId) && (
          <button type="button" className={`studora-call-control ${showWhiteboard ? 'is-on' : ''}`} onClick={() => setShowWhiteboard((value) => !value)} aria-pressed={showWhiteboard}>
            <Presentation size={20} /><span>{showWhiteboard ? 'Return to call' : 'Whiteboard'}</span>
          </button>
        )}
        <div className="studora-call-control studora-audio-output-control" aria-label="Choose audio output">
          <ToggleAudioOutputButton caption="Audio" />
        </div>
        <button type="button" className="studora-call-end-control" onClick={handleEndCall} disabled={sessionContext?.phase === 'cancelling'} aria-label={isCallSetupFailed ? 'Close failed call' : canCancelOutgoing || canCancelSetup ? 'Cancel outgoing call' : 'End call'}>
          <PhoneOff size={20} /><span>{sessionContext?.phase === 'cancelling' ? 'Cancelling…' : isCallSetupFailed ? 'Close' : canCancelOutgoing || canCancelSetup ? 'Cancel call' : 'End call'}</span>
        </button>
      </footer>
    </section>
  );
}

export function StudoraCallModal({
  isOpen,
  call,
  callType = 'video',
  recipientName = 'Participant',
  recipientImage = null,
  sessionContext = null,
  onClose,
  onSessionEnded,
  onConnected,
}) {
  const [isMinimized, setIsMinimized] = useState(false);
  useEffect(() => { setIsMinimized(false); }, [call]);

  useEffect(() => {
    const restore = () => setIsMinimized(false);
    window.addEventListener('studora:restore-call', restore);
    return () => window.removeEventListener('studora:restore-call', restore);
  }, []);

  useEffect(() => {
    if (!isOpen || !call) return undefined;
    window.dispatchEvent(new CustomEvent('studora-call-view-change', { detail: { active: !isMinimized } }));
    return () => window.dispatchEvent(new CustomEvent('studora-call-view-change', { detail: { active: false } }));
  }, [isOpen, call, isMinimized]);

  if (!isOpen || !call) return null;

  return createPortal((
    <div className={`studora-call-modal-backdrop ${isMinimized ? 'is-minimized' : ''}`}>
      <StreamCall call={call}>
        <ActiveCallContent
          call={call}
          callType={callType}
          recipientName={recipientName}
          recipientImage={recipientImage}
          sessionContext={sessionContext}
          onSessionEnded={onSessionEnded}
          onConnected={onConnected}
          isMinimized={isMinimized}
          onMinimize={() => setIsMinimized(true)}
          onRestore={() => setIsMinimized(false)}
          onLeave={onClose}
        />
      </StreamCall>
    </div>
  ), document.body);
}
