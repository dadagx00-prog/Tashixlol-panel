const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const path = require('path');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('neon.tech')
    ? { rejectUnauthorized: false }
    : false,
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS keys (
  id            SERIAL PRIMARY KEY,
  key_hash      TEXT NOT NULL UNIQUE,
  key_prefix    TEXT NOT NULL,
  label         TEXT DEFAULT '',
  hwid          TEXT DEFAULT NULL,
  features      JSONB NOT NULL DEFAULT '{"aimbot":true,"esp":true,"misc":true,"headshot":true}',
  expires_at    TIMESTAMPTZ DEFAULT NULL,
  banned        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at  TIMESTAMPTZ DEFAULT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id            SERIAL PRIMARY KEY,
  key_id        INTEGER NOT NULL REFERENCES keys(id) ON DELETE CASCADE,
  hwid          TEXT NOT NULL,
  ip            TEXT DEFAULT '',
  user_agent    TEXT DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_beat_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_sessions_key_id ON sessions(key_id);
CREATE INDEX IF NOT EXISTS idx_keys_hwid ON keys(hwid);
`;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomGroup(n = 4) {
  let s = '';
  for (let i = 0; i < n; i++) s += ALPHABET[crypto.randomInt(0, ALPHABET.length)];
  return s;
}
function generateKey() {
  return `TASHI-${randomGroup()}-${randomGroup()}-${randomGroup()}-${randomGroup()}`;
}
function hashKey(key) {
  return crypto.createHash('sha256').update(key.trim().toUpperCase()).digest('hex');
}
function prefixOf(key) {
  return key.trim().toUpperCase().split('-').slice(0, 2).join('-');
}
function normalizeHwid(raw) {
  if (!raw || typeof raw !== 'string') return null;
  return raw.trim().toLowerCase().slice(0, 128);
}

const app = express();
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '100kb' }));

app.get('/health', (req, res) => res.json({ ok: true, name: 'tashixlol' }));

app.post('/tashixlol/api/v1/auth/validate', async (req, res) => {
  try {
    const { key, hwid: rawHwid, version } = req.body || {};
    if (!key || !rawHwid) return res.status(400).json({ ok: false, error: 'missing_params' });
    const hwid = normalizeHwid(rawHwid);
    const kh = hashKey(key);

    const { rows } = await pool.query('SELECT * FROM keys WHERE key_hash = $1', [kh]);
    if (!rows.length) return res.status(401).json({ ok: false, error: 'invalid_key' });
    const k = rows[0];

    if (k.banned) return res.status(403).json({ ok: false, error: 'banned' });
    if (k.expires_at && new Date(k.expires_at) < new Date()) {
      return res.status(403).json({ ok: false, error: 'expired' });
    }

    if (!k.hwid) {
      await pool.query('UPDATE keys SET hwid = $1 WHERE id = $2', [hwid, k.id]);
    } else if (k.hwid !== hwid) {
      return res.status(403).json({ ok: false, error: 'hwid_mismatch' });
    }

    await pool.query('UPDATE keys SET last_seen_at = NOW() WHERE id = $1', [k.id]);
    await pool.query(
      'INSERT INTO sessions (key_id, hwid, ip, user_agent) VALUES ($1,$2,$3,$4)',
      [k.id, hwid, req.ip || '', (req.headers['user-agent'] || '').slice(0, 200)]
    );

    const ttlHours = parseInt(process.env.TOKEN_TTL_HOURS || '24', 10);
    const token = jwt.sign(
      { key_id: k.id, hwid, features: k.features },
      process.env.JWT_SECRET,
      { expiresIn: `${ttlHours}h` }
    );

    res.json({
      ok: true,
      token,
      expires_at: new Date(Date.now() + ttlHours * 3600 * 1000).toISOString(),
      features: k.features,
      version: version || null,
    });
  } catch (e) {
    console.error('[validate]', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

app.post('/tashixlol/api/v1/auth/heartbeat', async (req, res) => {
  try {
    const { key, hwid: rawHwid } = req.body || {};
    if (!key || !rawHwid) return res.status(400).json({ ok: false, error: 'missing_params' });
    const hwid = normalizeHwid(rawHwid);
    const kh = hashKey(key);

    const { rows } = await pool.query('SELECT * FROM keys WHERE key_hash = $1', [kh]);
    if (!rows.length) return res.status(401).json({ ok: false, error: 'invalid_key' });
    const k = rows[0];
    if (k.banned) return res.status(403).json({ ok: false, error: 'banned' });
    if (k.expires_at && new Date(k.expires_at) < new Date()) {
      return res.status(403).json({ ok: false, error: 'expired' });
    }
    if (k.hwid && k.hwid !== hwid) return res.status(403).json({ ok: false, error: 'hwid_mismatch' });

    await pool.query('UPDATE keys SET last_seen_at = NOW() WHERE id = $1', [k.id]);
    await pool.query(
      'UPDATE sessions SET last_beat_at = NOW() WHERE key_id = $1 AND hwid = $2',
      [k.id, hwid]
    );

    res.json({ ok: true, features: k.features });
  } catch (e) {
    console.error('[heartbeat]', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

app.get('/tashixlol/api/v1/auth/features', async (req, res) => {
  try {
    const { key, hwid: rawHwid } = req.query || {};
    if (!key || !rawHwid) return res.status(400).json({ ok: false, error: 'missing_params' });
    const hwid = normalizeHwid(rawHwid);
    const kh = hashKey(key);
    const { rows } = await pool.query('SELECT features, banned FROM keys WHERE key_hash = $1', [kh]);
    if (!rows.length) return res.status(401).json({ ok: false, error: 'invalid_key' });
    if (rows[0].banned) return res.status(403).json({ ok: false, error: 'banned' });
    res.json({ ok: true, features: rows[0].features });
  } catch (e) {
    console.error('[features]', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

function adminAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const pass = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!pass || pass !== process.env.ADMIN_PASSWORD) {
    return res.status(401).json({ ok: false, error: 'unauthorized' });
  }
  next();
}

app.post('/tashixlol/api/v1/admin/keys', adminAuth, async (req, res) => {
  try {
    const { label = '', days = 30, features } = req.body || {};
    const key = generateKey();
    const kh = hashKey(key);
    const prefix = prefixOf(key);
    const f = features || { aimbot: true, esp: true, misc: true, headshot: true };
    const expires = days > 0 ? new Date(Date.now() + days * 86400 * 1000) : null;

    const { rows } = await pool.query(
      `INSERT INTO keys (key_hash, key_prefix, label, features, expires_at)
       VALUES ($1,$2,$3,$4,$5) RETURNING id, label, features, expires_at, banned, created_at`,
      [kh, prefix, label, f, expires]
    );
    res.json({ ok: true, key, record: rows[0] });
  } catch (e) {
    console.error('[admin/keys POST]', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

app.get('/tashixlol/api/v1/admin/keys', adminAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, key_prefix, label, hwid, features, expires_at, banned, created_at, last_seen_at
       FROM keys ORDER BY id DESC LIMIT 500`
    );
    res.json({ ok: true, keys: rows });
  } catch (e) {
    console.error('[admin/keys GET]', e);
    res.status(500).json({ ok: false, error: 'server_error' });
  }
});

app.post('/tashixlol/api/v1/admin/keys/:id/ban', adminAuth, async (req, res) => {
  try {
    await pool.query('UPDATE keys SET banned = TRUE WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, error: 'server_error' }); }
});

app.post('/tashixlol/api/v1/admin/keys/:id/unban', adminAuth, async (req, res) => {
  try {
    await pool.query('UPDATE keys SET banned = FALSE WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, error: 'server_error' }); }
});

app.post('/tashixlol/api/v1/admin/keys/:id/reset-hwid', adminAuth, async (req, res) => {
  try {
    await pool.query('UPDATE keys SET hwid = NULL WHERE id = $1', [req.params.id]);
    await pool.query('DELETE FROM sessions WHERE key_id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, error: 'server_error' }); }
});

app.delete('/tashixlol/api/v1/admin/keys/:id', adminAuth, async (req, res) => {
  try {
    await pool.query('DELETE FROM keys WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, error: 'server_error' }); }
});

app.get('/tashixlol/api/v1/admin/sessions', adminAuth, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT s.id, s.key_id, k.key_prefix, s.hwid, s.ip, s.created_at, s.last_beat_at
       FROM sessions s JOIN keys k ON k.id = s.key_id
       ORDER BY s.last_beat_at DESC LIMIT 500`
    );
    res.json({ ok: true, sessions: rows });
  } catch (e) { res.status(500).json({ ok: false, error: 'server_error' }); }
});

require('./ipa_routes').registerIpaRoutes(app, { adminAuth });
app.use('/admin', express.static(path.join(__dirname, '..', 'admin')));
app.get('/', (req, res) => res.redirect('/admin'));

const PORT = process.env.PORT || 3000;

(async () => {
  try {
    await pool.query(SCHEMA);
    console.log('[tashixlol] schema migrated');
    app.listen(PORT, () => console.log(`[tashixlol] panel on :${PORT}`));
  } catch (e) {
    console.error('[boot] failed:', e);
    process.exit(1);
  }
})();
