/* 3A Mission cloud sync API (Vercel serverless function).
   A tiny authenticated key/value store on top of Vercel Blob.
   The browser encrypts everything (AES-GCM) before upload, so the blob store only ever holds ciphertext.

   Environment variables (Vercel -> Project -> Settings -> Environment Variables):
     SYNC_KEY               the secret sync key you choose (long random text)
     ABLY_API_KEY           optional server-only Ably key for profile-scoped live notifications
   Blob credentials are resolved by the SDK from the connected store (OIDC or
   BLOB_READ_WRITE_TOKEN).
   A PRIVATE Vercel Blob store connected to the project (Storage -> Create -> Blob -> Private).
   Needs @vercel/blob >= 2.6.1.
*/
const crypto = require('crypto');
const { put, get, list, del } = require('@vercel/blob');
const { SESSION_TTL, createSession, sessionValid, setSessionCookie, syncProfileId } = require('../lib/sync-auth');
const { createTokenRequest, publishChange } = require('../lib/realtime');

const PREFIX = '3a-sync/';
const MAX_BODY = 4 * 1024 * 1024; /* Vercel functions accept at most ~4.5 MB per request */
const NAME_RE = /^[A-Za-z0-9._\/-]{1,160}$/;

function sameOrigin(req) {
  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const protocol = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  if (!origin || !host) return false;
  try { return new URL(origin).origin.toLowerCase() === (protocol + '://' + host).toLowerCase(); } catch (e) { return false; }
}

async function blobReady() {
  try {
    await list({ prefix: PREFIX, limit: 1 });
    return { ready: true, error: '' };
  } catch (e) {
    return { ready: false, error: 'Vercel Blob access failed. Verify that this project is connected to the private Blob store with read/write access.' };
  }
}

function authOk(req) {
  return sessionValid(req);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('Body too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readText(pathname) {
  const r = await get(pathname, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200 || !r.stream) return null;
  return await new Response(r.stream).text();
}

async function removeOne(pathname) {
  try { await del(pathname); return true; } catch (e) { /* fall back to url lookup */ }
  const r = await list({ prefix: pathname, limit: 10 });
  const hit = r.blobs.find((x) => x.pathname === pathname);
  if (hit) { await del(hit.url); return true; }
  return false;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const url = new URL(req.url, 'http://x');
    const op = url.searchParams.get('op') || '';
    const name = url.searchParams.get('name') || '';

    if (op === 'authorize' && req.method === 'POST') {
      const want = process.env.SYNC_KEY;
      if (!want) { res.status(503).json({ error: 'Sync is not configured on the server (SYNC_KEY missing).' }); return; }
      if (!sameOrigin(req)) { res.status(403).json({ error: 'Cross-origin authorization is not allowed.' }); return; }
      const params = new URLSearchParams(await readBody(req));
      const values = params.getAll('key');
      const got = values.length === 1 ? values[0] : '';
      const a = Buffer.from(got);
      const b = Buffer.from(want);
      if (!got || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(401).json({ error: 'Incorrect sync key.' });
        return;
      }
      setSessionCookie(res, createSession(want), SESSION_TTL);
      res.status(200).json({ authorized: true });
      return;
    }

    if (op === 'logout' && req.method === 'POST') {
      setSessionCookie(res, '', 0);
      res.status(200).json({ ok: true });
      return;
    }

    if (op === 'ping') {
      const blob = await blobReady();
      res.status(200).json({
        configured: !!process.env.SYNC_KEY && blob.ready,
        auth: authOk(req),
        blobConfigured: blob.ready,
        realtimeConfigured: !!process.env.ABLY_API_KEY,
        blobError: blob.error,
      });
      return;
    }
    if (!process.env.SYNC_KEY) {
      res.status(503).json({ error: 'Sync is not configured on the server (SYNC_KEY missing).' });
      return;
    }
    if (!authOk(req)) { res.status(401).json({ error: 'Sync authorization required.' }); return; }
    if (op === 'realtime-token' && req.method === 'POST') {
      if (!process.env.ABLY_API_KEY) { res.status(503).json({ error: 'Realtime notifications are not configured.' }); return; }
      const channel = await createTokenRequest(process.env.ABLY_API_KEY, syncProfileId());
      res.status(200).json(channel);
      return;
    }
    if (op === 'get') {
      if (!NAME_RE.test(name)) { res.status(400).json({ error: 'Bad name.' }); return; }
      const result = await get(PREFIX + name, { access: 'private', useCache: false });
      if (!result || result.statusCode !== 200 || !result.stream) { res.status(404).json({ error: 'Not found.' }); return; }
      if (name === 'manifest' && result.blob && result.blob.etag) res.setHeader('ETag', result.blob.etag);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.status(200).send(await new Response(result.stream).text());
      return;
    }

    if (op === 'put' && req.method === 'POST') {
      if (!NAME_RE.test(name)) { res.status(400).json({ error: 'Bad name.' }); return; }
      const body = await readBody(req);
      const isManifest = name === 'manifest';
      const etag = isManifest && req.headers['if-match']
        ? String(req.headers['if-match'])
        : '';
      const versionedManifest = isManifest && req.headers['x-sync-version'] === '2';
      const stored = await put(PREFIX + name, body, {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: !versionedManifest || !!etag,
        contentType: 'text/plain',
        cacheControlMaxAge: 60,
        ...(etag ? { ifMatch: etag } : {}),
      });
      if (isManifest && process.env.ABLY_API_KEY) {
        try {
          await publishChange(process.env.ABLY_API_KEY, syncProfileId(), {
            v: 1,
            type: 'manifest',
            origin: String(req.headers['x-sync-origin'] || '').slice(0, 80),
          });
        } catch (e) {
          console.error('Realtime manifest notification failed.');
        }
      }
      res.status(200).json({ ok: true, bytes: body.length, etag: isManifest ? stored.etag : undefined });
      return;
    }

    if (op === 'del' && req.method === 'POST') {
      const names = JSON.parse((await readBody(req)) || '[]');
      if (!Array.isArray(names) || names.length > 200 || !names.every((n) => NAME_RE.test(n))) {
        res.status(400).json({ error: 'Bad names.' });
        return;
      }
      let removed = 0;
      for (const n of names) {
        if (await removeOne(PREFIX + n)) removed++;
      }
      res.status(200).json({ ok: true, removed });
      return;
    }

    res.status(400).json({ error: 'Unknown operation.' });
  } catch (e) {
    if (e && (e.name === 'BlobPreconditionFailedError' || e.name === 'BlobAlreadyExistsError'
      || e.status === 412 || e.status === 409)) {
      res.status(409).json({ error: 'Manifest changed; retry with the latest version.' });
      return;
    }
    res.status(e && e.status ? e.status : 500).json({ error: String((e && e.message) || e) });
  }
};

module.exports.config = { api: { bodyParser: false } };
