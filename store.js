// Where tags are kept. With DATABASE_URL set (on Render) it uses Postgres, otherwise one local JSON file.
// Tags also stay in memory, so reads are quick.
const fs = require('fs');
const path = require('path');

const FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'tags.json');
const URL_ = process.env.DATABASE_URL;
const tags = Object.create(null); // no inherited keys, so a made-up code can't match one
let pool = null;
let meta = {};

async function init() {
  if (URL_) {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: URL_, max: 5, ssl: /\.render\.com/.test(URL_) ? { rejectUnauthorized: false } : undefined });
    pool.on('error', (e) => console.error('Database:', e.message)); // the pool reconnects by itself
    await pool.query('CREATE TABLE IF NOT EXISTS tags (code text PRIMARY KEY, data jsonb NOT NULL)');
    await pool.query('CREATE TABLE IF NOT EXISTS meta (name text PRIMARY KEY, data jsonb NOT NULL)');
    return;
  }
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    Object.assign(tags, saved.tags || saved);
    meta = saved.meta || {};
  } catch { /* first run */ }
}
function writeFile() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify({ tags, meta }));
  fs.renameSync(FILE + '.tmp', FILE);
}
async function get(code) {
  if (!tags[code] && pool) {
    const { rows } = await pool.query('SELECT data FROM tags WHERE code = $1', [code]);
    if (rows[0] && !tags[code]) tags[code] = rows[0].data;
  }
  return tags[code];
}
async function save(code) {
  if (!pool) return writeFile();
  await pool.query('INSERT INTO tags (code, data) VALUES ($1, $2) ON CONFLICT (code) DO UPDATE SET data = $2', [code, JSON.stringify(tags[code])]);
}
async function add(code, tag) { tags[code] = tag; await save(code); }

// Delete every tag whose event ended before this moment.
async function purge(before) {
  for (const code of Object.keys(tags)) if (tags[code].expiresAt < before) delete tags[code];
  if (pool) await pool.query("DELETE FROM tags WHERE (data->>'expiresAt')::bigint < $1", [before]);
  else if (fs.existsSync(FILE)) writeFile();
}
// A value that is made once and then kept, such as the push keys.
async function once(name, make) {
  if (!pool) {
    if (!meta[name]) { meta[name] = make(); writeFile(); }
    return meta[name];
  }
  await pool.query('INSERT INTO meta (name, data) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING', [name, JSON.stringify(make())]);
  return (await pool.query('SELECT data FROM meta WHERE name = $1', [name])).rows[0].data;
}
const close = () => pool && pool.end();

module.exports = { init, get, add, save, purge, once, close };
