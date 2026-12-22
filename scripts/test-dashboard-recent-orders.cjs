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
const recent = load('lib/dashboard-recent-orders.ts', { '@/lib/order-date-range': dates });

test('recent orders date search requires both dates and rejects a reversed range', () => {
  assert.equal(recent.parseRecentOrdersRange('2026-12-01', null).error, 'Enter both a start date and an end date.');
  assert.equal(recent.parseRecentOrdersRange('2026-12-10', '2026-12-01').error, 'End date must be on or after the start date.');
});

test('recent orders date search uses the full Indian calendar day', () => {
  const parsed = recent.parseRecentOrdersRange('2026-12-02', '2026-12-04');
  assert.equal(parsed.error, undefined);
  assert.deepEqual(parsed.filter.createdAt, {
    $gte: new Date('2026-12-01T18:30:00.000Z'),
    $lt: new Date('2026-12-04T18:30:00.000Z'),
  });
  assert.equal(recent.formatRecentOrderDate(new Date('2026-12-03T20:00:00.000Z')), '04 Dec 2026');
});

test('recent orders API rejects incomplete ranges before querying and returns the latest 10', async () => {
  const actual = { connections: 0, filter: null, limit: null };
  const collection = {
    find(filter) {
      actual.filter = filter;
      return {
        sort() { return this; },
        limit(value) { actual.limit = value; return this; },
        project() { return this; },
        async toArray() {
          return [{
            _id: { toString: () => 'abcdef123456' },
            orderNumber: 'ORD-1',
            customerName: 'Kevin D',
            items: [{ productName: 'Mask' }],
            pricing: { total: 499 },
            orderStatus: 'cancelled',
            createdAt: new Date('2026-12-03T20:00:00.000Z'),
          }];
        },
      };
    },
  };
  const { GET } = load('app/api/admin/dashboard/recent-orders/route.ts', {
    'next/server': { NextResponse: { json: (body, init = {}) => ({ body, status: init.status || 200 }) } },
    '@/lib/mongodb': { connectToDatabase: async () => { actual.connections++; return { db: { collection: () => collection } }; } },
    '@/lib/auth': { getUserFromRequest: () => ({ id: 'admin' }), isAdmin: () => true },
    '@/lib/dashboard-recent-orders': recent,
  });

  const missing = await GET({ nextUrl: { searchParams: new URLSearchParams('startDate=2026-12-01') } });
  assert.equal(missing.status, 400);
  assert.equal(actual.connections, 0);

  const ok = await GET({ nextUrl: { searchParams: new URLSearchParams('startDate=2026-12-02&endDate=2026-12-04') } });
  assert.equal(ok.status, 200);
  assert.equal(actual.limit, 10);
  assert.deepEqual(actual.filter.createdAt, {
    $gte: new Date('2026-12-01T18:30:00.000Z'),
    $lt: new Date('2026-12-04T18:30:00.000Z'),
  });
  assert.equal(ok.body.recentOrders[0].date, '04 Dec 2026');
  assert.equal(ok.body.rangeLabel, '2026-12-02 to 2026-12-04');
});
