const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const blob = require('@vercel/blob');
const { createSession } = require('../lib/sync-auth');

let manifest = null;
let etag = '';
let sequence = 0;
const originalGet = blob.get;
const originalPut = blob.put;

blob.get = async () => manifest === null ? null : {
  statusCode: 200,
  stream: new Response(manifest).body,
  blob: { etag },
};
blob.put = async (pathname, body, options) => {
  if (manifest !== null && (!options.allowOverwrite || (options.ifMatch && options.ifMatch !== etag))) {
    const error = new Error('conflict');
    error.name = 'BlobPreconditionFailedError';
    throw error;
  }
  manifest = String(body);
  etag = 'manifest-etag-' + (++sequence);
  return { etag };
};

const syncApi = require('../api/sync');
const syncKey = 'test-manifest-sync-key';
const cookie = '__Host-3a_sync_session=' + createSession(syncKey);

function call(method, url, body, extraHeaders) {
  const req = method === 'POST' ? Readable.from([Buffer.from(body || '')]) : {};
  req.url = url;
  req.method = method;
  req.headers = Object.assign({ cookie }, extraHeaders || {});
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    send(value) { this.body = value; return this; },
  };
  return syncApi(req, res).then(() => res);
}

test.beforeEach(() => {
  process.env.SYNC_KEY = syncKey;
  delete process.env.ABLY_API_KEY;
  manifest = null;
  etag = '';
  sequence = 0;
});

test.after(() => {
  blob.get = originalGet;
  blob.put = originalPut;
});

test('manifest writes use ETags and reject stale concurrent updates', async () => {
  const first = await call('POST', '/api/sync?op=put&name=manifest', 'first', { 'x-sync-version': '2' });
  assert.equal(first.statusCode, 200);
  const firstEtag = first.body.etag;
  assert.equal(typeof firstEtag, 'string');

  const current = await call('GET', '/api/sync?op=get&name=manifest');
  assert.equal(current.body, 'first');
  assert.equal(current.headers.etag, firstEtag);

  const second = await call('POST', '/api/sync?op=put&name=manifest', 'second', {
    'x-sync-version': '2',
    'if-match': firstEtag,
  });
  assert.equal(second.statusCode, 200);

  const stale = await call('POST', '/api/sync?op=put&name=manifest', 'stale', {
    'x-sync-version': '2',
    'if-match': firstEtag,
  });
  assert.equal(stale.statusCode, 409);
  assert.equal(manifest, 'second');
});

test('legacy sync clients retain their existing overwrite contract', async () => {
  await call('POST', '/api/sync?op=put&name=manifest', 'old version');
  const replacement = await call('POST', '/api/sync?op=put&name=manifest', 'replacement');
  assert.equal(replacement.statusCode, 200);
  assert.equal(manifest, 'replacement');
});
