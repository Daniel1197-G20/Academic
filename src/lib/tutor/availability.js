export function validateAvailabilityRange(rows, day, start, end) {
  if (!start || !end || start >= end) return 'Choose an end time after the start time.';
  const overlaps = rows.some((row) => row.is_active
    && Number(row.day_of_week) === Number(day)
    && start < String(row.end_time).slice(0, 5)
    && end > String(row.start_time).slice(0, 5));
  return overlaps ? 'This time overlaps another active range for that day.' : '';
}
