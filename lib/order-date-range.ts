export const ORDER_DATE_TIME_ZONE = 'Asia/Kolkata';

const DAY_MS = 86_400_000;

function parseCalendarDay(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return null;
  const midnightUtc = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(midnightUtc.getTime()) || midnightUtc.toISOString().slice(0, 10) !== value) return null;
  // Indian Standard Time is UTC+05:30. Use the same calendar day on the server and in the table.
  return new Date(`${value}T00:00:00+05:30`);
}

export function parseOrderDateRange(startDate: string | null, endDate: string | null) {
  if (!startDate || !endDate) return { error: 'Enter both a start date and an end date.' } as const;
  const start = parseCalendarDay(startDate);
  const end = parseCalendarDay(endDate);
  if (!start || !end) return { error: 'Enter valid dates.' } as const;
  if (start > end) return { error: 'End date must be on or after the start date.' } as const;
  return { filter: { $gte: start, $lt: new Date(end.getTime() + DAY_MS) } } as const;
}
