const test = require('node:test');
const assert = require('node:assert');
const os = require('os'), path = require('path'), fs = require('fs');
const DATA = path.join(os.tmpdir(), `melatag-${process.pid}.json`);
process.env.DATA_FILE = DATA;
const { server, start } = require('./server');
const store = require('./store');
const push = require('./push');
let base;
const call = async (method, url, body, headers) => {
  const r = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) });
  const raw = await r.text();
  return { code: r.status, raw, body: JSON.parse(raw) };
};
const make = async () => (await call('POST', '/api/tags', { guardian: 'Test Parent', phone: '9999900000', hours: 6 })).body;
test.before(async () => { await start(0); base = `http://127.0.0.1:${server.address().port}`; });
test.after(async () => { server.close(); await store.close(); fs.rmSync(DATA, { force: true }); });

test('a report reaches the guardian with the landmark', async () => {
  const { code, key } = await make();
  const { body } = await call('POST', `/api/t/${code}/found`, {});
  await call('POST', `/api/t/${code}/found/${body.report}`, { landmark: 'Near Gate 2' });
  const g = await call('GET', `/api/g/${code}`, null, { 'x-guardian-key': key });
  assert.equal(g.body.reports[0].landmark, 'Near Gate 2');
});
test('the finder never receives guardian details', async () => {
  const { code } = await make();
  const a = await call('GET', `/api/t/${code}`);
  const b = await call('POST', `/api/t/${code}/found`, {});
  assert.deepEqual(a.body, { status: 'active' });
  assert.doesNotMatch(a.raw + b.raw, /Test Parent|9999900000/);
});
test('the number is shown only if the parent allows it, and only after a report', async () => {
  const { code } = (await call('POST', '/api/tags', { guardian: 'Test Parent', phone: '9999900000', hours: 6, showPhone: true })).body;
  assert.doesNotMatch((await call('GET', `/api/t/${code}`)).raw, /9999900000/);
  assert.equal((await call('POST', `/api/t/${code}/found`, {})).body.phone, '9999900000');
});
test('scans, GPS and the finder number reach the guardian', async () => {
  const { code, key } = await make();
  await call('POST', `/api/t/${code}/scan`, {});
  const { body } = await call('POST', `/api/t/${code}/found`, {});
  const url = `/api/t/${code}/found/${body.report}`;
  await call('POST', url, { lat: 17.385, lng: 78.4867 });
  await call('POST', url, { callback: '88888 00000' });
  assert.equal((await call('POST', url, { callback: 'abc' })).code, 400);
  const g = (await call('GET', `/api/g/${code}`, null, { 'x-guardian-key': key })).body;
  assert.equal(g.scans, 1);
  assert.deepEqual([g.reports[0].lat, g.reports[0].callback], [17.385, '88888 00000']);
});
test('guardian data needs the private key', async () => {
  const { code } = await make();
  assert.equal((await call('GET', `/api/g/${code}`)).code, 403);
  assert.equal((await call('POST', `/api/g/${code}/cancel`, {}, { 'x-guardian-key': 'wrong' })).code, 403);
});
test('a cancelled tag stops working', async () => {
  const { code, key } = await make();
  await call('POST', `/api/g/${code}/cancel`, {}, { 'x-guardian-key': key });
  assert.equal((await call('GET', `/api/t/${code}`)).body.status, 'cancelled');
  assert.equal((await call('POST', `/api/t/${code}/found`, {})).code, 410);
});
const jump = (t, hours) => { const later = Date.now() + hours * 3600 * 1000; t.mock.method(Date, 'now', () => later); };
test('an expired tag still alerts for 24 hours, without showing the number', async (t) => {
  const { code } = (await call('POST', '/api/tags', { guardian: 'Test Parent', phone: '9999900000', hours: 6, showPhone: true })).body;
  jump(t, 7);
  const r = await call('POST', `/api/t/${code}/found`, {});
  assert.equal(r.code, 201);
  assert.equal(r.body.phone, undefined);
});
test('after the 24 grace hours the tag is dead', async (t) => {
  const { code } = await make();
  jump(t, 31);
  assert.equal((await call('POST', `/api/t/${code}/found`, {})).code, 410);
});
test('the guardian can add time, even after expiry, but not to a cancelled tag', async (t) => {
  const { code, key } = await make();
  const h = { 'x-guardian-key': key };
  assert.equal((await call('POST', `/api/g/${code}/extend`, { hours: 6 })).code, 403);
  jump(t, 7);
  await call('POST', `/api/g/${code}/extend`, { hours: 6 }, h);
  assert.equal((await call('GET', `/api/t/${code}`)).body.status, 'active');
  await call('POST', `/api/g/${code}/cancel`, {}, h);
  assert.equal((await call('POST', `/api/g/${code}/extend`, { hours: 6 }, h)).code, 410);
});
test('the guardian can mark the child safe, and the tag then stops', async () => {
  const { code, key } = await make();
  assert.equal((await call('POST', `/api/g/${code}/safe`, {})).code, 403);
  await call('POST', `/api/g/${code}/safe`, {}, { 'x-guardian-key': key });
  assert.equal((await call('GET', `/api/t/${code}`)).body.status, 'safe');
  assert.equal((await call('POST', `/api/t/${code}/found`, {})).code, 410);
});
test('phone alerts go only to real push services and hold no personal details', async (t) => {
  const { code, key } = await make();
  const h = { 'x-guardian-key': key };
  const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };
  const sent = [];
  t.mock.method(push, 'send', async (s, payload) => { sent.push([s.endpoint, payload]); });
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://fcm.googleapis.com.evil.com/x']) {
    assert.equal((await call('POST', `/api/g/${code}/push`, { subscription: { endpoint, keys } }, h)).code, 400);
  }
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys };
  assert.equal((await call('POST', `/api/g/${code}/push`, { subscription })).code, 403);
  assert.equal((await call('POST', `/api/g/${code}/push`, { subscription }, h)).code, 200);
  const { body } = await call('POST', `/api/t/${code}/found`, {});
  await call('POST', `/api/t/${code}/found/${body.report}`, { landmark: 'Near Gate 2' });
  assert.equal(sent.length, 2);
  assert.doesNotMatch(JSON.stringify(sent), /Test Parent|9999900000|Gate 2/);
});
test('a failed phone alert does not stop the report', async (t) => {
  const { code, key } = await make();
  t.mock.method(push, 'send', async () => { throw new Error('offline'); });
  await call('POST', `/api/g/${code}/push`, { subscription: { endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } } }, { 'x-guardian-key': key });
  assert.equal((await call('POST', `/api/t/${code}/found`, {})).code, 201);
});
