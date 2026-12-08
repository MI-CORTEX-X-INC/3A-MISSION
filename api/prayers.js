const crypto = require('crypto');
const { get, put } = require('@vercel/blob');
const { sessionValid, syncProfileId } = require('../lib/sync-auth');
const { publishChange } = require('../lib/realtime');
const { applyAction, colomboDate, emptyDay, finalize, validDate } = require('../lib/prayers-core');

const MAX_STORED_BYTES = 4 * 1024 * 1024;

function sameOrigin(req) {
  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const protocol = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  if (!origin || !host) return false;
  try { return new URL(origin).origin.toLowerCase() === (protocol + '://' + host).toLowerCase(); } catch (e) { return false; }
}

function storageKey(secret) {
  return crypto.createHmac('sha256', secret).update('3a-prayers-storage-v1').digest();
}

function encode(data, secret, profileId) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', storageKey(secret), iv);
  cipher.setAAD(Buffer.from(profileId));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
    data: ciphertext.toString('base64url'),
  });
}

function decode(text, secret, profileId) {
  if (Buffer.byteLength(text) > MAX_STORED_BYTES) throw new Error('Stored prayer data is too large.');
  const envelope = JSON.parse(text);
  if (!envelope || envelope.v !== 1 || !envelope.iv || !envelope.tag || !envelope.data) throw new Error('Stored prayer data is invalid.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', storageKey(secret), Buffer.from(envelope.iv, 'base64url'));
  decipher.setAAD(Buffer.from(profileId));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'));
  const plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64url')), decipher.final()]);
  const data = JSON.parse(plaintext.toString('utf8'));
  if (!data || data.v !== 1 || !data.days || !data.awards) throw new Error('Stored prayer data is invalid.');
  return data;
}

async function readLedger(pathname, secret, profileId) {
  const result = await get(pathname, { access: 'private', useCache: false });
  if (!result || result.statusCode !== 200 || !result.stream) {
    return { data: { v: 1, days: {}, awards: {} }, etag: null };
  }
  const text = await new Response(result.stream).text();
  return { data: decode(text, secret, profileId), etag: result.blob.etag };
}

function isConflict(error) {
  return error && (error.status === 409 || error.status === 412
    || error.name === 'BlobPreconditionFailedError' || error.name === 'BlobAlreadyExistsError');
}

async function mutateLedger(pathname, secret, profileId, mutate) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await readLedger(pathname, secret, profileId);
    const result = mutate(current.data);
    if (!result.changed) return { data: current.data, value: result.value, changed: false };
    try {
      await put(pathname, encode(result.data, secret, profileId), {
        access: 'private',
        addRandomSuffix: false,
        allowOverwrite: !!current.etag,
        contentType: 'application/json',
        ...(current.etag ? { ifMatch: current.etag } : {}),
      });
      return { data: result.data, value: result.value, changed: true };
    } catch (error) {
      if (!isConflict(error)) throw error;
    }
  }
  const error = new Error('Prayer data changed repeatedly. Please try again.');
  error.status = 409;
  throw error;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!process.env.SYNC_KEY) { res.status(503).json({ error: 'Sync is not configured.' }); return; }
  if (!sessionValid(req)) { res.status(401).json({ error: 'Sync authorization required.' }); return; }

  const profileId = syncProfileId();
  const pathname = '3a-prayers/' + profileId + '/ledger';
  const currentDate = colomboDate();

  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && url.searchParams.get('op') === 'data') {
      const date = url.searchParams.get('date') || currentDate;
      if (!validDate(date) || date > currentDate) { res.status(400).json({ error: 'Invalid prayer date.' }); return; }
      const ledger = await readLedger(pathname, process.env.SYNC_KEY, profileId);
      res.status(200).json({
        date,
        currentDate,
        day: ledger.data.days[date] || emptyDay(),
        awards: Object.values(ledger.data.awards),
      });
      return;
    }

    if (req.method !== 'POST' || !sameOrigin(req)) {
      res.status(403).json({ error: 'Request is not allowed.' });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const date = body.date;
    if (!validDate(date) || date !== currentDate) { res.status(400).json({ error: 'Only the current Colombo date can be changed.' }); return; }

    const result = await mutateLedger(pathname, process.env.SYNC_KEY, profileId, (ledger) => {
      ledger.days[date] = ledger.days[date] || emptyDay();
      if (body.action === 'finalize') {
        const ended = finalize(ledger.days[date], date);
        if (!ended.created) return { data: ledger, value: ended.day, changed: false };
        ledger.days[date] = ended.day;
        ledger.awards[ended.day.award.id] = ended.day.award;
        return { data: ledger, value: ended.day, changed: true };
      }
      const updated = applyAction(ledger.days[date], Object.assign({}, body, { type: body.action }));
      ledger.days[date] = updated;
      return { data: ledger, value: updated, changed: true };
    });

    let notified = false;
    if (result.changed && process.env.ABLY_API_KEY) {
      try {
        notified = await publishChange(process.env.ABLY_API_KEY, profileId, {
          v: 1,
          type: 'prayers',
          date,
          origin: String(req.headers['x-sync-origin'] || '').slice(0, 80),
        });
      } catch (error) {
        console.error('Prayer realtime notification failed.');
      }
    }

    res.status(200).json({ date, currentDate, day: result.value, awards: Object.values(result.data.awards), notified });
  } catch (error) {
    const status = error && Number.isInteger(error.status) ? error.status : 503;
    const responseStatus = [400, 404, 409].includes(status) ? status : 503;
    if (responseStatus === 503) console.error('Prayer data request failed.', { status, code: error && error.code });
    res.status(responseStatus).json({
      error: responseStatus < 500 ? error.message : 'Prayer data is temporarily unavailable.',
    });
  }
};

module.exports.config = { api: { bodyParser: { sizeLimit: '32kb' } } };
