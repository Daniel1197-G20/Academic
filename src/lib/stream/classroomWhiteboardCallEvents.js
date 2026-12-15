export function isAuthorizedClassroomWhiteboardCallEvent(event, { callCid, classroomId, bookingIds, participantIds }) {
  const data = event?.custom;
  const eventBookingIds = data?.bookingIds;
  const matchingSession = event?.type === 'custom'
    && event.call_cid === callCid
    && typeof event.user?.id === 'string'
    && participantIds.includes(event.user.id)
    && data?.studoraEvent === 'classroom-whiteboard'
    && data.classroomId === classroomId
    && Array.isArray(eventBookingIds)
    && eventBookingIds.length === bookingIds.length
    && bookingIds.every((id) => eventBookingIds.includes(id));
  if (!matchingSession) return false;
  if (data.event === 'drawing-permission-request') return true;
  if (data.event !== 'stroke') return false;
  const item = data.item;
  if (!item || typeof item.id !== 'string' || item.id.length > 64 || !['pen', 'marker', 'eraser', 'line', 'rectangle', 'circle', 'arrow', 'text'].includes(item.type)) return false;
  if (typeof item.color !== 'string' || item.color.length > 24 || !Number.isFinite(item.width) || item.width < 1 || item.width > 40) return false;
  if (item.type === 'text') return typeof item.text === 'string' && item.text.length <= 300
    && Number.isFinite(item.x) && item.x >= 0 && item.x <= 1
    && Number.isFinite(item.y) && item.y >= 0 && item.y <= 1;
  return Array.isArray(item.points) && item.points.length <= 1200
    && item.points.every((point) => Array.isArray(point) && point.length === 2
      && point.every((coordinate) => Number.isFinite(coordinate) && coordinate >= 0 && coordinate <= 1));
}
