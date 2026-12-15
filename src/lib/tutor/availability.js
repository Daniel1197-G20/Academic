// Availability rows are stored as wall-clock hours. The booking RPC interprets
// them in Africa/Lagos, so the booking form must use that same calendar too.
export const TUTOR_AVAILABILITY_TIME_ZONE = 'Africa/Lagos';

export function availabilityDayForDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return null;
  const [year, month, day] = date.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return parsed.getUTCDay();
}

// Convert a selected tutor-local wall time to an unambiguous instant before
// sending it to the RPC. This avoids interpreting input[type=date/time] in the
// student's browser timezone and then validating it as a Lagos time.
export function tutorLocalDateTimeToIso(date, time, timeZone = TUTOR_AVAILABILITY_TIME_ZONE) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  const timeMatch = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(time || ''));
  if (!match || !timeMatch) return null;
  const [, yearText, monthText, dayText] = match;
  const [, hourText, minuteText, secondText = '00'] = timeMatch;
  const target = Date.UTC(+yearText, +monthText - 1, +dayText, +hourText, +minuteText, +secondText);
  const valid = new Date(target);
  if (valid.getUTCFullYear() !== +yearText || valid.getUTCMonth() !== +monthText - 1 || valid.getUTCDate() !== +dayText
    || +hourText > 23 || +minuteText > 59 || +secondText > 59) return null;

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  let instant = target;
  // Correct the UTC guess using the timezone's rendered wall-clock value.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(instant)).map(({ type, value }) => [type, value]));
    const rendered = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    const correction = target - rendered;
    if (!correction) break;
    instant += correction;
  }
  const resolved = new Date(instant);
  const local = Object.fromEntries(formatter.formatToParts(resolved).map(({ type, value }) => [type, value]));
  // Reject nonexistent wall times in zones that observe daylight saving.
  if (+local.year !== +yearText || +local.month !== +monthText || +local.day !== +dayText
    || +local.hour !== +hourText || +local.minute !== +minuteText || +local.second !== +secondText) return null;
  return resolved.toISOString();
}

export function isSessionWithinAvailability(rows, date, time, durationHours) {
  const day = availabilityDayForDate(date);
  const match = /^(\d{2}):(\d{2})$/.exec(String(time || '').slice(0, 5));
  if (day === null || !match || !Number.isInteger(Number(durationHours)) || durationHours <= 0) return false;
  const start = Number(match[1]) * 60 + Number(match[2]);
  if (start >= 1440 || Number(match[2]) > 59) return false;
  const end = start + Number(durationHours) * 60;
  return (rows || []).some((range) => {
    if (range.is_active === false || Number(range.day_of_week) !== day) return false;
    const parseMinutes = (value) => {
      const parsed = /^(\d{2}):(\d{2})/.exec(String(value || ''));
      return parsed ? Number(parsed[1]) * 60 + Number(parsed[2]) : NaN;
    };
    const opens = parseMinutes(range.start_time);
    const closes = parseMinutes(range.end_time);
    // Overnight ranges are not supported by the existing schema/UI validation.
    return Number.isFinite(opens) && Number.isFinite(closes) && opens < closes && start >= opens && end <= closes;
  });
}

export function validateAvailabilityRange(rows, day, start, end) {
  if (!start || !end || start >= end) return 'Choose an end time after the start time.';
  const overlaps = rows.some((row) => row.is_active
    && Number(row.day_of_week) === Number(day)
    && start < String(row.end_time).slice(0, 5)
    && end > String(row.start_time).slice(0, 5));
  return overlaps ? 'This time overlaps another active range for that day.' : '';
}
