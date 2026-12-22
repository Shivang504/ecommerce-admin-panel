import { parseOrderDateRange } from '@/lib/order-date-range';

export const REVENUE_GROUPINGS = ['daily', 'weekly', 'monthly'] as const;
export type RevenueGroupBy = (typeof REVENUE_GROUPINGS)[number];

const DAY_MS = 86_400_000;
const MAX_BUCKETS: Record<RevenueGroupBy, number> = {
  daily: 92,
  weekly: 53,
  monthly: 36,
};

export type RevenuePoint = { month: string; income: number; expense: number };

export type RevenueQuery = {
  groupBy: RevenueGroupBy;
  start: Date;
  endExclusive: Date;
  rangeLabel: string;
};

function pad2(value: number) {
  return String(value).padStart(2, '0');
}

function indiaDayKey(date: Date) {
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function parseIndiaDay(value: string) {
  return new Date(`${value}T00:00:00+05:30`);
}

function addDays(date: Date, days: number) {
  return new Date(date.getTime() + days * DAY_MS);
}

function mondayOf(dayKey: string) {
  const date = parseIndiaDay(dayKey);
  const weekday = new Date(`${dayKey}T12:00:00+05:30`).getUTCDay();
  const offset = weekday === 0 ? 6 : weekday - 1;
  return addDays(date, -offset);
}

function monthStart(year: number, monthIndex: number) {
  return parseIndiaDay(`${year}-${pad2(monthIndex + 1)}-01`);
}

function formatDayLabel(dayKey: string) {
  return parseIndiaDay(dayKey).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });
}

function formatMonthLabel(monthKey: string) {
  const [year, month] = monthKey.split('-').map(Number);
  const date = monthStart(year, month - 1);
  return `${date.toLocaleDateString('en-US', { month: 'short', timeZone: 'Asia/Kolkata' })} '${String(year).slice(-2)}`;
}

export function isRevenueGroupBy(value: string | null): value is RevenueGroupBy {
  return REVENUE_GROUPINGS.includes(value as RevenueGroupBy);
}

export function defaultRevenueRange(groupBy: RevenueGroupBy, monthKey: string | null, now = new Date()) {
  const todayKey = indiaDayKey(now);
  const selectedMonth = monthKey && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey) ? monthKey : todayKey.slice(0, 7);
  const [year, month] = selectedMonth.split('-').map(Number);
  const monthEndExclusive = monthStart(month === 12 ? year + 1 : year, month === 12 ? 0 : month);
  const todayEndExclusive = addDays(parseIndiaDay(todayKey), 1);
  const rangeEnd = monthEndExclusive < todayEndExclusive ? monthEndExclusive : todayEndExclusive;

  if (groupBy === 'monthly') {
    const startMonthIndex = month - 7;
    const startYear = year + Math.floor(startMonthIndex / 12);
    const normalizedMonth = ((startMonthIndex % 12) + 12) % 12;
    return {
      start: monthStart(startYear, normalizedMonth),
      endExclusive: rangeEnd,
      rangeLabel: `Last 7 months through ${monthStart(year, month - 1).toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      })}`,
    };
  }

  const days = groupBy === 'daily' ? 30 : 84;
  const start = addDays(rangeEnd, -days);
  return {
    start,
    endExclusive: rangeEnd,
    rangeLabel: groupBy === 'daily' ? 'Last 30 days' : 'Last 12 weeks',
  };
}

export function parseRevenueQuery(params: {
  groupBy: string | null;
  startDate: string | null;
  endDate: string | null;
  month: string | null;
}): { query: RevenueQuery } | { error: string } {
  const groupBy = params.groupBy == null || params.groupBy === '' ? 'monthly' : params.groupBy;
  if (!isRevenueGroupBy(groupBy)) return { error: 'Choose daily, weekly, or monthly.' };

  const hasStart = Boolean(params.startDate);
  const hasEnd = Boolean(params.endDate);
  if (hasStart || hasEnd) {
    const range = parseOrderDateRange(params.startDate, params.endDate);
    if (range.error) return { error: range.error };
    const buckets = listRevenueBuckets(groupBy, range.filter.$gte, range.filter.$lt);
    if (buckets.length > MAX_BUCKETS[groupBy]) {
      return {
        error:
          groupBy === 'daily'
            ? 'Daily view can cover 92 days. Pick a shorter range, or switch to weekly or monthly.'
            : groupBy === 'weekly'
              ? 'Weekly view can cover 53 weeks. Pick a shorter range, or switch to monthly.'
              : 'Monthly view can cover 36 months. Pick a shorter range.',
      };
    }
    return {
      query: {
        groupBy,
        start: range.filter.$gte,
        endExclusive: range.filter.$lt,
        rangeLabel: `${params.startDate} to ${params.endDate}`,
      },
    };
  }

  const fallback = defaultRevenueRange(groupBy, params.month);
  return { query: { groupBy, ...fallback } };
}

export function listRevenueBuckets(groupBy: RevenueGroupBy, start: Date, endExclusive: Date) {
  const buckets: Array<{ key: string; label: string }> = [];
  if (groupBy === 'monthly') {
    let cursor = parseIndiaDay(`${indiaDayKey(start).slice(0, 7)}-01`);
    while (cursor < endExclusive) {
      const key = indiaDayKey(cursor).slice(0, 7);
      buckets.push({ key, label: formatMonthLabel(key) });
      const [year, month] = key.split('-').map(Number);
      cursor = monthStart(month === 12 ? year + 1 : year, month === 12 ? 0 : month);
    }
    return buckets;
  }

  let cursor = groupBy === 'weekly' ? mondayOf(indiaDayKey(start)) : parseIndiaDay(indiaDayKey(start));
  const step = groupBy === 'weekly' ? 7 : 1;
  while (cursor < endExclusive) {
    const key = indiaDayKey(cursor);
    buckets.push({
      key,
      label: groupBy === 'weekly' ? `Week of ${formatDayLabel(key)}` : formatDayLabel(key),
    });
    cursor = addDays(cursor, step);
  }
  return buckets;
}

export function revenueBucketExpression(groupBy: RevenueGroupBy) {
  const dateExpr = {
    $cond: [{ $eq: [{ $type: '$createdAt' }, 'string'] }, { $toDate: '$createdAt' }, '$createdAt'],
  };
  if (groupBy === 'monthly') {
    return { $dateToString: { format: '%Y-%m', date: dateExpr, timezone: 'Asia/Kolkata' } };
  }
  if (groupBy === 'daily') {
    return { $dateToString: { format: '%Y-%m-%d', date: dateExpr, timezone: 'Asia/Kolkata' } };
  }
  return {
    $dateToString: {
      format: '%Y-%m-%d',
      date: {
        $dateSubtract: {
          startDate: dateExpr,
          unit: 'day',
          amount: {
            $mod: [{ $add: [{ $dayOfWeek: { date: dateExpr, timezone: 'Asia/Kolkata' } }, 5] }, 7],
          },
          timezone: 'Asia/Kolkata',
        },
      },
      timezone: 'Asia/Kolkata',
    },
  };
}

export function fillRevenueSeries(
  groupBy: RevenueGroupBy,
  start: Date,
  endExclusive: Date,
  rows: Array<{ _id: string; income: number; expense: number }>,
): RevenuePoint[] {
  const totals = new Map(rows.map(row => [row._id, row]));
  return listRevenueBuckets(groupBy, start, endExclusive).map(bucket => ({
    month: bucket.label,
    income: totals.get(bucket.key)?.income || 0,
    expense: totals.get(bucket.key)?.expense || 0,
  }));
}
