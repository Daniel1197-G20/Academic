const TERMINAL_OUTCOMES = new Set(['cancelled', 'declined', 'failed']);

function getId(value) {
  if (typeof value === 'string') return value;
  return value?.id || value?.user_id || value?.user?.id || null;
}

function toTimestamp(value) {
  if (!value) return 0;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

export function formatCallDuration(session, fallbackEndedAt) {
  const start = toTimestamp(session?.started_at);
  const end = toTimestamp(session?.ended_at) || toTimestamp(fallbackEndedAt);
  if (!start || !end || end < start) return null;
  const totalSeconds = Math.floor((end - start) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes ? `${minutes}m ${String(seconds).padStart(2, '0')}s` : `${seconds}s`;
}

function formatDurationSeconds(value) {
  if (!Number.isFinite(value) || value < 0) return null;
  const totalSeconds = Math.floor(value);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes ? `${minutes}m ${String(seconds).padStart(2, '0')}s` : `${seconds}s`;
}

/** Derive history only from Stream's persisted session and ring outcomes. */
export function getCallRecordDetails(call, currentUserId) {
  const state = call?.state || {};
  const session = state.session || {};
  const acceptedBy = session.accepted_by || {};
  const rejectedBy = session.rejected_by || {};
  const missedBy = session.missed_by || {};
  const members = state.members || [];
  const createdById = getId(state.createdBy) || getId(state.created_by) || state.custom?.startedBy || null;
  const isOutgoing = Boolean(call?.isCreatedByMe || (createdById && createdById === currentUserId));
  const calleeIds = members.map((member) => getId(member)).filter((id) => id && id !== createdById);
  const sessionParticipantIds = new Set((session.participants || []).map((participant) => getId(participant)));
  const acceptedByCallee = calleeIds.some((id) => Boolean(acceptedBy[id]));
  const bothParticipantsJoined = Boolean(
    createdById && calleeIds.length && sessionParticipantIds.has(createdById) &&
    calleeIds.some((id) => sessionParticipantIds.has(id)),
  );
  const outcome = state.custom?.studoraOutcome || {};
  const persistedConnection = Boolean(outcome.connectedAt && outcome.durationSeconds != null && Number.isFinite(Number(outcome.durationSeconds)));
  const confirmedConnected = Boolean((session.started_at && acceptedByCallee && bothParticipantsJoined) || persistedConnection);
  const endedAt = state.endedAt || state.ended_at || session.ended_at || null;
  const isEnded = Boolean(endedAt);
  const persistedOutcome = String(outcome.status || '').toLowerCase();
  const targetMissed = isOutgoing
    ? calleeIds.some((id) => Boolean(missedBy[id]))
    : Boolean(missedBy[currentUserId]);
  const targetDeclined = isOutgoing
    ? calleeIds.some((id) => Boolean(rejectedBy[id]) && !missedBy[id])
    : Boolean(rejectedBy[currentUserId] && !missedBy[currentUserId]);
  const creatorCancelled = Boolean(createdById && rejectedBy[createdById] && !acceptedByCallee && !targetMissed);

  // A real connected session always outranks a late miss/reject marker.
  let status;
  if (confirmedConnected) status = isEnded ? 'Completed' : 'Answered';
  else if (TERMINAL_OUTCOMES.has(persistedOutcome)) {
    status = persistedOutcome[0].toUpperCase() + persistedOutcome.slice(1);
  } else if (creatorCancelled) status = 'Cancelled';
  else if (targetDeclined) status = 'Declined';
  else if (targetMissed) status = isOutgoing ? 'No answer' : 'Missed';
  else if (session.started_at && isEnded) status = 'Failed';
  else if (isEnded) status = isOutgoing ? 'No answer' : 'Missed';
  else if (acceptedByCallee) status = 'Connecting';
  else status = 'Ringing';

  const other = members.find((member) => getId(member) !== currentUserId);
  const participant = other?.user || (getId(state.createdBy) !== currentUserId ? state.createdBy : null);
  const callType = state.custom?.callType === 'audio' ? 'audio' : 'video';
  const wasMissed = status === 'Missed' || status === 'No answer';

  return {
    session,
    status,
    statusClass: status.toLowerCase().replace(/\s+/g, '-'),
    wasMissed,
    participant,
    callType,
    isOutgoing,
    duration: confirmedConnected
      ? (formatDurationSeconds(Number(outcome.durationSeconds)) || formatCallDuration(session, endedAt))
      : null,
    channelId: state.custom?.channelId,
    createdAt: state.createdAt || state.created_at || state.updatedAt,
  };
}

/** Persist explicit local outcomes on the existing Stream call record. */
export async function recordStreamCallOutcome(call, status, actorId, extra = {}) {
  if (!call?.update || !['cancelled', 'declined', 'failed', 'completed'].includes(status)) return false;
  const currentOutcome = call.state?.custom?.studoraOutcome || {};
  if (currentOutcome.status === 'completed' && status !== 'completed') return false;
  if (TERMINAL_OUTCOMES.has(currentOutcome.status) && status !== 'completed' && currentOutcome.status !== status) return false;
  if (currentOutcome.status === status && Object.entries(extra).every(([key, value]) => currentOutcome[key] === value)) return true;
  try {
    await call.update({
      custom: {
        ...(call.state?.custom || {}),
        studoraOutcome: {
          ...currentOutcome,
          ...extra,
          status,
          actorId: actorId || currentOutcome.actorId || null,
          recordedAt: new Date().toISOString(),
        },
      },
    });
    return true;
  } catch (error) {
    console.warn('[call-history] Could not persist explicit call outcome:', error?.message || error);
    return false;
  }
}
