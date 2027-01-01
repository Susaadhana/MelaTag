// Phone notifications that arrive even when the parent's page is closed (standard Web Push, no account needed).
const webpush = require('web-push');
const store = require('./store');

// Only real browser push services, so nobody can make our server call other addresses.
const HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
let keys;

async function init() {
  keys = await store.once('vapid', () => webpush.generateVAPIDKeys());
  webpush.setVapidDetails(process.env.PUSH_CONTACT || 'https://github.com/Susaadhana/MelaTag', keys.publicKey, keys.privateKey);
}
function clean(s) {
  try {
    const u = new URL(s.endpoint);
    const ok = u.protocol === 'https:' && !u.port && HOSTS.some((h) => h.test(u.hostname));
    const { p256dh, auth } = s.keys;
    if (!ok || !/^[\w-]{80,100}=*$/.test(p256dh) || !/^[\w-]{20,30}=*$/.test(auth) || u.href.length > 1000) return null;
    return { endpoint: u.href, keys: { p256dh, auth } };
  } catch { return null; }
}
// Never throws: a failed notification must not stop the finder's report.
async function notify(code, tag, title, body) {
  await Promise.all((tag.push || []).map(async (s) => {
    try { await module.exports.send(s, JSON.stringify({ code, title, body })); }
    catch (e) {
      console.error('Push failed:', e.statusCode || e.message);
      if (e.statusCode === 404 || e.statusCode === 410) tag.push = tag.push.filter((x) => x.endpoint !== s.endpoint);
    }
  }));
}
module.exports = {
  init, clean, notify, publicKey: () => keys.publicKey,
  send: (s, payload) => webpush.sendNotification(s, payload, { TTL: 3600, urgency: 'high', timeout: 8000 }),
};
