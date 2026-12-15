import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase/client';
import { ArrowLeft, ArrowRight, Circle, Download, Eraser, Hand, Minus, MousePointer2, Pencil, Plus, Redo2, Square, Type, Undo2 } from 'lucide-react';
import { isAuthorizedClassroomWhiteboardCallEvent } from '../../lib/stream/classroomWhiteboardCallEvents';

const COLORS = ['#172033', '#176B4D', '#D14A43', '#2563EB', '#D28A16', '#7C3AED'];
const TOOLS = ['pen', 'marker', 'eraser', 'line', 'rectangle', 'circle', 'arrow', 'text', 'pan'];
const MAX_STROKE_POINTS = 1200;
const id = () => globalThis.crypto?.randomUUID?.() || `stroke-${Date.now()}-${Math.random().toString(36).slice(2)}`;

function paintItem(ctx, item, width, height) {
  const data = item?.item || item;
  const points = data.points || [];
  ctx.save();
  ctx.strokeStyle = data.color || '#172033';
  ctx.fillStyle = data.color || '#172033';
  ctx.lineWidth = (data.width || 3) * (data.type === 'marker' ? 2.8 : 1);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (data.type === 'text') {
    ctx.font = `600 ${Math.max(12, (data.width || 18) * 5)}px Manrope, sans-serif`;
    ctx.fillText(data.text || '', (data.x || 0) * width, (data.y || 0) * height);
  } else if (points.length) {
    const [x1, y1] = points[0];
    const [x2, y2] = points[points.length - 1];
    ctx.beginPath();
    if (data.type === 'rectangle') ctx.rect(x1 * width, y1 * height, (x2 - x1) * width, (y2 - y1) * height);
    else if (data.type === 'circle') {
      const rx = Math.abs(x2 - x1) * width / 2;
      const ry = Math.abs(y2 - y1) * height / 2;
      ctx.ellipse((x1 + x2) * width / 2, (y1 + y2) * height / 2, Math.max(rx, 1), Math.max(ry, 1), 0, 0, Math.PI * 2);
    } else if (data.type === 'line' || data.type === 'arrow') {
      ctx.moveTo(x1 * width, y1 * height);
      ctx.lineTo(x2 * width, y2 * height);
      if (data.type === 'arrow') {
        const angle = Math.atan2((y2 - y1) * height, (x2 - x1) * width);
        const tip = 12 + (data.width || 3);
        ctx.moveTo(x2 * width, y2 * height);
        ctx.lineTo(x2 * width - tip * Math.cos(angle - Math.PI / 6), y2 * height - tip * Math.sin(angle - Math.PI / 6));
        ctx.moveTo(x2 * width, y2 * height);
        ctx.lineTo(x2 * width - tip * Math.cos(angle + Math.PI / 6), y2 * height - tip * Math.sin(angle + Math.PI / 6));
      }
    } else {
      ctx.moveTo(x1 * width, y1 * height);
      for (const [x, y] of points.slice(1)) ctx.lineTo(x * width, y * height);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function StudoraClassroomWhiteboard({ call, bookingId, bookingIds: bookingIdsProp, classroomId: classroomIdProp, userId }) {
  const bookingIds = useMemo(() => bookingIdsProp?.length ? [...new Set(bookingIdsProp)] : bookingId ? [bookingId] : [], [bookingIdsProp, bookingId]);
  const classroomId = classroomIdProp || bookingId;
  const canvasRef = useRef(null);
  const viewportRef = useRef(null);
  const drawingRef = useRef(null);
  const lastBroadcastAtRef = useRef(0);
  const [booking, setBooking] = useState(null);
  const [students, setStudents] = useState([]);
  const [pendingRequests, setPendingRequests] = useState([]);
  const [board, setBoard] = useState(null);
  const [items, setItems] = useState([]);
  const [liveItems, setLiveItems] = useState([]);
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState(3);
  const [text, setText] = useState('');
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [error, setError] = useState('');

  const isTutor = Boolean(booking?.tutor_id && booking.tutor_id === userId);
  const canDraw = isTutor || board?.allowed_student_ids?.includes(userId) === true;
  const visibleItems = items.filter((row) => !row.is_deleted && row.page_number === page);

  const fetchPage = useCallback(async (activeClassroomId, activePage) => {
    const { data, error: queryError } = await supabase.from('classroom_whiteboard_items')
      .select('id, classroom_id, booking_ids, page_number, item, is_deleted, created_by, created_at, updated_at')
      .eq('classroom_id', activeClassroomId).eq('page_number', activePage)
      .order('updated_at', { ascending: true }).limit(1000);
    if (queryError) throw queryError;
    setItems((previous) => {
      const offPage = previous.filter((row) => row.page_number !== activePage);
      return [...offPage, ...(data || [])];
    });
  }, []);

  useEffect(() => {
    if (!bookingIds.length || !classroomId || !userId) return undefined;
    let active = true;
    let channel;
    const initialize = async () => {
      setError('');
      try {
        const { data: bookingRows, error: bookingError } = await supabase.from('tutor_bookings')
          .select('id, student_id, tutor_id, status, payment_status').in('id', bookingIds);
        if (bookingError) throw bookingError;
        const rows = bookingRows || [];
        const tutorId = rows[0]?.tutor_id;
        if (rows.length !== bookingIds.length || rows.some((row) => row.status !== 'confirmed' || row.payment_status !== 'paid' || row.tutor_id !== tutorId)
          || !rows.some((row) => row.tutor_id === userId || row.student_id === userId)) {
          throw new Error('This board is available only to participants in a paid, confirmed tutoring booking.');
        }
        if (!active) return;
        setBooking({ tutor_id: tutorId });
        const studentIds = [...new Set(rows.map((row) => row.student_id))];
        const { data: profiles } = await supabase.from('profiles').select('id, full_name').in('id', studentIds);
        if (!active) return;
        const profileById = new Map((profiles || []).map((profile) => [profile.id, profile.full_name]));
        setStudents(studentIds.map((id) => ({ id, name: profileById.get(id) || 'Booked student' })));
        channel = supabase.channel(`classroom-whiteboard:${classroomId}`)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'classroom_whiteboard_items', filter: `classroom_id=eq.${classroomId}` }, (payload) => {
            const row = payload.new;
            if (!row?.id) return;
            setLiveItems((previous) => previous.filter((item) => item.id !== row.id));
            setItems((previous) => [...previous.filter((item) => item.id !== row.id), row]);
          })
          .on('postgres_changes', { event: '*', schema: 'public', table: 'classroom_whiteboards', filter: `classroom_id=eq.${classroomId}` }, (payload) => {
            if (payload.new?.classroom_id) setBoard(payload.new);
          })
          .subscribe((status) => {
            if (status === 'SUBSCRIBED' && active) void fetchPage(classroomId, page).catch((loadError) => {
              console.warn('[classroom] Whiteboard recovery failed:', loadError?.message || loadError);
              setError('Could not recover the latest board state. Check your connection and retry.');
            });
          });
        const { data: boardData, error: boardError } = await supabase.from('classroom_whiteboards')
          .select('classroom_id, booking_ids, page_count, allowed_student_ids, updated_at').eq('classroom_id', classroomId).maybeSingle();
        if (boardError) throw boardError;
        if (!boardData && tutorId === userId) {
          const { data: created, error: createError } = await supabase.from('classroom_whiteboards')
            .upsert({ classroom_id: classroomId, booking_ids: bookingIds }, { onConflict: 'classroom_id' })
            .select('classroom_id, booking_ids, page_count, allowed_student_ids, updated_at').single();
          if (createError) throw createError;
          if (active) setBoard(created);
        } else if (active) setBoard(boardData);
        await fetchPage(classroomId, page);
      } catch (loadError) {
        console.warn('[classroom] Whiteboard initialization failed:', loadError?.message || loadError);
        if (active) setError(loadError?.message || 'Could not load this classroom board.');
      }
    };
    void initialize();
    return () => {
      active = false;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [bookingIds, classroomId, userId, page, fetchPage]);

  useEffect(() => {
    if (!call || !classroomId || !booking?.tutor_id || !students.length) return undefined;
    const participantIds = [booking.tutor_id, ...students.map((student) => student.id)];
    return call.on('custom', (event) => {
      if (!isAuthorizedClassroomWhiteboardCallEvent(event, { callCid: call.cid, classroomId, bookingIds, participantIds })) return;
      const senderId = event.user.id;
      if (senderId === userId) return;
      const data = event.custom;
      if (data.event === 'drawing-permission-request') {
        if (isTutor && students.some((student) => student.id === senderId)) {
          setPendingRequests((previous) => previous.includes(senderId) ? previous : [...previous, senderId]);
        }
        return;
      }
      if (data.event !== 'stroke' || data.pageNumber !== page || !data.item?.id) return;
      const canSenderDraw = senderId === booking.tutor_id || board?.allowed_student_ids?.includes(senderId);
      if (!canSenderDraw) return;
      setLiveItems((previous) => [...previous.filter((item) => item.id !== data.item.id), data.item]);
    });
  }, [call, classroomId, bookingIds, booking?.tutor_id, board?.allowed_student_ids, students, isTutor, userId, page]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const viewport = viewportRef.current;
    if (!canvas || !viewport) return undefined;
    const paint = () => {
      const bounds = viewport.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(bounds.width * ratio);
      canvas.height = Math.round(bounds.height * ratio);
      const ctx = canvas.getContext('2d');
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, bounds.width, bounds.height);
      const committedIds = new Set(visibleItems.map((row) => row.id));
      for (const row of visibleItems) paintItem(ctx, row.item, bounds.width, bounds.height);
      for (const item of liveItems) if (item.pageNumber === page && !committedIds.has(item.id)) paintItem(ctx, item, bounds.width, bounds.height);
      if (drawingRef.current) paintItem(ctx, drawingRef.current, bounds.width, bounds.height);
    };
    const observer = new ResizeObserver(paint);
    observer.observe(viewport);
    paint();
    return () => observer.disconnect();
  }, [visibleItems, liveItems, page, zoom, pan]);

  const toPoint = (event) => {
    const rect = viewportRef.current.getBoundingClientRect();
    const baseX = (event.clientX - rect.left - pan.x - ((1 - zoom) * rect.width) / 2) / zoom;
    const baseY = (event.clientY - rect.top - pan.y - ((1 - zoom) * rect.height) / 2) / zoom;
    return [Math.max(0, Math.min(1, baseX / rect.width)), Math.max(0, Math.min(1, baseY / rect.height))];
  };

  const persistItem = async (item) => {
    if (!item || !canDraw || !classroomId) return;
    setItems((previous) => [...previous.filter((row) => row.id !== item.id), {
      id: item.id, classroom_id: classroomId, booking_ids: bookingIds, page_number: page, item, created_by: userId, is_deleted: false,
    }]);
    const { error: saveError } = await supabase.from('classroom_whiteboard_items').upsert({
      id: item.id, classroom_id: classroomId, booking_ids: bookingIds, page_number: page, item, created_by: userId, is_deleted: false,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'id' });
    if (saveError) {
      console.warn('[classroom] Whiteboard sync failed:', saveError.message);
      setError('Your drawing could not be synchronized. It remains visible locally; reconnect and try again.');
    } else {
      setError('');
      setItems((previous) => [...previous.filter((row) => row.id !== item.id), {
        id: item.id, classroom_id: classroomId, booking_ids: bookingIds, page_number: page, item, created_by: userId, is_deleted: false,
      }]);
    }
  };

  const broadcastBoardEvent = (event, payload = {}) => {
    if (!call || !classroomId) return;
    void call.sendCustomEvent({ studoraEvent: 'classroom-whiteboard', classroomId, bookingIds, event, ...payload })
      .catch((sendError) => console.warn('[classroom] Live whiteboard update failed:', sendError?.message || sendError));
  };

  const broadcastStroke = (item, force = false) => {
    const now = performance.now();
    if (!force && now - lastBroadcastAtRef.current < 70) return;
    lastBroadcastAtRef.current = now;
    broadcastBoardEvent('stroke', { pageNumber: page, item });
  };

  const onPointerDown = async (event) => {
    if (!canDraw || !canvasRef.current) return;
    if (tool === 'pan' || event.button === 1) {
      drawingRef.current = { panStart: [event.clientX, event.clientY], original: pan };
      canvasRef.current.setPointerCapture(event.pointerId);
      return;
    }
    const point = toPoint(event);
    if (tool === 'text') {
      if (!text.trim()) { setError('Enter text in the text field before placing it.'); return; }
      const item = { id: id(), type: 'text', text: text.trim().slice(0, 300), x: point[0], y: point[1], color, width };
      broadcastStroke(item, true);
      await persistItem(item);
      return;
    }
    const type = tool;
    const item = { id: id(), type, points: [point], color: tool === 'eraser' ? '#ffffff' : color, width: tool === 'eraser' ? width * 4 : width };
    drawingRef.current = item;
    canvasRef.current.setPointerCapture(event.pointerId);
    setItems((previous) => [...previous]);
  };

  const onPointerMove = (event) => {
    const item = drawingRef.current;
    if (!item) return;
    if (item.panStart) {
      setPan({ x: item.original.x + event.clientX - item.panStart[0], y: item.original.y + event.clientY - item.panStart[1] });
      return;
    }
    const point = toPoint(event);
    if (['path', 'pen', 'marker', 'eraser'].includes(item.type) && item.points.length < MAX_STROKE_POINTS) item.points.push(point);
    else if (item.points.length === 1) item.points.push(point);
    else item.points[1] = point;
    setItems((previous) => [...previous]);
    broadcastStroke(item);
  };

  const onPointerUp = async () => {
    const item = drawingRef.current;
    if (!item) return;
    drawingRef.current = null;
    if (item.panStart) return;
    broadcastStroke(item, true);
    await persistItem(item);
  };

  const changePage = async (nextPage) => {
    const count = Math.max(1, Math.min(100, nextPage));
    if (isTutor && count > (board?.page_count || 1)) {
      const { error: updateError } = await supabase.from('classroom_whiteboards').update({ page_count: count, updated_at: new Date().toISOString() }).eq('classroom_id', classroomId);
      if (updateError) { setError('Could not add a whiteboard page.'); return; }
      setBoard((previous) => ({ ...previous, page_count: count }));
    }
    setPage(count);
    try { await fetchPage(classroomId, count); }
    catch (loadError) { setError(loadError.message || 'Could not load this page.'); }
  };

  const changeStudentPermission = async () => {
    const allowed = board?.allowed_student_ids || [];
    const next = allowed.length === students.length ? [] : students.map((student) => student.id);
    const { data, error: updateError } = await supabase.from('classroom_whiteboards')
      .update({ allowed_student_ids: next, updated_at: new Date().toISOString() }).eq('classroom_id', classroomId)
      .select('classroom_id, booking_ids, page_count, allowed_student_ids, updated_at').maybeSingle();
    if (updateError || !data) { setError('Could not change student drawing permissions.'); return; }
    setBoard(data);
    setPendingRequests([]);
  };

  const setStudentPermission = async (studentId, allowed) => {
    const previous = board?.allowed_student_ids || [];
    const next = allowed ? [...new Set([...previous, studentId])] : previous.filter((id) => id !== studentId);
    const { data, error: updateError } = await supabase.from('classroom_whiteboards')
      .update({ allowed_student_ids: next, updated_at: new Date().toISOString() }).eq('classroom_id', classroomId)
      .select('classroom_id, booking_ids, page_count, allowed_student_ids, updated_at').maybeSingle();
    if (updateError || !data) { setError('Could not update that student’s drawing permission.'); return; }
    setBoard(data);
    setPendingRequests((requests) => requests.filter((id) => id !== studentId));
  };

  const requestDrawingPermission = async () => {
    if (!call) { setError('The call connection is still starting. Try again shortly.'); return; }
    try {
      await call.sendCustomEvent({ studoraEvent: 'classroom-whiteboard', event: 'drawing-permission-request', classroomId, bookingIds });
    } catch (requestError) {
      setError(requestError?.message || 'Your permission request could not be sent. Check your connection and retry.');
      return;
    }
    setError('Drawing permission requested from the tutor.');
  };

  const changeDeletedState = async (deleted) => {
    const candidates = deleted
      ? items.filter((row) => row.page_number === page && !row.is_deleted && (isTutor || row.created_by === userId)).slice(-1)
      : items.filter((row) => row.page_number === page && row.is_deleted && (isTutor || row.created_by === userId)).slice(-1);
    const row = candidates[0];
    if (!row) return;
    const { error: updateError } = await supabase.from('classroom_whiteboard_items').update({ is_deleted: deleted, updated_at: new Date().toISOString() }).eq('id', row.id);
    if (updateError) { setError('That board change could not be updated.'); return; }
    setItems((previous) => previous.map((item) => item.id === row.id ? { ...item, is_deleted: deleted } : item));
  };

  const clearPage = async () => {
    if (!isTutor || !window.confirm('Clear this whiteboard page for everyone?')) return;
    const { error: clearError } = await supabase.from('classroom_whiteboard_items').update({ is_deleted: true, updated_at: new Date().toISOString() })
      .eq('classroom_id', classroomId).eq('page_number', page).eq('is_deleted', false);
    if (clearError) { setError('Could not clear the whiteboard page.'); return; }
    setItems((previous) => previous.map((row) => row.page_number === page ? { ...row, is_deleted: true } : row));
  };

  const exportPng = () => {
    const link = document.createElement('a');
    link.download = `studora-whiteboard-page-${page}.png`;
    link.href = canvasRef.current.toDataURL('image/png');
    link.click();
  };

  return (
    <section className="studora-classroom-board" aria-label="Collaborative classroom whiteboard">
      <div className="studora-board-toolbar">
        <div className="studora-board-tools" role="toolbar" aria-label="Whiteboard tools">
          {TOOLS.map((value) => {
            const Icon = ({ pen: Pencil, marker: Pencil, eraser: Eraser, line: Minus, rectangle: Square, circle: Circle, arrow: ArrowRight, text: Type, pan: Hand })[value];
            return <button key={value} type="button" title={value} aria-label={value} aria-pressed={tool === value} className={tool === value ? 'is-active' : ''} onClick={() => setTool(value)} disabled={!canDraw}><Icon size={16} /></button>;
          })}
          <input aria-label="Stroke thickness" type="range" min="1" max="10" value={width} onChange={(event) => setWidth(Number(event.target.value))} disabled={!canDraw} />
          {COLORS.map((value) => <button key={value} type="button" aria-label={`Color ${value}`} aria-pressed={color === value} className="studora-board-color" style={{ '--board-color': value }} onClick={() => setColor(value)} disabled={!canDraw} />)}
          {tool === 'text' && <input aria-label="Whiteboard text" maxLength={300} value={text} onChange={(event) => setText(event.target.value)} placeholder="Text to place" />}
        </div>
        <div className="studora-board-actions">
          <button type="button" onClick={() => void changeDeletedState(true)} disabled={!canDraw} title="Undo"><Undo2 size={16} /></button>
          <button type="button" onClick={() => void changeDeletedState(false)} disabled={!canDraw} title="Redo"><Redo2 size={16} /></button>
          <button type="button" onClick={() => setZoom((value) => Math.max(0.5, value - 0.1))} title="Zoom out"><Minus size={16} /></button>
          <span>{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoom((value) => Math.min(2, value + 0.1))} title="Zoom in"><Plus size={16} /></button>
          <button type="button" onClick={exportPng} title="Export as PNG"><Download size={16} /></button>
          {isTutor && <button type="button" onClick={() => void changeStudentPermission()}>{board?.allowed_student_ids?.length === students.length && students.length ? 'Revoke all' : 'Allow all students'}</button>}
          {isTutor && <button type="button" onClick={() => void clearPage()}>Clear page</button>}
        </div>
      </div>
      {isTutor && pendingRequests.length > 0 && <div className="studora-board-permission-requests" aria-live="polite">
        <span>Drawing requests</span>
        {pendingRequests.map((studentId) => {
          const student = students.find((entry) => entry.id === studentId);
          return <div key={studentId}><span>{student?.name || 'Booked student'}</span><button type="button" onClick={() => void setStudentPermission(studentId, true)}>Grant</button><button type="button" onClick={() => setPendingRequests((requests) => requests.filter((id) => id !== studentId))}>Deny</button></div>;
        })}
      </div>}
      <div className="studora-board-workspace">
        <div className="studora-board-pages">
          <button type="button" aria-label="Previous page" onClick={() => void changePage(page - 1)} disabled={page <= 1}><ArrowLeft size={16} /></button>
          <span>Page {page} / {board?.page_count || 1}</span>
          <button type="button" aria-label={page >= (board?.page_count || 1) ? 'Add page' : 'Next page'} onClick={() => void changePage(page + 1)} disabled={page >= 100 || (page >= (board?.page_count || 1) && !isTutor)}><ArrowRight size={16} /></button>
        </div>
        <div ref={viewportRef} className="studora-board-viewport" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => void onPointerUp()} onPointerCancel={() => void onPointerUp()}>
          <canvas ref={canvasRef} aria-label="Whiteboard canvas" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, cursor: canDraw ? (tool === 'pan' ? 'grab' : 'crosshair') : 'not-allowed' }} />
          {!canDraw && <div className="studora-board-readonly"><MousePointer2 size={15} />{error || 'Waiting for tutor drawing permission'}{!isTutor && !error && <button type="button" onClick={() => void requestDrawingPermission()}>Request drawing</button>}</div>}
          {error && <div className="studora-board-error" role="alert">{error}</div>}
        </div>
      </div>
    </section>
  );
}
