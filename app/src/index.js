import express from 'express';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { initDb, seed, db, audit, now } from './db.js';
import { hashPassword, verifyPassword } from './password.js';
import walletRouter from './wallet.js';
import {
  createSession, cookieFor, clearCookie, destroySession, sessionUser,
  requireAuth, requireAdmin, purgeExpiredSessions
} from './session.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 4000);
const SECURE_COOKIES = process.env.SECURE_COOKIES === 'true';

initDb();
seed();
purgeExpiredSessions();

/* كلمة مرور وهمية لموازنة زمن الرد عند وجود بريد غير مسجل */
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));

app.use(function (req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  next();
});

/* منع الطلبات المُغيِّرة للبيانات من أصل مختلف (حماية CSRF إضافية) */
const APP_ORIGIN_HOST = (function () {
  try { return process.env.APP_ORIGIN ? new URL(process.env.APP_ORIGIN).host.toLowerCase() : null; }
  catch (e) { return null; }
})();

function allowedHosts(req) {
  const hosts = new Set();
  [req.get('host'), req.get('x-forwarded-host'), APP_ORIGIN_HOST].forEach(function (h) {
    if (h) hosts.add(String(h).split(',')[0].trim().toLowerCase());
  });
  return hosts;
}

app.use(function (req, res, next) {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].indexOf(req.method) >= 0) {
    /* علامة يرسلها جافاسكربت الموقع فقط. أي موقع خارجي لا يستطيع إرسالها
       بدون اجتياز CORS، وهو غير مسموح هنا. */
    const marked = req.get('x-gp-client') === '1' &&
      /^application\/json\b/i.test(String(req.get('content-type') || ''));
    const origin = req.get('origin');
    if (origin) {
      let host = null;
      try { host = new URL(origin).host.toLowerCase(); } catch (e) { host = null; }
      if (!host || !allowedHosts(req).has(host)) {
        if (!marked) return res.status(403).json({ error: 'bad_origin', message: 'طلب من أصل غير مسموح' });
      }
    } else if (!marked) {
      return res.status(403).json({ error: 'missing_client_marker', message: 'طلب غير مصرّح' });
    }
  }
  next();
});

/* حد بسيط لمحاولات الدخول (في الذاكرة) */
const attempts = new Map();
function attemptKey(req, email) { return (req.ip || '-') + '|' + email; }
function isBlocked(key) {
  const a = attempts.get(key);
  if (!a || !a.blockedUntil) return false;
  if (a.blockedUntil > Date.now()) return true;
  attempts.delete(key);
  return false;
}
function noteFailure(key) {
  const a = attempts.get(key) || { n: 0, blockedUntil: 0 };
  a.n += 1;
  if (a.n >= 5) { a.blockedUntil = Date.now() + 10 * 60 * 1000; a.n = 0; }
  attempts.set(key, a);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;

function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, role: u.role, createdAt: u.created_at, lastLoginAt: u.last_login_at };
}

/* ---------------- المصادقة ---------------- */
app.post('/api/auth/login', function (req, res) {
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  const password = String((req.body && req.body.password) || '');
  if (!email || !password) {
    return res.status(400).json({ error: 'missing_fields', message: 'أدخل البريد وكلمة المرور' });
  }
  const key = attemptKey(req, email);
  if (isBlocked(key)) {
    return res.status(429).json({ error: 'too_many_attempts', message: 'محاولات كثيرة. حاول بعد 10 دقائق.' });
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  const valid = user
    ? (!user.disabled && verifyPassword(password, user.password_hash))
    : (verifyPassword(password, DUMMY_HASH), false);

  if (!valid) {
    noteFailure(key);
    audit('محاولة دخول فاشلة: ' + email, null, req.ip);
    return res.status(401).json({ error: 'invalid_credentials', message: 'البريد أو كلمة المرور غير صحيحة' });
  }

  attempts.delete(key);
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now(), user.id);
  const s = createSession(user.id, req);
  res.setHeader('Set-Cookie', cookieFor(s.token, s.expires, SECURE_COOKIES));
  audit('تسجيل دخول ناجح', user, req.ip);
  res.json({ user: publicUser(user) });
});

app.post('/api/auth/logout', requireAuth, function (req, res) {
  destroySession(req);
  res.setHeader('Set-Cookie', clearCookie(SECURE_COOKIES));
  audit('تسجيل خروج', req.user, req.ip);
  res.status(204).end();
});

app.get('/api/me', requireAuth, function (req, res) {
  res.json({ user: req.user });
});

/* ---------------- البيانات ---------------- */
app.get('/api/summary', requireAuth, function (req, res) {
  const one = function (sql) { return db.prepare(sql).get().n; };
  res.json({
    customers: one('SELECT COUNT(*) AS n FROM customers'),
    invoices: one('SELECT COUNT(*) AS n FROM invoices'),
    draftInvoices: one("SELECT COUNT(*) AS n FROM invoices WHERE status = 'draft'"),
    transactions: one('SELECT COUNT(*) AS n FROM transactions'),
    users: one('SELECT COUNT(*) AS n FROM users'),
    providers: db.prepare('SELECT id, name, kind, status FROM providers ORDER BY name').all(),
    paymentsEnabled: false
  });
});

app.get('/api/customers', requireAuth, function (req, res) {
  res.json({ customers: db.prepare('SELECT * FROM customers ORDER BY created_at DESC').all() });
});

app.post('/api/customers', requireAuth, function (req, res) {
  const b = req.body || {};
  const name = String(b.name || '').trim();
  const email = String(b.email || '').trim();
  const phone = String(b.phone || '').trim();
  const country = String(b.country || '').trim().toUpperCase().slice(0, 2);
  if (name.length < 2) return res.status(400).json({ error: 'invalid_name', message: 'الاسم مطلوب' });
  if (email && !EMAIL_RE.test(email)) return res.status(400).json({ error: 'invalid_email', message: 'بريد إلكتروني غير صالح' });

  let id;
  do { id = 'C-' + crypto.randomInt(1000, 99999); }
  while (db.prepare('SELECT 1 FROM customers WHERE id = ?').get(id));

  db.prepare('INSERT INTO customers (id,name,email,phone,country,created_at) VALUES (?,?,?,?,?,?)')
    .run(id, name, email || null, phone || null, country || null, now());
  audit('إضافة عميل ' + id, req.user, req.ip);
  const row = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  res.status(201).json({ customer: row });
});

app.get('/api/invoices', requireAuth, function (req, res) {
  res.json({ invoices: db.prepare('SELECT * FROM invoices ORDER BY created_at DESC').all() });
});

app.get('/api/transactions', requireAuth, function (req, res) {
  res.json({ transactions: db.prepare('SELECT * FROM transactions ORDER BY created_at DESC').all() });
});

app.get('/api/providers', requireAuth, function (req, res) {
  res.json({
    providers: db.prepare('SELECT id, name, kind, status FROM providers ORDER BY name').all(),
    note: 'لم يتم ربط أي مزود دفع. لا توجد أي حركة أموال في هذا النظام.'
  });
});

app.get('/api/audit', requireAuth, requireAdmin, function (req, res) {
  res.json({ entries: db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 50').all() });
});

/* ---------------- إدارة المستخدمين ---------------- */
app.get('/api/users', requireAuth, requireAdmin, function (req, res) {
  const rows = db.prepare('SELECT * FROM users ORDER BY created_at ASC').all();
  res.json({ users: rows.map(publicUser) });
});

app.post('/api/users', requireAuth, requireAdmin, function (req, res) {
  const b = req.body || {};
  const email = String(b.email || '').trim().toLowerCase();
  const name = String(b.name || '').trim();
  const role = ['admin', 'accountant', 'viewer'].indexOf(String(b.role)) >= 0 ? String(b.role) : 'viewer';
  const password = String(b.password || '');
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'invalid_email', message: 'بريد إلكتروني غير صالح' });
  if (name.length < 2) return res.status(400).json({ error: 'invalid_name', message: 'الاسم مطلوب' });
  if (password.length < 10) return res.status(400).json({ error: 'weak_password', message: 'كلمة المرور يجب أن تكون 10 أحرف على الأقل' });
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    return res.status(409).json({ error: 'email_exists', message: 'هذا البريد مسجل مسبقاً' });
  }
  const id = 'U-' + crypto.randomUUID();
  db.prepare('INSERT INTO users (id,email,name,role,password_hash,disabled,created_at) VALUES (?,?,?,?,?,0,?)')
    .run(id, email, name, role, hashPassword(password), now());
  audit('إنشاء مستخدم ' + email + ' بدور ' + role, req.user, req.ip);
  res.status(201).json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)) });
});

/* ---------------- المحفظة والسحب ---------------- */
app.use('/api', walletRouter);

/* ---------------- الواجهة ---------------- */
app.get('/healthz', function (req, res) { res.json({ ok: true, time: now() }); });

app.use(express.static(PUBLIC_DIR, { index: false, maxAge: 0 }));

app.get('/login', function (req, res) {
  res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
});

app.get('/', function (req, res) { res.redirect('/app'); });

app.get('/app', function (req, res) {
  if (!sessionUser(req)) return res.redirect('/login');
  res.sendFile(path.join(PUBLIC_DIR, 'app.html'));
});

app.get('/wallet', function (req, res) {
  if (!sessionUser(req)) return res.redirect('/login');
  res.sendFile(path.join(PUBLIC_DIR, 'wallet.html'));
});

app.use(function (req, res) {
  if (req.path.indexOf('/api/') === 0) return res.status(404).json({ error: 'not_found' });
  res.status(404).send('Not found');
});

app.use(function (err, req, res, next) { // eslint-disable-line no-unused-vars
  console.error(err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'server_error', message: 'خطأ غير متوقع في السيرفر' });
});

app.listen(PORT, function () {
  console.log('GlobalPay server running on http://localhost:' + PORT);
  console.log('البيانات محفوظة في: ' + path.join(__dirname, '..', 'data', 'globalpay.db'));
  console.log('لا توجد أي بوابة دفع مربوطة: التحصيل يتم بتأكيد إيداع يدوي حتى يتم ربط المزود.');
});
