const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const syncApi = require('../api/sync');

async function authorize(key) {
  const body = new URLSearchParams({ key }).toString();
  const req = Readable.from([Buffer.from(body)]);
  req.url = '/api/sync?op=authorize';
  req.method = 'POST';
  req.headers = {
    origin: 'https://app.test',
    host: 'app.test',
    'x-forwarded-proto': 'https',
  };
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
  await syncApi(req, res);
  return res;
}

test('sync authorization accepts only the configured key and issues an HTTP-only session', async () => {
  const oldKey = process.env.SYNC_KEY;
  process.env.SYNC_KEY = 'test-sync-key';
  try {
    const invalid = await authorize('not-the-key');
    assert.equal(invalid.statusCode, 401);
    const valid = await authorize('test-sync-key');
    assert.equal(valid.statusCode, 200);
    assert.equal(valid.body.authorized, true);
    assert.match(valid.headers['set-cookie'], /HttpOnly/);
    assert.match(valid.headers['set-cookie'], /SameSite=Strict/);
  } finally {
    if (oldKey === undefined) delete process.env.SYNC_KEY;
    else process.env.SYNC_KEY = oldKey;
  }
});
