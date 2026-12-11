require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const path = require('path');
const { Pool } = require('pg');

const { DATABASE_URL, JWT_SECRET, MASTER_KEY, NODE_ENV } = process.env;
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
if (!DATABASE_URL || !JWT_SECRET || !MASTER_KEY || JWT_SECRET.length < 32 || MASTER_KEY.length < 32) {
  console.error('Please set DATABASE_URL, JWT_SECRET (32+ characters) and MASTER_KEY (32+ characters).');
  process.exit(1);
}
const prod = NODE_ENV === 'production';
const pool = new Pool({ connectionString: DATABASE_URL, max: 5 });
const DUMMY = bcrypt.hashSync('not-a-real-password', 12);

/* ---------- Encryption: every map is locked with its own key ---------- */
const keyFor = (userId) => Buffer.from(crypto.hkdfSync('sha256', MASTER_KEY, userId, 'darm-map-v1', 32));
function encrypt(userId, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyFor(userId), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
function decrypt(userId, buf) {
  const d = crypto.createDecipheriv('aes-256-gcm', keyFor(userId), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8'));
}

/* ---------- App setup ---------- */
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ['https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: prod ? [] : null,
    },
  },
}));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// Extra shield against cross-site tricks: every change must carry this header.
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.get('x-requested-with') !== 'darm') return res.status(403).json({ error: 'Blocked' });
  res.set('Cache-Control', 'no-store');
  next();
});

const ah = (fn) => (req, res, next) => fn(req, res, next).catch(next);
const authLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many tries. Please wait a few minutes.' } });
const apiLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 400, standardHeaders: true, legacyHeaders: false });
app.use('/api', apiLimit);

const norm = (e) => String(e || '').trim().toLowerCase();
const validEmail = (e) => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const pub = (u) => ({ id: u.id, email: u.email, role: u.role });
const issue = (res, u) => {
  const token = jwt.sign({ id: u.id }, JWT_SECRET, { algorithm: 'HS256', expiresIn: '7d' });
  res.cookie('darm', token, { httpOnly: true, secure: prod, sameSite: 'strict', maxAge: 7 * 864e5, path: '/' });
};

const auth = ah(async (req, res, next) => {
  try {
    const p = jwt.verify(req.cookies.darm || '', JWT_SECRET, { algorithms: ['HS256'] });
    const { rows } = await pool.query('select id,email,role from users where id=$1', [p.id]);
    if (!rows[0]) throw new Error('gone');
    req.user = rows[0];
    next();
  } catch {
    res.status(401).json({ error: 'Please log in' });
  }
});
const adminOnly = (req, res, next) => (req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Not allowed' }));

/* ---------- Accounts ---------- */
app.post('/api/register', authLimit, ah(async (req, res) => {
  const email = norm(req.body.email), pw = String(req.body.password || '');
  if (!validEmail(email)) return res.status(400).json({ error: 'Please enter a valid email' });
  if (pw.length < 10 || pw.length > 128) return res.status(400).json({ error: 'Password must be 10 to 128 characters' });
  const hash = await bcrypt.hash(pw, 12);
  try {
    const { rows } = await pool.query(
      'insert into users(email,pass_hash,role) values($1,$2,$3) returning id,email,role',
      [email, hash, email === ADMIN_EMAIL ? 'admin' : 'user']);
    issue(res, rows[0]);
    res.status(201).json({ user: pub(rows[0]) });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'That email cannot be used. Try logging in.' });
    throw e;
  }
}));

app.post('/api/login', authLimit, ah(async (req, res) => {
  const email = norm(req.body.email), pw = String(req.body.password || '').slice(0, 128);
  const { rows } = await pool.query('select * from users where email=$1', [email]);
  const u = rows[0];
  const ok = await bcrypt.compare(pw, u ? u.pass_hash : DUMMY);
  if (!u || !ok) return res.status(401).json({ error: 'Wrong email or password' });
  issue(res, u);
  res.json({ user: pub(u) });
}));

app.post('/api/logout', (req, res) => { res.clearCookie('darm', { path: '/' }); res.json({ ok: true }); });
app.get('/api/me', auth, (req, res) => res.json({ user: pub(req.user) }));

app.delete('/api/account', auth, authLimit, ah(async (req, res) => {
  const { rows } = await pool.query('select pass_hash from users where id=$1', [req.user.id]);
  if (!(await bcrypt.compare(String(req.body.password || '').slice(0, 128), rows[0].pass_hash))) return res.status(401).json({ error: 'Wrong password' });
  await pool.query('delete from users where id=$1', [req.user.id]); // maps are deleted with it
  res.clearCookie('darm', { path: '/' });
  res.json({ ok: true });
}));

/* ---------- Private maps (encrypted, only the owner can open) ---------- */
app.get('/api/graph', auth, ah(async (req, res) => {
  const { rows } = await pool.query('select data from graphs where user_id=$1', [req.user.id]);
  res.json({ data: rows[0] ? decrypt(req.user.id, rows[0].data) : null });
}));

app.put('/api/graph', auth, ah(async (req, res) => {
  const d = req.body.data;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return res.status(400).json({ error: 'Bad data' });
  await pool.query(
    `insert into graphs(user_id,data,updated_at) values($1,$2,now())
     on conflict(user_id) do update set data=excluded.data, updated_at=now()`,
    [req.user.id, encrypt(req.user.id, d)]);
  res.json({ ok: true });
}));

/* ---------- Feedback ---------- */
app.post('/api/feedback', auth, ah(async (req, res) => {
  const msg = String(req.body.message || '').trim().slice(0, 2000);
  const rating = Math.round(Number(req.body.rating));
  if (msg.length < 3) return res.status(400).json({ error: 'Please write a little more' });
  await pool.query('insert into feedback(user_id,email,rating,message) values($1,$2,$3,$4)',
    [req.user.id, req.user.email, rating >= 1 && rating <= 5 ? rating : null, msg]);
  res.status(201).json({ ok: true });
}));

/* ---------- Admin: feedback and totals only. There is NO route to read maps. ---------- */
app.get('/api/admin/stats', auth, adminOnly, ah(async (req, res) => {
  const { rows } = await pool.query(`select
    (select count(*) from users)::int as users,
    (select count(*) from users where created_at > now() - interval '7 days')::int as new_week,
    (select count(*) from graphs)::int as maps,
    (select count(*) from feedback)::int as feedback,
    (select round(avg(rating),1) from feedback)::float as avg_rating`);
  res.json(rows[0]);
}));
app.get('/api/admin/feedback', auth, adminOnly, ah(async (req, res) => {
  const { rows } = await pool.query('select id,email,rating,message,created_at from feedback order by created_at desc limit 200');
  res.json({ items: rows });
}));
app.delete('/api/admin/feedback/:id', auth, adminOnly, ah(async (req, res) => {
  await pool.query('delete from feedback where id=$1', [parseInt(req.params.id, 10) || 0]);
  res.json({ ok: true });
}));

app.get('/healthz', (req, res) => res.send('ok'));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));
app.use((err, req, res, next) => { console.error(err.message); res.status(500).json({ error: 'Something went wrong' }); });

/* ---------- Start ---------- */
(async () => {
  await pool.query(`
    create table if not exists users(
      id uuid primary key default gen_random_uuid(),
      email text unique not null,
      pass_hash text not null,
      role text not null default 'user',
      created_at timestamptz not null default now());
    create table if not exists graphs(
      user_id uuid primary key references users(id) on delete cascade,
      data bytea not null,
      updated_at timestamptz not null default now());
    create table if not exists feedback(
      id bigserial primary key,
      user_id uuid references users(id) on delete set null,
      email text,
      rating int,
      message text not null,
      created_at timestamptz not null default now());`);
  if (ADMIN_EMAIL) await pool.query("update users set role='admin' where email=$1", [ADMIN_EMAIL]);
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log('DARM Explorer running on port ' + port));
})().catch((e) => { console.error('Start failed:', e.message); process.exit(1); });
