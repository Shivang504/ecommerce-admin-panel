const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const ts = require('typescript');

function load(path, mocks = {}) {
  const { outputText } = ts.transpileModule(readFileSync(resolve(__dirname, '..', path), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function('require', 'exports', outputText)(
    name => Object.hasOwn(mocks, name) ? mocks[name] : require(name),
    exports,
  );
  return exports;
}

const dates = load('lib/order-date-range.ts');
const revenue = load('lib/dashboard-revenue.ts', { '@/lib/order-date-range': dates });

test('custom daily range requires both dates and rejects a reversed range', () => {
  assert.equal(revenue.parseRevenueQuery({ groupBy: 'daily', startDate: '2026-12-01', endDate: null, month: null }).error, 'Enter both a start date and an end date.');
  assert.equal(revenue.parseRevenueQuery({ groupBy: 'daily', startDate: '2026-12-10', endDate: '2026-12-01', month: null }).error, 'End date must be on or after the start date.');
});

test('daily custom range fills every Indian calendar day, including zeros', () => {
  const parsed = revenue.parseRevenueQuery({
    groupBy: 'daily', startDate: '2026-12-01', endDate: '2026-12-03', month: null,
  });
  assert.equal(parsed.error, undefined);
  const series = revenue.fillRevenueSeries(parsed.query.groupBy, parsed.query.start, parsed.query.endExclusive, [
    { _id: '2026-12-02', income: 1200, expense: 80 },
  ]);
  assert.deepEqual(series.map(row => row.month), ['1 Dec', '2 Dec', '3 Dec']);
  assert.deepEqual(series.map(row => row.income), [0, 1200, 0]);
});

test('weekly buckets start on Monday and monthly default still covers 7 months', () => {
  const weekly = revenue.parseRevenueQuery({
    groupBy: 'weekly', startDate: '2026-12-03', endDate: '2026-12-10', month: null,
  });
  const weeks = revenue.listRevenueBuckets('weekly', weekly.query.start, weekly.query.endExclusive);
  assert.deepEqual(weeks.map(row => row.key), ['2026-11-30', '2026-12-07']);

  const monthly = revenue.parseRevenueQuery({ groupBy: 'monthly', startDate: null, endDate: null, month: '2026-12' });
  const months = revenue.listRevenueBuckets('monthly', monthly.query.start, monthly.query.endExclusive);
  assert.equal(months.length, 7);
  assert.equal(months[0].key, '2026-06');
  assert.equal(months[6].key, '2026-12');
});

test('daily view rejects a range longer than 92 days', () => {
  const parsed = revenue.parseRevenueQuery({
    groupBy: 'daily', startDate: '2026-01-01', endDate: '2026-04-10', month: null,
  });
  assert.match(parsed.error, /92 days/);
});
