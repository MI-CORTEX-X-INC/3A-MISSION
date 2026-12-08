const crypto = require('crypto');

const SESSION_COOKIE = '__Host-3a_sync_session';
const SESSION_TTL = 365 * 24 * 60 * 60;

function base64url(value) {
  return Buffer.from(value).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function fromBase64url(value) {
  return Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function sessionCookie(req) {
  const cookies = String(req.headers.cookie || '').split(';');
  const pair = cookies.map((part) => part.trim()).find((part) => part.startsWith(SESSION_COOKIE + '='));
  return pair ? pair.slice(SESSION_COOKIE.length + 1) : '';
}

function sessionValid(req, secret) {
  secret = secret || process.env.SYNC_KEY;
  const token = sessionCookie(req);
  if (!secret || !token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;

  const expected = crypto.createHmac('sha256', secret).update(parts[0]).digest();
  const actual = fromBase64url(parts[1]);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return false;

  try {
    const payload = JSON.parse(fromBase64url(parts[0]).toString('utf8'));
    return payload.v === 1 && typeof payload.sid === 'string'
      && Number.isSafeInteger(payload.exp) && payload.exp > Math.floor(Date.now() / 1000);
  } catch (e) {
    return false;
  }
}

function createSession(secret) {
  const payload = base64url(JSON.stringify({
    v: 1,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL,
    sid: crypto.randomBytes(16).toString('base64url'),
  }));
  const signature = base64url(crypto.createHmac('sha256', secret).update(payload).digest());
  return payload + '.' + signature;
}

function setSessionCookie(res, value, maxAge) {
  res.setHeader('Set-Cookie', SESSION_COOKIE + '=' + value + '; Path=/; Max-Age=' + maxAge + '; HttpOnly; Secure; SameSite=Strict');
}

function syncProfileId(secret) {
  secret = secret || process.env.SYNC_KEY;
  if (!secret) throw new Error('Sync authorization is not configured.');
  return crypto.createHmac('sha256', secret).update('3a-mission-profile-v1').digest('hex');
}

module.exports = { SESSION_TTL, createSession, sessionValid, setSessionCookie, syncProfileId };
