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

test('a same-day range includes the full Indian calendar day', () => {
  const { filter } = dates.parseOrderDateRange('2026-12-04', '2026-12-04');
  assert.equal(filter.$gte.toISOString(), '2026-12-03T18:30:00.000Z');
  assert.equal(filter.$lt.toISOString(), '2026-12-04T18:30:00.000Z');
});

function setup() {
  const actual = { connections: 0, filters: [], skip: null, limit: null };
  const collection = {
    find(filter) {
      actual.filters.push(filter);
      return {
        sort() { return this; },
        skip(value) { actual.skip = value; return this; },
        limit(value) { actual.limit = value; return this; },
        async toArray() { return []; },
      };
    },
    async countDocuments(filter) { actual.filters.push(filter); return 0; },
  };
  const { GET } = load('app/api/admin/orders/route.ts', {
    'next/server': { NextResponse: { json: (body, { status = 200 } = {}) => ({ body, status }) } },
    '@/lib/mongodb': { connectToDatabase: async () => { actual.connections++; return { db: { collection: () => collection } }; } },
    '@/lib/auth': { getUserFromRequest: () => ({ id: 'vendor-id' }), isVendor: () => true },
    '@/lib/order-date-range': dates,
  });
  return { actual, get: query => GET({ url: `http://localhost/api/admin/orders?${query}` }) };
}

test('API rejects incomplete, malformed, and reversed ranges before querying orders', async () => {
  const { actual, get } = setup();
  for (const query of [
    'startDate=2026-12-01', 'endDate=2026-12-08', 'startDate=&endDate=',
    'startDate=2026-02-30&endDate=2026-03-02', 'startDate=2026-12-09&endDate=2026-12-01',
  ]) {
    assert.equal((await get(query)).status, 400, query);
  }
  assert.equal(actual.connections, 0);
});

test('API applies one range to results and count, preserving search, status and pagination', async () => {
  const { actual, get } = setup();
  assert.equal((await get('search=ORD-1&status=delivered&page=2&limit=20&startDate=2026-12-01&endDate=2026-12-04')).status, 200);
  const [results, count] = actual.filters;
  assert.deepEqual(results, count);
  assert.deepEqual(results.createdAt, {
    $gte: new Date('2026-11-30T18:30:00.000Z'),
    $lt: new Date('2026-12-04T18:30:00.000Z'),
  });
  assert.equal(results.orderStatus, 'delivered');
  const cancelled = setup();
  assert.equal((await cancelled.get('status=cancelled')).status, 200);
  assert.equal(cancelled.actual.filters[0].orderStatus, 'cancelled');
  assert.equal(cancelled.actual.filters[0].paymentStatus, undefined);
  assert.equal(results.$or[0].orderNumber.$regex, 'ORD-1');
  assert.equal(results['items.vendorId'], 'vendor-id');
  assert.equal(actual.skip, 20);
  assert.equal(actual.limit, 20);
  const unfiltered = setup();
  assert.equal((await unfiltered.get('')).status, 200);
  assert.equal(unfiltered.actual.filters[0].createdAt, undefined);
});
