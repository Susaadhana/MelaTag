// MelaTag demo server. The one rule that matters: finder routes never return guardian details,
// except the phone number, and only if the parent switched that on and a report was made.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');
const store = require('./store');
const push = require('./push');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const HOUR = 3600 * 1000;
const GRACE = 24 * HOUR; // an expired tag can still raise an alert for this long, in case the event ran late
const MAX_LIFE = 7 * 24 * HOUR;
const PAGES = { '/': 'index.html', '/demo': 'demo.html', '/style.css': 'style.css', '/sw.js': 'sw.js' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

// ---------- helpers ----------
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const status = (t) => !t ? 'unknown' : t.safe ? 'safe' : t.cancelled ? 'cancelled' : Date.now() > t.expiresAt + GRACE ? 'expired' : Date.now() > t.expiresAt ? 'grace' : 'active';
const isPhone = (v) => /^\+?[\d\s-]{7,20}$/.test(v);
const text = (v, max) => String(v ?? '').trim().slice(0, max);
class Oops extends Error { constructor(code, msg) { super(msg); this.code = code; } }

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, {
    'Content-Type': type, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN',
  });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 5000) { reject(new Oops(413, 'Too much data')); req.destroy(); } });
    req.on('end', () => {
      try { const v = JSON.parse(raw || '{}'); resolve(v && typeof v === 'object' ? v : {}); }
      catch { reject(new Oops(400, 'Bad request')); }
    });
    req.on('error', reject);
  });
}
function lanAddresses() {
  return Object.entries(os.networkInterfaces())
    .filter(([name]) => !/virtual|vmware|vethernet|docker|wsl/i.test(name))
    .flatMap(([, list]) => list).filter((i) => i.family === 'IPv4' && !i.internal).map((i) => i.address)
    .sort((a, b) => b.startsWith('192.168.') - a.startsWith('192.168.'));
}
// The address that goes in the QR. "localhost" would not work on a phone, so swap in the Wi-Fi address.
function baseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0];
  let host = req.headers.host || `localhost:${PORT}`;
  if (/^(localhost|127\.0\.0\.1)(:|$)/.test(host) && lanAddresses()[0]) host = `${lanAddresses()[0]}:${PORT}`;
  return `${proto}://${host}`;
}
async function guardianTag(req, code) {
  const t = await store.get(code);
  const given = Buffer.from(hash(String(req.headers['x-guardian-key'] || '')));
  if (!t || !crypto.timingSafeEqual(given, Buffer.from(t.keyHash))) throw new Oops(403, 'This guardian link is not valid');
  return t;
}
// Works while the tag is active or in its 24 grace hours. Cancelled tags stop at once.
async function activeTag(code) {
  const t = await store.get(code);
  const s = status(t);
  if (s !== 'active' && s !== 'grace') throw new Oops(410, `This tag is ${s}`);
  return t;
}

// At most 40 new tags an hour from one address, so nobody can flood the public demo.
const made = new Map();
function limit(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0];
  const recent = (made.get(ip) || []).filter((t) => t > Date.now() - HOUR);
  if (recent.length >= 40) throw new Oops(429, 'Too many new tags. Please try again in an hour');
  made.set(ip, [...recent, Date.now()]);
}

// ---------- routes ----------
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const is = (method, re) => req.method === method && p.match(re);
  let m;

  if (req.method === 'GET' && PAGES[p]) return file(res, PAGES[p]);
  if (is('GET', /^\/t\/[\w-]+$/)) return file(res, 'finder.html');
  if (is('GET', /^\/p\/[\w-]+$/)) return file(res, 'print.html');
  if (is('GET', /^\/g\/[\w-]+$/)) return file(res, 'guardian.html');

  if (p === '/healthz') return send(res, 200, { ok: true });

  // Parent creates a tag
  if (is('POST', /^\/api\/tags$/)) {
    const b = await readBody(req);
    const guardian = text(b.guardian, 60);
    const phone = text(b.phone, 20);
    const hours = Number(b.hours);
    if (!guardian) throw new Oops(400, 'Please enter a guardian name');
    if (!isPhone(phone)) throw new Oops(400, 'Please enter a valid phone number');
    if (!(hours >= 1 && hours <= 72)) throw new Oops(400, 'Choose between 1 and 72 hours');
    limit(req);
    const code = crypto.randomBytes(8).toString('base64url');
    const key = crypto.randomBytes(24).toString('base64url');
    await store.add(code, { keyHash: hash(key), guardian, phone, showPhone: b.showPhone === true, scans: 0, lastScan: null, createdAt: Date.now(), expiresAt: Date.now() + hours * HOUR, cancelled: false, reports: [], push: [] });
    return send(res, 201, { code, key });
  }

  // Finder: gets a status and nothing else
  if ((m = is('GET', /^\/api\/t\/([\w-]+)$/))) return send(res, 200, { status: status(await store.get(m[1])) });
  // The finder page calls this once when it opens, so the guardian knows the tag was scanned
  if ((m = is('POST', /^\/api\/t\/([\w-]+)\/scan$/))) {
    await readBody(req);
    const t = await activeTag(m[1]);
    t.scans = (t.scans || 0) + 1;
    t.lastScan = Date.now();
    await store.save(m[1]);
    return send(res, 200, { ok: true });
  }
  if ((m = is('POST', /^\/api\/t\/([\w-]+)\/found$/))) {
    await readBody(req);
    const t = await activeTag(m[1]);
    if (t.reports.length >= 20) throw new Oops(429, 'Too many reports. Please call 112');
    const report = { id: crypto.randomBytes(12).toString('base64url'), at: Date.now(), landmark: '', callback: '', lat: null, lng: null };
    t.reports.push(report);
    await store.save(m[1]);
    push.notify(m[1], t, 'Your child has been found', 'Open MelaTag now. The finder is sharing the place.');
    return send(res, 201, t.showPhone && status(t) === 'active' ? { report: report.id, phone: t.phone } : { report: report.id });
  }
  if ((m = is('POST', /^\/api\/t\/([\w-]+)\/found\/([\w-]+)$/))) {
    const b = await readBody(req);
    const t = await activeTag(m[1]);
    const r = t.reports.find((x) => x.id === m[2]);
    if (!r) throw new Oops(404, 'Report not found');
    const landmark = text(b.landmark, 140);
    const callback = text(b.callback, 20);
    if (callback && !isPhone(callback)) throw new Oops(400, 'Please enter a valid phone number');
    const gps = typeof b.lat === 'number' && typeof b.lng === 'number' && Math.abs(b.lat) <= 90 && Math.abs(b.lng) <= 180;
    if (!landmark && !gps && !callback) throw new Oops(400, 'Please fill this in first');
    const first = !r.landmark && r.lat === null;
    if (callback) r.callback = callback;
    if (landmark) r.landmark = landmark;
    if (gps) { r.lat = b.lat; r.lng = b.lng; }
    await store.save(m[1]);
    if (first && (landmark || gps)) push.notify(m[1], t, 'We know where your child is', 'Open MelaTag to see the place.');
    return send(res, 200, { ok: true });
  }

  // Guardian: needs the private key
  if ((m = is('GET', /^\/api\/g\/([\w-]+)$/))) {
    const t = await guardianTag(req, m[1]);
    const link = `${baseUrl(req)}/t/${m[1]}`;
    return send(res, 200, {
      status: status(t), guardian: t.guardian, phone: t.phone, showPhone: !!t.showPhone, scans: t.scans || 0, lastScan: t.lastScan || null, expiresAt: t.expiresAt, link, pushKey: push.publicKey(),
      qr: await QRCode.toString(link, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }),
      reports: t.reports.map(({ at, landmark, callback, lat, lng }) => ({ at, landmark, callback, lat, lng })).reverse(),
    });
  }
  if ((m = is('POST', /^\/api\/g\/([\w-]+)\/cancel$/))) {
    await readBody(req);
    (await guardianTag(req, m[1])).cancelled = true;
    await store.save(m[1]);
    return send(res, 200, { ok: true });
  }
  // The family is together again: the tag stops, and scanning it says the child is safe
  if ((m = is('POST', /^\/api\/g\/([\w-]+)\/safe$/))) {
    await readBody(req);
    const t = await guardianTag(req, m[1]);
    if (t.cancelled) throw new Oops(410, 'This tag has already stopped');
    t.safe = true;
    t.cancelled = true;
    await store.save(m[1]);
    return send(res, 200, { ok: true });
  }
  if ((m = is('POST', /^\/api\/g\/([\w-]+)\/push$/))) {
    const sub = push.clean((await readBody(req)).subscription);
    const t = await guardianTag(req, m[1]);
    if (!sub) throw new Oops(400, 'This browser can’t receive alerts');
    t.push = [...(t.push || []).filter((x) => x.endpoint !== sub.endpoint), sub].slice(-5);
    await store.save(m[1]);
    return send(res, 200, { ok: true });
  }
  // Same QR, more time. Works after expiry too, but not on a cancelled tag.
  if ((m = is('POST', /^\/api\/g\/([\w-]+)\/extend$/))) {
    const hours = Number((await readBody(req)).hours);
    const t = await guardianTag(req, m[1]);
    if (t.cancelled) throw new Oops(410, 'This tag is cancelled. Please create a new one');
    if (!(hours >= 1 && hours <= 72)) throw new Oops(400, 'Choose between 1 and 72 hours');
    t.expiresAt = Math.min(Math.max(t.expiresAt, Date.now()) + hours * HOUR, Date.now() + MAX_LIFE);
    await store.save(m[1]);
    return send(res, 200, { expiresAt: t.expiresAt });
  }
  throw new Oops(404, 'Not found');
}
function file(res, name) { send(res, 200, fs.readFileSync(path.join(PUBLIC, name)), TYPES[path.extname(name)]); }

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!e.code || typeof e.code !== 'number') console.error(e);
    if (!res.headersSent) send(res, typeof e.code === 'number' ? e.code : 500, { error: typeof e.code === 'number' ? e.message : 'Something went wrong' });
  });
});

async function start(port) {
  await store.init();
  await push.init();
  const purge = () => {
    for (const [ip, times] of made) if (times.every((t) => t < Date.now() - HOUR)) made.delete(ip);
    return store.purge(Date.now() - GRACE).catch((e) => console.error('Clean-up failed:', e.message));
  };
  await purge(); // delete everything about a tag 24 hours after its event ends
  setInterval(purge, HOUR).unref();
  await new Promise((ok, no) => server.on('error', no).listen(port, '0.0.0.0', ok));
}
if (require.main === module) {
  start(PORT).then(() => {
    console.log(`\nMelaTag is running\n  On this laptop:  http://localhost:${PORT}`);
    lanAddresses().forEach((a) => console.log(`  On your phones:  http://${a}:${PORT}   (same Wi-Fi or hotspot)`));
  }).catch((e) => { console.error(e); process.exit(1); });
}
module.exports = { server, start };
