const test = require('node:test');
const assert = require('node:assert/strict');
const blob = require('@vercel/blob');
const { createSession } = require('../lib/sync-auth');
const { colomboDate } = require('../lib/prayers-core');

let stored = null;
let etag = '';
let sequence = 0;
const originalGet = blob.get;
const originalPut = blob.put;

blob.get = async () => stored === null ? null : {
  statusCode: 200,
  stream: new Response(stored).body,
  blob: { etag },
};
blob.put = async (pathname, body, options) => {
  if (stored !== null && (!options.ifMatch || options.ifMatch !== etag)) {
    const error = new Error('conflict');
    error.name = 'BlobPreconditionFailedError';
    throw error;
  }
  stored = String(body);
  etag = 'test-etag-' + (++sequence);
  return { etag };
};

const prayersApi = require('../api/prayers');
const syncKey = 'test-profile-sync-key';
const cookie = '__Host-3a_sync_session=' + createSession(syncKey);

function call(method, url, body, authenticated) {
  const headers = {
    origin: 'https://app.test',
    host: 'app.test',
    'x-forwarded-proto': 'https',
  };
  if (authenticated !== false) headers.cookie = cookie;
  const req = {
    method,
    url,
    body,
    headers,
  };
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
  return prayersApi(req, res).then(() => res);
}

test.beforeEach(() => {
  process.env.SYNC_KEY = syncKey;
  delete process.env.ABLY_API_KEY;
  stored = null;
  etag = '';
  sequence = 0;
});

test.after(() => {
  blob.get = originalGet;
  blob.put = originalPut;
});

test('authenticated prayer changes persist, finalize once, and remain locked', async () => {
  const date = colomboDate();
  const changed = await call('POST', '/api/prayers', { action: 'main', date, id: 'fajr', done: true });
  assert.equal(changed.statusCode, 200);
  assert.equal(changed.body.day.main.fajr, true);

  const ended = await call('POST', '/api/prayers', { action: 'finalize', date });
  assert.equal(ended.body.day.award.amount, 5);
  assert.equal(ended.body.awards.length, 1);
  const duplicate = await call('POST', '/api/prayers', { action: 'finalize', date });
  assert.equal(duplicate.body.awards.length, 1);

  const locked = await call('POST', '/api/prayers', { action: 'main', date, id: 'isha', done: true });
  assert.equal(locked.statusCode, 409);
});

test('concurrent changes to different prayers are merged with conditional writes', async () => {
  const date = colomboDate();
  const results = await Promise.all([
    call('POST', '/api/prayers', { action: 'main', date, id: 'fajr', done: true }),
    call('POST', '/api/prayers', { action: 'main', date, id: 'asr', done: true }),
  ]);
  assert.deepEqual(results.map((result) => result.statusCode), [200, 200]);
  const saved = await call('GET', '/api/prayers?op=data&date=' + date);
  assert.equal(saved.body.day.main.fajr, true);
  assert.equal(saved.body.day.main.asr, true);
});

test('prayer API rejects future edits and unauthenticated access', async () => {
  const date = colomboDate();
  const future = new Date(date + 'T12:00:00Z');
  future.setUTCDate(future.getUTCDate() + 1);
  const forbidden = await call('GET', '/api/prayers?op=data', undefined, false);
  assert.equal(forbidden.statusCode, 401);
  const invalidDate = await call('POST', '/api/prayers', {
    action: 'main',
    date: future.toISOString().slice(0, 10),
    id: 'fajr',
    done: true,
  });
  assert.equal(invalidDate.statusCode, 400);
});
