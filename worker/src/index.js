/* GlobalPay — نسخة Cloudflare Workers + D1
   نفس API ونفس الواجهات، لكن البيانات تُحفظ في قاعدة D1 (مجانية ودائمة).
   لا يوجد أي كود لتحويل أموال آلياً: التحصيل بتأكيد إيداع، والدفع بتسجيل مرجع. */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer', password_hash TEXT NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, ip TEXT, user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, actor TEXT,
  action TEXT NOT NULL, ip TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT, phone TEXT, country TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY, customer_id TEXT, customer TEXT NOT NULL, amount REAL NOT NULL,
  currency TEXT NOT NULL, description TEXT, status TEXT NOT NULL DEFAULT 'draft', due_date TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY, customer TEXT, amount REAL NOT NULL, currency TEXT NOT NULL DEFAULT 'USD',
  method TEXT, status TEXT NOT NULL DEFAULT 'pending', reference TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_configured', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, currency TEXT NOT NULL,
  balance_cents INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
  UNIQUE (user_id, currency)
);
CREATE TABLE IF NOT EXISTS payout_methods (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL,
  network TEXT NOT NULL, address TEXT NOT NULL, holder TEXT, currency TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payout_methods_user ON payout_methods(user_id);
CREATE TABLE IF NOT EXISTS deposits (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, currency TEXT NOT NULL, amount_cents INTEGER NOT NULL,
  provider TEXT NOT NULL, reference TEXT, status TEXT NOT NULL DEFAULT 'pending', note TEXT,
  reviewed_by TEXT, reviewed_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS withdrawals (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, currency TEXT NOT NULL, amount_cents INTEGER NOT NULL,
  fee_cents INTEGER NOT NULL, net_cents INTEGER NOT NULL, method_id TEXT,
  method_label TEXT NOT NULL, method_kind TEXT NOT NULL, method_network TEXT NOT NULL,
  method_address TEXT NOT NULL, method_holder TEXT, status TEXT NOT NULL DEFAULT 'pending',
  reference TEXT, note TEXT, reviewed_by TEXT, reviewed_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals(user_id);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals(status);
CREATE TABLE IF NOT EXISTS wallet_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, currency TEXT NOT NULL,
  kind TEXT NOT NULL, amount_cents INTEGER NOT NULL, balance_after INTEGER NOT NULL,
  withdrawal_id TEXT, deposit_id TEXT, note TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wallet_entries_user ON wallet_entries(user_id);
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, bank TEXT NOT NULL, brand TEXT NOT NULL, nick TEXT NOT NULL,
  currency TEXT NOT NULL, last4 TEXT NOT NULL, exp TEXT NOT NULL, holder TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1, provider TEXT, linked INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cards_user ON cards(user_id);
CREATE TABLE IF NOT EXISTS settings (
  id TEXT PRIMARY KEY, merchant TEXT NOT NULL, terminal_id TEXT NOT NULL, currency TEXT NOT NULL,
  receipts INTEGER NOT NULL DEFAULT 1, emergency INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS phones (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, number TEXT NOT NULL, carrier TEXT NOT NULL, sim TEXT NOT NULL,
  connected INTEGER NOT NULL DEFAULT 0, forwarding INTEGER NOT NULL DEFAULT 0, last_seen TEXT
);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, sim TEXT, status TEXT NOT NULL, last_seen TEXT
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT NOT NULL, sender TEXT NOT NULL, body TEXT NOT NULL,
  kind TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sim_requests (
  id TEXT PRIMARY KEY, number TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL
);
`;

const CURRENCIES = {
  USD: { label: 'دولار أمريكي / US Dollar', symbol: '$' },
  ILS: { label: 'شيكل / Israeli Shekel', symbol: '₪' },
  EUR: { label: 'يورو / Euro', symbol: '€' },
  USDT: { label: 'USDT (Tether)', symbol: '₮' }
};
const NETWORKS = {
  USDT_TRC20: { label: 'USDT — TRC20 (Tron)', currency: 'USDT', re: /^T[1-9A-HJ-NP-Za-km-z]{33}$/, hint: 'عنوان Tron يبدأ بحرف T وطوله 34 حرفاً' },
  USDT_ERC20: { label: 'USDT — ERC20 (Ethereum)', currency: 'USDT', re: /^0x[a-fA-F0-9]{40}$/, hint: 'عنوان Ethereum يبدأ بـ 0x وطوله 42 حرفاً' },
  USDT_BEP20: { label: 'USDT — BEP20 (BNB Chain)', currency: 'USDT', re: /^0x[a-fA-F0-9]{40}$/, hint: 'عنوان BNB Chain يبدأ بـ 0x وطوله 42 حرفاً' }
};
const DEPOSIT_METHODS = {
  binance_pay: 'Binance Pay', bybit: 'Bybit', trust_wallet: 'Trust Wallet',
  bank_transfer: 'حوالة بنكية / Bank transfer', card: 'بطاقة / Card', other: 'أخرى / Other'
};
const MAX_CENTS = 100000000;
const MAX_PENDING = 5;
const BANK_CURRENCIES = ['USD', 'ILS', 'EUR'];
const SESSION_TTL_DAYS = 7;
const PBKDF2_ITER = 60000;

const enc = new TextEncoder();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;

function cfg(env) {
  const pct = Number(env && env.WITHDRAW_FEE_PERCENT);
  const min = Number(env && env.WITHDRAW_MIN_CENTS);
  return {
    feePercent: Number.isFinite(pct) && pct >= 0 && pct <= 10 ? pct : 1,
    minCents: Number.isInteger(min) && min > 0 ? min : 1000
  };
}
function now() { return new Date().toISOString(); }
function cash(c) { return (Number(c || 0) / 100).toFixed(2); }
function rand6() { return String(Math.floor(100000 + Math.random() * 900000)); }
function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}
function err(code, message, status) { return json({ error: code, message: message }, status || 400); }

/* ---------------- تشفير كلمات المرور ---------------- */
function b64(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64(str) {
  const s = atob(String(str).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: salt, iterations: iterations, hash: 'SHA-256' }, key, 256);
  return new Uint8Array(bits);
}
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITER);
  return 'pbkdf2$' + PBKDF2_ITER + '$' + b64(salt) + '$' + b64(hash);
}
async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iter = Number(parts[1]);
  if (!Number.isInteger(iter) || iter < 1000) return false;
  const got = await pbkdf2(password, unb64(parts[2]), iter);
  const want = unb64(parts[3]);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
  return diff === 0;
}
async function sha256Hex(s) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return Array.from(new Uint8Array(d)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

/* ---------------- قاعدة البيانات ---------------- */
async function q1(env, sql, ...args) { return env.DB.prepare(sql).bind(...args).first(); }
async function qAll(env, sql, ...args) { const r = await env.DB.prepare(sql).bind(...args).all(); return r.results || []; }
async function qRun(env, sql, ...args) { return env.DB.prepare(sql).bind(...args).run(); }

let initPromise = null;
function ensureSchema(env) {
  if (!initPromise) {
    initPromise = (async function () {
      /* D1 لا يقبل exec متعدد الأسطر: ننفّذ كل عبارة على حدة في دفعات */
      const stmts = SCHEMA.split(';').map(function (s) { return s.trim(); }).filter(Boolean);
      for (let i = 0; i < stmts.length; i += 8) {
        await env.DB.batch(stmts.slice(i, i + 8).map(function (s) { return env.DB.prepare(s); }));
      }
      const n = await q1(env, 'SELECT COUNT(*) AS n FROM providers');
      if (!n || n.n === 0) {
        const stmt = 'INSERT OR IGNORE INTO providers (id,name,kind,status,created_at) VALUES (?,?,?,?,?)';
        const t = now();
        await env.DB.batch([
          env.DB.prepare(stmt).bind('paypal', 'PayPal', 'بوابة دفع / Payment gateway', 'not_configured', t),
          env.DB.prepare(stmt).bind('binancepay', 'Binance Pay', 'محفظة رقمية / Digital wallet', 'not_configured', t),
          env.DB.prepare(stmt).bind('bybit', 'Bybit Pay', 'محفظة رقمية / Digital wallet', 'not_configured', t),
          env.DB.prepare(stmt).bind('stripe', 'Stripe', 'بوابة دفع / Payment gateway', 'not_configured', t)
        ]);
      }
      /* ترقية القواعد القديمة: أعمدة إضافية */
      const cols = ['provider TEXT', 'invoice_id TEXT', 'sig TEXT', 'device TEXT'];
      for (let i = 0; i < cols.length; i++) {
        try { await env.DB.prepare('ALTER TABLE transactions ADD COLUMN ' + cols[i]).run(); } catch (e) { /* موجود مسبقاً */ }
      }
      const pcols = ['env TEXT', 'key_last4 TEXT'];
      for (let i = 0; i < pcols.length; i++) {
        try { await env.DB.prepare('ALTER TABLE providers ADD COLUMN ' + pcols[i]).run(); } catch (e) { /* موجود مسبقاً */ }
      }
      const t2 = now();
      await qRun(env, `INSERT OR IGNORE INTO settings (id,merchant,terminal_id,currency,receipts,emergency)
        VALUES ('cfg','GlobalPay Store','GP-POS-01','USD',1,0)`);
      await qRun(env, `INSERT OR IGNORE INTO phones (id,title,number,carrier,sim,connected,forwarding,last_seen)
        VALUES ('p1','الهاتف الأساسي / Primary phone','059-***-2233','Jawwal','نشطة / Active',0,0,?)`, t2);
      await qRun(env, `INSERT OR IGNORE INTO phones (id,title,number,carrier,sim,connected,forwarding,last_seen)
        VALUES ('p2','الهاتف الثاني / Secondary phone','052-***-8811','Orange','نشطة / Active',0,0,?)`, t2);
      await qRun(env, `INSERT OR IGNORE INTO devices (id,name,type,sim,status,last_seen)
        VALUES ('DV-01','iPhone 15 — الهاتف الأساسي','Primary phone','Jawwal 059-***-2233','offline',?)`, t2);
      await qRun(env, `INSERT OR IGNORE INTO devices (id,name,type,sim,status,last_seen)
        VALUES ('DV-02','Samsung A54 — الهاتف الثاني','Secondary phone','Orange 052-***-8811','offline',?)`, t2);
      await qRun(env, `INSERT OR IGNORE INTO devices (id,name,type,sim,status,last_seen)
        VALUES ('DV-03','POS Terminal GP-POS-01','POS Terminal','—','offline',?)`, t2);
    })().catch(function (e) { initPromise = null; throw e; });
  }
  return initPromise;
}

/* ---------------- الجلسات ---------------- */
function cookieValue(req, name) {
  const raw = req.headers.get('cookie') || '';
  const parts = raw.split(';');
  for (let i = 0; i < parts.length; i++) {
    const idx = parts[i].indexOf('=');
    if (idx < 0) continue;
    if (parts[i].slice(0, idx).trim() === name) {
      try { return decodeURIComponent(parts[i].slice(idx + 1).trim()); } catch (e) { return null; }
    }
  }
  return null;
}
function sessionCookie(token, expires, secure) {
  return 'gp_session=' + token + '; Path=/; HttpOnly; SameSite=Lax; Expires=' + expires.toUTCString() + (secure ? '; Secure' : '');
}
function clearSessionCookie(secure) {
  return 'gp_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + (secure ? '; Secure' : '');
}
async function sessionUser(req, env) {
  const token = cookieValue(req, 'gp_session');
  if (!token) return null;
  const row = await q1(env, `SELECT s.id AS sid, s.expires_at, u.id, u.email, u.name, u.role, u.disabled
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`, await sha256Hex(token));
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await qRun(env, 'DELETE FROM sessions WHERE id = ?', row.sid);
    return null;
  }
  if (row.disabled) return null;
  return { id: row.id, email: row.email, name: row.name, role: row.role, sessionId: row.sid };
}
async function createSession(req, env, userId) {
  const token = b64(crypto.getRandomValues(new Uint8Array(32)));
  const created = new Date();
  const expires = new Date(created.getTime() + SESSION_TTL_DAYS * 86400000);
  await qRun(env, `INSERT INTO sessions (id,user_id,token_hash,created_at,expires_at,ip,user_agent)
    VALUES (?,?,?,?,?,?,?)`,
    crypto.randomUUID(), userId, await sha256Hex(token), created.toISOString(), expires.toISOString(),
    req.headers.get('cf-connecting-ip') || null, String(req.headers.get('user-agent') || '').slice(0, 200));
  return { token: token, expires: expires };
}
async function destroySession(req, env) {
  const token = cookieValue(req, 'gp_session');
  if (!token) return;
  await qRun(env, 'DELETE FROM sessions WHERE token_hash = ?', await sha256Hex(token));
}
async function audit(env, action, user, ip) {
  await qRun(env, 'INSERT INTO audit_log (user_id, actor, action, ip, created_at) VALUES (?,?,?,?,?)',
    user ? user.id : null, user ? user.email : 'system', action, ip || null, now());
}

/* ---------------- عرض البيانات ---------------- */
function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, role: u.role, createdAt: u.created_at, lastLoginAt: u.last_login_at };
}
function moneyInput(input) {
  const s = String(input == null ? '' : input).trim();
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) return null;
  const parts = s.split('.');
  const cents = Number(parts[0]) * 100 + Number((parts[1] || '').padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0) return null;
  return cents;
}
function feeFor(cents, pct) {
  if (cents <= 0) return 0;
  return Math.min(Math.round((cents * pct) / 100), Math.max(0, cents - 1));
}
async function accountsFor(env, userId) {
  const rows = await qAll(env, `SELECT a.currency, a.balance_cents,
      (SELECT COALESCE(SUM(w.amount_cents),0) FROM withdrawals w
        WHERE w.user_id = a.user_id AND w.currency = a.currency AND w.status = 'pending') AS held
    FROM accounts a WHERE a.user_id = ?`, userId);
  const map = {};
  rows.forEach(function (r) { map[r.currency] = r; });
  return Object.keys(CURRENCIES).map(function (code) {
    const r = map[code];
    const bal = r ? r.balance_cents : 0;
    const held = r ? r.held : 0;
    return {
      currency: code, label: CURRENCIES[code].label, symbol: CURRENCIES[code].symbol,
      balance: cash(bal), held: cash(held), available: cash(bal - held), availableCents: bal - held
    };
  });
}
function methodOut(m) {
  return { id: m.id, kind: m.kind, label: m.label, network: m.network, address: m.address, holder: m.holder,
    currency: m.currency, verified: !!m.verified, createdAt: m.created_at };
}
function withdrawalOut(w) {
  return { id: w.id, currency: w.currency, amount: cash(w.amount_cents), fee: cash(w.fee_cents),
    net: cash(w.net_cents), amountCents: w.amount_cents, status: w.status, reference: w.reference, note: w.note,
    methodLabel: w.method_label, methodKind: w.method_kind, methodNetwork: w.method_network,
    methodAddress: w.method_address, methodHolder: w.method_holder, createdAt: w.created_at,
    reviewedAt: w.reviewed_at, userEmail: w.user_email || null, userName: w.user_name || null };
}
function depositOut(d) {
  return { id: d.id, currency: d.currency, amount: cash(d.amount_cents), provider: d.provider,
    providerLabel: DEPOSIT_METHODS[d.provider] || d.provider, reference: d.reference, status: d.status,
    note: d.note, createdAt: d.created_at, reviewedAt: d.reviewed_at,
    userEmail: d.user_email || null, userName: d.user_name || null };
}

/* ---------------- حد محاولات الدخول ---------------- */
const attempts = new Map();
function noteFailure(key) {
  const a = attempts.get(key) || { n: 0, until: 0 };
  a.n += 1;
  if (a.n >= 5) { a.until = Date.now() + 600000; a.n = 0; }
  attempts.set(key, a);
}
function isBlocked(key) {
  const a = attempts.get(key);
  if (!a || !a.until) return false;
  if (a.until > Date.now()) return true;
  attempts.delete(key);
  return false;
}

/* ---------------- المصادقة والإعداد الأول ---------------- */
async function setupStatus(ctx) {
  const n = await q1(ctx.env, 'SELECT COUNT(*) AS n FROM users');
  return json({ needsSetup: !n || n.n === 0 });
}
async function setup(ctx) {
  const b = ctx.body || {};
  const name = String(b.name || '').trim();
  const email = String(b.email || '').trim().toLowerCase();
  const password = String(b.password || '');
  if (!EMAIL_RE.test(email)) return err('invalid_email', 'بريد إلكتروني غير صالح');
  if (name.length < 2) return err('invalid_name', 'الاسم مطلوب');
  if (password.length < 10) return err('weak_password', 'كلمة المرور يجب أن تكون 10 أحرف على الأقل');
  const hash = await hashPassword(password);
  const res = await qRun(ctx.env, `INSERT INTO users (id,email,name,role,password_hash,disabled,created_at)
    SELECT ?,?,?,?,?,0,? WHERE NOT EXISTS (SELECT 1 FROM users)`,
    'U-' + crypto.randomUUID(), email, name, 'admin', hash, now());
  if (!res.meta.changes) return err('setup_done', 'تم إنشاء حساب المدير مسبقاً', 409);
  await audit(ctx.env, 'إنشاء حساب المدير الأول', null, ctx.ip);
  const created = await q1(ctx.env, 'SELECT id FROM users WHERE email = ?', email);
  const session = await createSession(ctx.req, ctx.env, created.id);
  const out = json({ ok: true }, 201);
  out.headers.append('Set-Cookie', sessionCookie(session.token, session.expires, ctx.secure));
  return out;
}
async function login(ctx) {
  const b = ctx.body || {};
  const email = String(b.email || '').trim().toLowerCase();
  const password = String(b.password || '');
  if (!email || !password) return err('missing_fields', 'أدخل البريد وكلمة المرور');
  const key = ctx.ip + '|' + email;
  if (isBlocked(key)) return err('too_many_attempts', 'محاولات كثيرة. حاول بعد 10 دقائق.', 429);

  const user = await q1(ctx.env, 'SELECT * FROM users WHERE email = ?', email);
  let valid = false;
  if (user && !user.disabled) valid = await verifyPassword(password, user.password_hash);
  else await verifyPassword(password, 'pbkdf2$60000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'); // موازنة الزمن

  if (!valid) {
    noteFailure(key);
    await audit(ctx.env, 'محاولة دخول فاشلة: ' + email, null, ctx.ip);
    return err('invalid_credentials', 'البريد أو كلمة المرور غير صحيحة', 401);
  }
  attempts.delete(key);
  await qRun(ctx.env, 'UPDATE users SET last_login_at = ? WHERE id = ?', now(), user.id);
  const s = await createSession(ctx.req, ctx.env, user.id);
  const res = json({ user: publicUser(user) });
  res.headers.append('Set-Cookie', sessionCookie(s.token, s.expires, ctx.secure));
  await audit(ctx.env, 'تسجيل دخول ناجح', user, ctx.ip);
  return res;
}
async function logout(ctx) {
  await destroySession(ctx.req, ctx.env);
  await audit(ctx.env, 'تسجيل خروج', ctx.user, ctx.ip);
  const res = new Response(null, { status: 204 });
  res.headers.append('Set-Cookie', clearSessionCookie(ctx.secure));
  return res;
}

/* ---------------- لوحة البيانات ---------------- */
async function me(ctx) { return json({ user: ctx.user }); }

async function summary(ctx) {
  const one = async function (sql) { return (await q1(ctx.env, sql)).n; };
  return json({
    customers: await one('SELECT COUNT(*) AS n FROM customers'),
    invoices: await one('SELECT COUNT(*) AS n FROM invoices'),
    draftInvoices: await one("SELECT COUNT(*) AS n FROM invoices WHERE status = 'draft'"),
    transactions: await one('SELECT COUNT(*) AS n FROM transactions'),
    users: await one('SELECT COUNT(*) AS n FROM users'),
    providers: await qAll(ctx.env, 'SELECT id, name, kind, status FROM providers ORDER BY name'),
    paymentsEnabled: false
  });
}
async function listCustomers(ctx) {
  return json({ customers: await qAll(ctx.env, 'SELECT * FROM customers ORDER BY created_at DESC') });
}
async function addCustomer(ctx) {
  const b = ctx.body || {};
  const name = String(b.name || '').trim();
  const email = String(b.email || '').trim();
  if (name.length < 2) return err('invalid_name', 'الاسم مطلوب');
  if (email && !EMAIL_RE.test(email)) return err('invalid_email', 'بريد إلكتروني غير صالح');
  let id;
  do { id = 'C-' + String(Math.floor(1000 + Math.random() * 89999)); }
  while (await q1(ctx.env, 'SELECT 1 AS x FROM customers WHERE id = ?', id));
  await qRun(ctx.env, 'INSERT INTO customers (id,name,email,phone,country,created_at) VALUES (?,?,?,?,?,?)',
    id, name, email || null, String(b.phone || '').trim() || null,
    String(b.country || '').trim().toUpperCase().slice(0, 2) || null, now());
  await audit(ctx.env, 'إضافة عميل ' + id, ctx.user, ctx.ip);
  return json({ customer: await q1(ctx.env, 'SELECT * FROM customers WHERE id = ?', id) }, 201);
}
async function listInvoices(ctx) {
  return json({ invoices: await qAll(ctx.env, 'SELECT * FROM invoices ORDER BY created_at DESC') });
}
async function listTransactions(ctx) {
  return json({ transactions: await qAll(ctx.env, 'SELECT * FROM transactions ORDER BY created_at DESC') });
}
async function listProviders(ctx) {
  return json({
    providers: await qAll(ctx.env, 'SELECT id, name, kind, status FROM providers ORDER BY name'),
    note: 'لم يتم ربط أي مزود دفع. لا توجد أي حركة أموال آلية في هذا النظام.'
  });
}
async function listAudit(ctx) {
  return json({ entries: await qAll(ctx.env, 'SELECT * FROM audit_log ORDER BY id DESC LIMIT 50') });
}
async function listUsers(ctx) {
  const rows = await qAll(ctx.env, 'SELECT * FROM users ORDER BY created_at ASC');
  return json({ users: rows.map(publicUser) });
}
async function addUser(ctx) {
  const b = ctx.body || {};
  const email = String(b.email || '').trim().toLowerCase();
  const name = String(b.name || '').trim();
  const role = ['admin', 'accountant', 'viewer'].indexOf(String(b.role)) >= 0 ? String(b.role) : 'viewer';
  const password = String(b.password || '');
  if (!EMAIL_RE.test(email)) return err('invalid_email', 'بريد إلكتروني غير صالح');
  if (name.length < 2) return err('invalid_name', 'الاسم مطلوب');
  if (password.length < 10) return err('weak_password', 'كلمة المرور يجب أن تكون 10 أحرف على الأقل');
  if (await q1(ctx.env, 'SELECT 1 AS x FROM users WHERE email = ?', email)) {
    return err('email_exists', 'هذا البريد مسجل مسبقاً', 409);
  }
  const id = 'U-' + crypto.randomUUID();
  await qRun(ctx.env, 'INSERT INTO users (id,email,name,role,password_hash,disabled,created_at) VALUES (?,?,?,?,?,0,?)',
    id, email, name, role, await hashPassword(password), now());
  await audit(ctx.env, 'إنشاء مستخدم ' + email + ' بدور ' + role, ctx.user, ctx.ip);
  return json({ user: publicUser(await q1(ctx.env, 'SELECT * FROM users WHERE id = ?', id)) }, 201);
}

/* ---------------- المحفظة ---------------- */
async function getWallet(ctx) {
  const c = cfg(ctx.env);
  const env = ctx.env;
  return json({
    accounts: await accountsFor(env, ctx.user.id),
    methods: (await qAll(env, 'SELECT * FROM payout_methods WHERE user_id = ? ORDER BY created_at DESC', ctx.user.id)).map(methodOut),
    withdrawals: (await qAll(env, 'SELECT * FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 50', ctx.user.id)).map(withdrawalOut),
    deposits: (await qAll(env, 'SELECT * FROM deposits WHERE user_id = ? ORDER BY created_at DESC LIMIT 30', ctx.user.id)).map(depositOut),
    entries: (await qAll(env, 'SELECT * FROM wallet_entries WHERE user_id = ? ORDER BY id DESC LIMIT 40', ctx.user.id)).map(function (e) {
      return { id: e.id, kind: e.kind, currency: e.currency, amount: cash(e.amount_cents),
        balanceAfter: cash(e.balance_after), note: e.note, createdAt: e.created_at };
    }),
    config: {
      feePercent: c.feePercent, minWithdraw: cash(c.minCents), minWithdrawCents: c.minCents,
      currencies: Object.keys(CURRENCIES).map(function (k) { return { code: k, label: CURRENCIES[k].label, symbol: CURRENCIES[k].symbol }; }),
      networks: Object.keys(NETWORKS).map(function (k) { return { code: k, label: NETWORKS[k].label, currency: NETWORKS[k].currency, hint: NETWORKS[k].hint }; }),
      depositMethods: Object.keys(DEPOSIT_METHODS).map(function (k) { return { code: k, label: DEPOSIT_METHODS[k] }; })
    }
  });
}

async function addMethod(ctx) {
  const b = ctx.body || {};
  const kind = String(b.kind || '');
  if (['crypto', 'exchange', 'bank'].indexOf(kind) < 0) return err('invalid_kind', 'اختر نوع وسيلة الاستلام');
  let network, address, holder = null, currency;
  if (kind === 'crypto') {
    network = String(b.network || '').toUpperCase();
    if (!NETWORKS[network]) return err('invalid_network', 'شبكة غير مدعومة');
    address = String(b.address || '').trim();
    if (!NETWORKS[network].re.test(address)) return err('invalid_address', 'العنوان غير صالح: ' + NETWORKS[network].hint);
    currency = NETWORKS[network].currency;
  } else if (kind === 'exchange') {
    network = 'BINANCE_PAY';
    address = String(b.address || '').replace(/\s+/g, '');
    if (!/^\d{6,12}$/.test(address)) return err('invalid_address', 'Binance Pay ID أرقام فقط (6 إلى 12 رقماً)');
    currency = 'USDT';
  } else {
    network = 'IBAN';
    address = String(b.address || '').replace(/\s+/g, '').toUpperCase();
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(address)) return err('invalid_address', 'رقم IBAN غير صالح');
    holder = String(b.holder || '').trim();
    if (holder.length < 2) return err('invalid_holder', 'اسم صاحب الحساب مطلوب');
    currency = String(b.currency || '').toUpperCase();
    if (BANK_CURRENCIES.indexOf(currency) < 0) return err('invalid_currency', 'عملة الحساب البنكي غير مدعومة');
  }
  if (await q1(ctx.env, 'SELECT 1 AS x FROM payout_methods WHERE user_id = ? AND network = ? AND address = ?', ctx.user.id, network, address)) {
    return err('duplicate_method', 'هذه الوسيلة مضافة مسبقاً', 409);
  }
  const label = String(b.label || '').trim().slice(0, 60) ||
    (kind === 'bank' ? 'حساب بنكي ' + currency : (NETWORKS[network] ? NETWORKS[network].label : 'Binance Pay'));
  const id = 'PM-' + rand6();
  await qRun(ctx.env, `INSERT INTO payout_methods (id,user_id,kind,label,network,address,holder,currency,verified,created_at)
    VALUES (?,?,?,?,?,?,?,?,0,?)`, id, ctx.user.id, kind, label, network, address, holder, currency, now());
  await audit(ctx.env, 'إضافة وسيلة استلام ' + label + ' (' + network + ')', ctx.user, ctx.ip);
  return json({ method: methodOut(await q1(ctx.env, 'SELECT * FROM payout_methods WHERE id = ?', id)) }, 201);
}

async function deleteMethod(ctx) {
  const m = await q1(ctx.env, 'SELECT * FROM payout_methods WHERE id = ? AND user_id = ?', ctx.params.id, ctx.user.id);
  if (!m) return err('not_found', 'الوسيلة غير موجودة', 404);
  const used = await q1(ctx.env, "SELECT 1 AS x FROM withdrawals WHERE method_id = ? AND status IN ('pending','paid')", m.id);
  if (used) return err('in_use', 'لا يمكن حذف وسيلة مرتبطة بطلب سحب', 409);
  await qRun(ctx.env, 'DELETE FROM payout_methods WHERE id = ?', m.id);
  await audit(ctx.env, 'حذف وسيلة استلام ' + m.label, ctx.user, ctx.ip);
  return new Response(null, { status: 204 });
}

async function createWithdrawal(ctx) {
  const b = ctx.body || {};
  const c = cfg(ctx.env);
  const currency = String(b.currency || '').toUpperCase();
  const amount = moneyInput(b.amount);
  const methodId = String(b.methodId || '');
  if (!CURRENCIES[currency]) return err('invalid_currency', 'عملة غير مدعومة');
  if (!amount) return err('invalid_amount', 'أدخل مبلغاً صحيحاً (منزلتين عشريتين كحد أقصى)');
  if (amount < c.minCents) return err('below_minimum', 'الحد الأدنى للسحب ' + cash(c.minCents) + ' ' + currency);
  if (amount > MAX_CENTS) return err('above_maximum', 'المبلغ يتجاوز الحد الأقصى للطلب الواحد');

  const m = await q1(ctx.env, 'SELECT * FROM payout_methods WHERE id = ? AND user_id = ?', methodId, ctx.user.id);
  if (!m) return err('method_not_found', 'اختر وسيلة استلام مضافة مسبقاً', 404);
  if (m.currency !== currency) return err('currency_mismatch', 'وسيلة الاستلام هذه تستقبل ' + m.currency + ' فقط');

  const pending = await q1(ctx.env, "SELECT COUNT(*) AS n FROM withdrawals WHERE user_id = ? AND status = 'pending'", ctx.user.id);
  if (pending.n >= MAX_PENDING) return err('too_many_pending', 'لديك ' + pending.n + ' طلبات معلّقة. انتظر معالجتها.', 429);

  await qRun(ctx.env, 'INSERT OR IGNORE INTO accounts (id,user_id,currency,balance_cents,created_at) VALUES (?,?,?,0,?)',
    'A-' + crypto.randomUUID(), ctx.user.id, currency, now());

  const fee = feeFor(amount, c.feePercent);
  const net = amount - fee;
  const id = 'W-' + rand6();
  const res = await qRun(ctx.env, `INSERT INTO withdrawals
      (id,user_id,currency,amount_cents,fee_cents,net_cents,method_id,method_label,method_kind,
       method_network,method_address,method_holder,status,created_at)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?, 'pending', ?
    WHERE (SELECT a.balance_cents - COALESCE((SELECT SUM(w.amount_cents) FROM withdrawals w
             WHERE w.user_id = ? AND w.currency = ? AND w.status = 'pending'),0)
           FROM accounts a WHERE a.user_id = ? AND a.currency = ?) >= ?`,
    id, ctx.user.id, currency, amount, fee, net, m.id, m.label, m.kind, m.network, m.address, m.holder, now(),
    ctx.user.id, currency, ctx.user.id, currency, amount);
  if (!res.meta.changes) return err('insufficient_funds', 'الرصيد المتاح لا يكفي');

  await audit(ctx.env, 'طلب سحب ' + cash(amount) + ' ' + currency + ' إلى ' + m.label, ctx.user, ctx.ip);
  return json({
    withdrawal: withdrawalOut(await q1(ctx.env, 'SELECT * FROM withdrawals WHERE id = ?', id)),
    accounts: await accountsFor(ctx.env, ctx.user.id),
    message: 'تم حجز المبلغ وإرسال الطلب للمراجعة'
  }, 201);
}

async function cancelWithdrawal(ctx) {
  const w = await q1(ctx.env, 'SELECT * FROM withdrawals WHERE id = ? AND user_id = ?', ctx.params.id, ctx.user.id);
  if (!w) return err('not_found', 'الطلب غير موجود', 404);
  const res = await qRun(ctx.env, "UPDATE withdrawals SET status = 'cancelled', reviewed_at = ? WHERE id = ? AND status = 'pending'", now(), w.id);
  if (!res.meta.changes) return err('not_pending', 'لا يمكن إلغاء طلب تمت معالجته', 409);
  await audit(ctx.env, 'إلغاء طلب سحب ' + w.id, ctx.user, ctx.ip);
  return json({ accounts: await accountsFor(ctx.env, ctx.user.id) });
}

async function createDeposit(ctx) {
  const b = ctx.body || {};
  const currency = String(b.currency || '').toUpperCase();
  const amount = moneyInput(b.amount);
  const provider = String(b.provider || '');
  const reference = String(b.reference || '').trim().slice(0, 120);
  if (!CURRENCIES[currency]) return err('invalid_currency', 'عملة غير مدعومة');
  if (!amount) return err('invalid_amount', 'أدخل مبلغاً صحيحاً');
  if (amount > MAX_CENTS) return err('above_maximum', 'المبلغ كبير جداً');
  if (!DEPOSIT_METHODS[provider]) return err('invalid_provider', 'اختر وسيلة الإيداع');
  if (reference.length < 3) return err('missing_reference', 'أدخل رقم عملية الإيداع أو المرجع');
  const id = 'D-' + rand6();
  await qRun(ctx.env, `INSERT INTO deposits (id,user_id,currency,amount_cents,provider,reference,status,created_at)
    VALUES (?,?,?,?,?,?, 'pending', ?)`, id, ctx.user.id, currency, amount, provider, reference, now());
  await audit(ctx.env, 'إعلان إيداع ' + cash(amount) + ' ' + currency + ' عبر ' + provider, ctx.user, ctx.ip);
  return json({ deposit: depositOut(await q1(ctx.env, 'SELECT * FROM deposits WHERE id = ?', id)), message: 'سُجّل الإيداع بانتظار التحقق' }, 201);
}

async function adminPayouts(ctx) {
  const ws = await qAll(ctx.env, `SELECT w.*, u.email AS user_email, u.name AS user_name
    FROM withdrawals w JOIN users u ON u.id = w.user_id WHERE w.status = 'pending' ORDER BY w.created_at ASC`);
  const ds = await qAll(ctx.env, `SELECT d.*, u.email AS user_email, u.name AS user_name
    FROM deposits d JOIN users u ON u.id = d.user_id WHERE d.status = 'pending' ORDER BY d.created_at ASC`);
  return json({ withdrawals: ws.map(withdrawalOut), deposits: ds.map(depositOut) });
}

async function payWithdrawal(ctx) {
  const b = ctx.body || {};
  const reference = String(b.reference || '').trim().slice(0, 160);
  const note = String(b.note || '').trim().slice(0, 300);
  if (reference.length < 3) return err('missing_reference', 'أدخل رقم عملية التحويل (tx hash أو مرجع بنكي)');
  const w = await q1(ctx.env, 'SELECT * FROM withdrawals WHERE id = ?', ctx.params.id);
  if (!w) return err('not_found', 'الطلب غير موجود', 404);
  if (w.status !== 'pending') return err('not_pending', 'الطلب ليس معلّقاً', 409);

  const upd = await qRun(ctx.env, `UPDATE withdrawals SET status='paid', reference=?, note=?, reviewed_by=?, reviewed_at=?
    WHERE id=? AND status='pending'`, reference, note || null, ctx.user.email, now(), w.id);
  if (!upd.meta.changes) return err('not_pending', 'الطلب ليس معلّقاً', 409);

  const bal = await qRun(ctx.env, 'UPDATE accounts SET balance_cents = balance_cents - ? WHERE user_id = ? AND currency = ? AND balance_cents >= ?',
    w.amount_cents, w.user_id, w.currency, w.amount_cents);
  if (!bal.meta.changes) {
    await qRun(ctx.env, `UPDATE withdrawals SET status='pending', reference=NULL, note=NULL, reviewed_by=NULL, reviewed_at=NULL WHERE id=?`, w.id);
    return err('ledger_mismatch', 'رصيد الحساب لا يطابق الطلب — راجع السجل', 409);
  }
  const after = await q1(ctx.env, 'SELECT balance_cents FROM accounts WHERE user_id = ? AND currency = ?', w.user_id, w.currency);
  await qRun(ctx.env, `INSERT INTO wallet_entries (user_id,currency,kind,amount_cents,balance_after,withdrawal_id,note,created_at)
    VALUES (?,?,?,?,?,?,?,?)`, w.user_id, w.currency, 'withdraw', -w.amount_cents, after.balance_cents, w.id,
    'سحب إلى ' + w.method_label + ' · عمولة ' + cash(w.fee_cents) + ' · صافي ' + cash(w.net_cents), now());

  await audit(ctx.env, 'تعليم طلب سحب ' + w.id + ' كمدفوع · مرجع ' + reference, ctx.user, ctx.ip);
  return json({
    withdrawal: withdrawalOut(await q1(ctx.env, 'SELECT * FROM withdrawals WHERE id = ?', w.id)),
    accounts: await accountsFor(ctx.env, w.user_id)
  });
}

async function rejectWithdrawal(ctx) {
  const note = String((ctx.body && ctx.body.note) || '').trim().slice(0, 300);
  const w = await q1(ctx.env, 'SELECT * FROM withdrawals WHERE id = ?', ctx.params.id);
  if (!w) return err('not_found', 'الطلب غير موجود', 404);
  const res = await qRun(ctx.env, `UPDATE withdrawals SET status='rejected', note=?, reviewed_by=?, reviewed_at=?
    WHERE id=? AND status='pending'`, note || null, ctx.user.email, now(), w.id);
  if (!res.meta.changes) return err('not_pending', 'الطلب ليس معلّقاً', 409);
  await audit(ctx.env, 'رفض طلب سحب ' + w.id, ctx.user, ctx.ip);
  return json({
    withdrawal: withdrawalOut(await q1(ctx.env, 'SELECT * FROM withdrawals WHERE id = ?', w.id)),
    accounts: await accountsFor(ctx.env, w.user_id)
  });
}

async function confirmDeposit(ctx) {
  const note = String((ctx.body && ctx.body.note) || '').trim().slice(0, 300);
  const d = await q1(ctx.env, 'SELECT * FROM deposits WHERE id = ?', ctx.params.id);
  if (!d) return err('not_found', 'الإيداع غير موجود', 404);
  const upd = await qRun(ctx.env, `UPDATE deposits SET status='confirmed', note=?, reviewed_by=?, reviewed_at=?
    WHERE id=? AND status='pending'`, note || null, ctx.user.email, now(), d.id);
  if (!upd.meta.changes) return err('not_pending', 'الإيداع ليس معلّقاً', 409);
  await qRun(ctx.env, 'INSERT OR IGNORE INTO accounts (id,user_id,currency,balance_cents,created_at) VALUES (?,?,?,0,?)',
    'A-' + crypto.randomUUID(), d.user_id, d.currency, now());
  await qRun(ctx.env, 'UPDATE accounts SET balance_cents = balance_cents + ? WHERE user_id = ? AND currency = ?',
    d.amount_cents, d.user_id, d.currency);
  const after = await q1(ctx.env, 'SELECT balance_cents FROM accounts WHERE user_id = ? AND currency = ?', d.user_id, d.currency);
  await qRun(ctx.env, `INSERT INTO wallet_entries (user_id,currency,kind,amount_cents,balance_after,deposit_id,note,created_at)
    VALUES (?,?,?,?,?,?,?,?)`, d.user_id, d.currency, 'credit', d.amount_cents, after.balance_cents, d.id,
    'إيداع عبر ' + (DEPOSIT_METHODS[d.provider] || d.provider) + ' · ' + (d.reference || ''), now());
  await audit(ctx.env, 'تأكيد إيداع ' + d.id + ' بمبلغ ' + cash(d.amount_cents) + ' ' + d.currency, ctx.user, ctx.ip);
  return json({ deposit: depositOut(await q1(ctx.env, 'SELECT * FROM deposits WHERE id = ?', d.id)) });
}

async function rejectDeposit(ctx) {
  const note = String((ctx.body && ctx.body.note) || '').trim().slice(0, 300);
  const d = await q1(ctx.env, 'SELECT * FROM deposits WHERE id = ?', ctx.params.id);
  if (!d) return err('not_found', 'الإيداع غير موجود', 404);
  const res = await qRun(ctx.env, `UPDATE deposits SET status='rejected', note=?, reviewed_by=?, reviewed_at=?
    WHERE id=? AND status='pending'`, note || null, ctx.user.email, now(), d.id);
  if (!res.meta.changes) return err('not_pending', 'الإيداع ليس معلّقاً', 409);
  await audit(ctx.env, 'رفض إيداع ' + d.id, ctx.user, ctx.ip);
  return json({ deposit: depositOut(await q1(ctx.env, 'SELECT * FROM deposits WHERE id = ?', d.id)) });
}

/* ---------------- البطاقات والإعدادات والدوات ---------------- */
const FX = { USD: 1, EUR: 0.92, ILS: 3.72, USDT: 1 };
function cardOut(c) {
  return { id: c.id, bank: c.bank, brand: c.brand, nick: c.nick, currency: c.currency, last4: c.last4,
    exp: c.exp, holder: c.holder, enabled: !!c.enabled, provider: c.provider || '', linked: !!c.linked,
    createdAt: c.created_at };
}
function invoiceOut(i) {
  return { id: i.id, customerId: i.customer_id, customerName: i.customer, amount: Number(i.amount),
    currency: i.currency, desc: i.description || '', status: i.status, due: i.due_date,
    createdAt: i.created_at, sig: 'SIG-' + String(i.id).replace(/[^A-Z0-9]/gi, '').slice(-6) };
}
function txOut(t) {
  return { id: t.id, customer: t.customer || '', provider: t.provider || 'wallet', amount: Number(t.amount),
    currency: t.currency, date: t.created_at, status: t.status, method: t.method || '',
    invoice: t.invoice_id || '', device: t.device || 'Web', ref: t.reference || '', sig: t.sig || '' };
}

async function overview(ctx) {
  const env = ctx.env;
  const isAdmin = ctx.user.role === 'admin';
  const customers = await qAll(env, 'SELECT * FROM customers ORDER BY created_at DESC');
  const invoices = await qAll(env, 'SELECT * FROM invoices ORDER BY created_at DESC');
  const txs = await qAll(env, 'SELECT * FROM transactions ORDER BY created_at DESC LIMIT 200');
  const cards = await qAll(env, 'SELECT * FROM cards WHERE user_id = ? ORDER BY created_at DESC', ctx.user.id);
  const provRows = await qAll(env, 'SELECT * FROM providers ORDER BY name');
  const cfgRow = await q1(env, "SELECT * FROM settings WHERE id = 'cfg'");
  const phones = await qAll(env, 'SELECT * FROM phones');
  const devices = await qAll(env, 'SELECT * FROM devices');
  const messages = await qAll(env, 'SELECT * FROM messages ORDER BY id DESC LIMIT 40');
  const requests = await qAll(env, "SELECT * FROM sim_requests WHERE status IN ('waiting','approved_msg') ORDER BY created_at DESC LIMIT 1");
  const auditRows = await qAll(env, 'SELECT * FROM audit_log ORDER BY id DESC LIMIT 40');
  const sessionRows = await qAll(env, 'SELECT id, user_agent, ip, created_at, expires_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC', ctx.user.id);
  const userRows = isAdmin ? await qAll(env, 'SELECT * FROM users ORDER BY created_at ASC') : [{ id: ctx.user.id, name: ctx.user.name, email: ctx.user.email, role: ctx.user.role, disabled: 0 }];
  const accounts = await accountsFor(env, ctx.user.id);

  const providers = {};
  provRows.forEach(function (p) {
    providers[p.id] = { name: p.name, kind: p.kind, status: p.status, env: p.env || '', key: p.key_last4 ? '••••' + p.key_last4 : '', cur: ['USD', 'EUR', 'ILS'] };
  });
  const wallets = accounts.reduce(function (s, a) { return s + (Number(a.balance) / (FX[a.currency] || 1)); }, 0);

  return json({
    user: { id: ctx.user.id, name: ctx.user.name, email: ctx.user.email, role: ctx.user.role },
    customers: customers.map(function (c) { return { id: c.id, name: c.name, email: c.email, phone: c.phone, country: c.country, createdAt: c.created_at }; }),
    invoices: invoices.map(invoiceOut),
    txs: txs.map(txOut),
    cards: cards.map(cardOut),
    providers: providers,
    users: userRows.map(function (u) { return { id: u.id, name: u.name, email: u.email, role: u.role, active: !u.disabled }; }),
    sessions: sessionRows.map(function (s) {
      return { id: s.id, device: String(s.user_agent || 'Unknown').slice(0, 60), ip: s.ip || '—',
        last: s.created_at, current: s.id === ctx.user.sessionId };
    }),
    audit: auditRows.map(function (a) { return { id: String(a.id), time: a.created_at, actor: a.actor || 'system', action: a.action }; }),
    settings: { terminalId: cfgRow ? cfgRow.terminal_id : 'GP-POS-01', merchant: cfgRow ? cfgRow.merchant : 'GlobalPay Store',
      currency: cfgRow ? cfgRow.currency : 'USD', receipts: cfgRow ? !!cfgRow.receipts : true },
    phones: phones.reduce(function (o, p) {
      o[p.id] = { title: p.title, number: p.number, carrier: p.carrier, sim: p.sim,
        connected: !!p.connected, forwarding: !!p.forwarding, lastSeen: p.last_seen || now() };
      return o;
    }, {}),
    devices: devices.map(function (d) { return { id: d.id, name: d.name, type: d.type, sim: d.sim || '—', status: d.status, lastSeen: d.last_seen }; }),
    messages: messages.map(function (m) { return { id: String(m.id), phone: m.phone, from: m.sender, text: m.body, time: m.created_at, type: m.kind }; }),
    approvals: requests.map(function (r) { return { id: r.id, number: r.number, status: r.status, createdAt: r.created_at }; }),
    emergency: cfgRow ? !!cfgRow.emergency : false,
    wallet: { balance: wallets, currency: 'USD' },
    accounts: accounts
  });
}

async function addCard(ctx) {
  const b = ctx.body || {};
  const bank = String(b.bank || '').trim().slice(0, 60);
  const nick = String(b.nick || '').trim().slice(0, 40);
  const holder = String(b.holder || '').trim().toUpperCase().slice(0, 60);
  const last4 = String(b.last4 || '').trim();
  const exp = String(b.exp || '').trim();
  const brand = String(b.brand || 'Visa').trim().slice(0, 20);
  const currency = String(b.currency || 'USD').toUpperCase();
  if (!bank || !nick || !holder) return err('missing_fields', 'أكمل بيانات البطاقة');
  if (!/^\d{4}$/.test(last4)) return err('invalid_last4', 'آخر 4 أرقام غير صحيحة');
  if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(exp)) return err('invalid_exp', 'تاريخ الانتهاء يجب أن يكون MM/YY');
  const id = 'CD-' + rand6();
  await qRun(ctx.env, `INSERT INTO cards (id,user_id,bank,brand,nick,currency,last4,exp,holder,enabled,provider,linked,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,1,NULL,0,?)`, id, ctx.user.id, bank, brand, nick, currency, last4, exp, holder, now());
  await audit(ctx.env, 'إضافة بطاقة ••••' + last4, ctx.user, ctx.ip);
  return json({ card: cardOut(await q1(ctx.env, 'SELECT * FROM cards WHERE id = ?', id)) }, 201);
}
async function toggleCard(ctx) {
  const c = await q1(ctx.env, 'SELECT * FROM cards WHERE id = ? AND user_id = ?', ctx.params.id, ctx.user.id);
  if (!c) return err('not_found', 'البطاقة غير موجودة', 404);
  await qRun(ctx.env, 'UPDATE cards SET enabled = ? WHERE id = ?', c.enabled ? 0 : 1, c.id);
  await audit(ctx.env, (c.enabled ? 'تعطيل' : 'تفعيل') + ' البطاقة ••••' + c.last4, ctx.user, ctx.ip);
  return json({ card: cardOut(await q1(ctx.env, 'SELECT * FROM cards WHERE id = ?', c.id)) });
}
async function linkCard(ctx) {
  const c = await q1(ctx.env, 'SELECT * FROM cards WHERE id = ? AND user_id = ?', ctx.params.id, ctx.user.id);
  if (!c) return err('not_found', 'البطاقة غير موجودة', 404);
  const pid = String((ctx.body || {}).provider || '');
  const p = await q1(ctx.env, 'SELECT * FROM providers WHERE id = ?', pid);
  if (!p) return err('invalid_provider', 'مزود غير معروف');
  await qRun(ctx.env, 'UPDATE cards SET provider = ?, linked = 1 WHERE id = ?', pid, c.id);
  await audit(ctx.env, 'ربط بطاقة ••••' + c.last4 + ' بمزود ' + p.name, ctx.user, ctx.ip);
  return json({ card: cardOut(await q1(ctx.env, 'SELECT * FROM cards WHERE id = ?', c.id)), warning: 'ربط سجلي فقط — لا تتم أي عملية دفع قبل حساب التاجر ومفاتيح المزود' });
}
async function deleteCard(ctx) {
  const c = await q1(ctx.env, 'SELECT * FROM cards WHERE id = ? AND user_id = ?', ctx.params.id, ctx.user.id);
  if (!c) return err('not_found', 'البطاقة غير موجودة', 404);
  await qRun(ctx.env, 'DELETE FROM cards WHERE id = ?', c.id);
  await audit(ctx.env, 'حذف البطاقة ••••' + c.last4, ctx.user, ctx.ip);
  return new Response(null, { status: 204 });
}

async function addInvoice(ctx) {
  const b = ctx.body || {};
  const cust = await q1(ctx.env, 'SELECT * FROM customers WHERE id = ?', String(b.customerId || ''));
  if (!cust) return err('invalid_customer', 'اختر عميلاً موجوداً');
  const cents = moneyInput(b.amount);
  if (!cents) return err('invalid_amount', 'أدخل مبلغاً صحيحاً');
  const currency = String(b.currency || 'USD').toUpperCase();
  if (!CURRENCIES[currency]) return err('invalid_currency', 'العملة غير مدعومة');
  const due = String(b.due || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return err('invalid_due', 'أدخل تاريخ استحقاق صحيح');
  let id;
  do { id = 'INV-' + String(Math.floor(100000 + Math.random() * 899999)); }
  while (await q1(ctx.env, 'SELECT 1 AS x FROM invoices WHERE id = ?', id));
  await qRun(ctx.env, `INSERT INTO invoices (id,customer_id,customer,amount,currency,description,status,due_date,created_at)
    VALUES (?,?,?,?,?,?, 'draft', ?,?)`, id, cust.id, cust.name, cents / 100, currency,
    String(b.desc || '').trim().slice(0, 300) || null, due, now());
  await audit(ctx.env, 'إنشاء فاتورة ' + id, ctx.user, ctx.ip);
  return json({ invoice: invoiceOut(await q1(ctx.env, 'SELECT * FROM invoices WHERE id = ?', id)) }, 201);
}
async function invoiceAction(ctx, from, to, label) {
  const inv = await q1(ctx.env, 'SELECT * FROM invoices WHERE id = ?', ctx.params.id);
  if (!inv) return err('not_found', 'الفاتورة غير موجودة', 404);
  if (inv.status !== from) return err('invalid_status', 'لا يمكن تنفيذ هذه العملية على الحالة الحالية', 409);
  await qRun(ctx.env, 'UPDATE invoices SET status = ? WHERE id = ? AND status = ?', to, inv.id, from);
  await audit(ctx.env, label + ' ' + inv.id, ctx.user, ctx.ip);
  return json({ invoice: invoiceOut(await q1(ctx.env, 'SELECT * FROM invoices WHERE id = ?', inv.id)) });
}
async function sendInvoice(ctx) { return invoiceAction(ctx, 'draft', 'pending', 'إرسال الفاتورة'); }
async function cancelInvoice(ctx) {
  const inv = await q1(ctx.env, 'SELECT * FROM invoices WHERE id = ?', ctx.params.id);
  if (!inv) return err('not_found', 'الفاتورة غير موجودة', 404);
  if (inv.status !== 'draft' && inv.status !== 'pending') return err('invalid_status', 'لا يمكن إلغاء فاتورة مدفوعة أو ملغاة', 409);
  await qRun(ctx.env, "UPDATE invoices SET status = 'cancelled' WHERE id = ?", inv.id);
  await audit(ctx.env, 'إلغاء الفاتورة ' + inv.id, ctx.user, ctx.ip);
  return json({ invoice: invoiceOut(await q1(ctx.env, 'SELECT * FROM invoices WHERE id = ?', inv.id)) });
}

async function payInvoice(ctx) {
  const inv = await q1(ctx.env, 'SELECT * FROM invoices WHERE id = ?', ctx.params.id);
  if (!inv) return err('not_found', 'الفاتورة غير موجودة', 404);
  if (inv.status !== 'pending') return err('invalid_status', 'الفاتورة ليست معلّقة', 409);
  if (!CURRENCIES[inv.currency]) return err('unsupported_currency', 'عملة الفاتورة غير مدعومة في المحفظة');
  const cents = Math.round(Number(inv.amount) * 100);
  const upd = await qRun(ctx.env, "UPDATE invoices SET status = 'paid' WHERE id = ? AND status = 'pending'", inv.id);
  if (!upd.meta.changes) return err('invalid_status', 'الفاتورة ليست معلّقة', 409);
  await qRun(ctx.env, 'INSERT OR IGNORE INTO accounts (id,user_id,currency,balance_cents,created_at) VALUES (?,?,?,0,?)',
    'A-' + crypto.randomUUID(), ctx.user.id, inv.currency, now());
  await qRun(ctx.env, 'UPDATE accounts SET balance_cents = balance_cents + ? WHERE user_id = ? AND currency = ?',
    cents, ctx.user.id, inv.currency);
  const after = await q1(ctx.env, 'SELECT balance_cents FROM accounts WHERE user_id = ? AND currency = ?', ctx.user.id, inv.currency);
  const txId = 'TX-' + rand6();
  const ref = 'INVPAY-' + rand6();
  await qRun(ctx.env, `INSERT INTO transactions (id,customer,amount,currency,method,status,reference,created_at,provider,invoice_id,sig,device)
    VALUES (?,?,?,?,?, 'success', ?,?, 'invoice', ?, ?, 'Web')`,
    txId, inv.customer, inv.amount, inv.currency, 'تسجيل سداد فاتورة', ref, now(), inv.id,
    'SIG-' + Math.random().toString(36).slice(2, 8).toUpperCase());
  await qRun(ctx.env, `INSERT INTO wallet_entries (user_id,currency,kind,amount_cents,balance_after,note,created_at)
    VALUES (?,?,?,?,?,?,?)`, ctx.user.id, inv.currency, 'credit', cents, after.balance_cents,
    'سداد فاتورة ' + inv.id + ' — ' + inv.customer, now());
  await audit(ctx.env, 'تسجيل سداد الفاتورة ' + inv.id + ' وإضافة المبلغ للمحفظة', ctx.user, ctx.ip);
  return json({ invoice: invoiceOut(await q1(ctx.env, 'SELECT * FROM invoices WHERE id = ?', inv.id)),
    accounts: await accountsFor(ctx.env, ctx.user.id) });
}
async function refundInvoice(ctx) {
  const inv = await q1(ctx.env, 'SELECT * FROM invoices WHERE id = ?', ctx.params.id);
  if (!inv) return err('not_found', 'الفاتورة غير موجودة', 404);
  if (inv.status !== 'paid') return err('invalid_status', 'الفاتورة ليست مدفوعة', 409);
  const cents = Math.round(Number(inv.amount) * 100);
  const debit = await qRun(ctx.env, `UPDATE accounts SET balance_cents = balance_cents - ?
    WHERE user_id = ? AND currency = ? AND balance_cents >= ?`, cents, ctx.user.id, inv.currency, cents);
  if (!debit.meta.changes) return err('insufficient_funds', 'رصيد المحفظة لا يكفي للاسترداد');
  const upd = await qRun(ctx.env, "UPDATE invoices SET status = 'refunded' WHERE id = ? AND status = 'paid'", inv.id);
  if (!upd.meta.changes) return err('invalid_status', 'الفاتورة ليست مدفوعة', 409);
  const after = await q1(ctx.env, 'SELECT balance_cents FROM accounts WHERE user_id = ? AND currency = ?', ctx.user.id, inv.currency);
  await qRun(ctx.env, `INSERT INTO wallet_entries (user_id,currency,kind,amount_cents,balance_after,note,created_at)
    VALUES (?,?,?,?,?,?,?)`, ctx.user.id, inv.currency, 'debit', -cents, after.balance_cents,
    'استرداد فاتورة ' + inv.id, now());
  await audit(ctx.env, 'استرداد الفاتورة ' + inv.id, ctx.user, ctx.ip);
  return json({ invoice: invoiceOut(await q1(ctx.env, 'SELECT * FROM invoices WHERE id = ?', inv.id)) });
}

async function togglePhone(ctx) {
  const key = String(ctx.params.id || '');
  const p = await q1(ctx.env, 'SELECT * FROM phones WHERE id = ?', key);
  if (!p) return err('not_found', 'الهاتف غير موجود', 404);
  const on = p.connected ? 0 : 1;
  await qRun(ctx.env, 'UPDATE phones SET connected = ?, last_seen = ? WHERE id = ?', on, now(), key);
  await qRun(ctx.env, 'UPDATE devices SET status = ?, last_seen = ? WHERE id = ?', on ? 'online' : 'offline', now(), key === 'p1' ? 'DV-01' : 'DV-02');
  await audit(ctx.env, (on ? 'تسجيل اتصال' : 'قطع اتصال') + ' — ' + p.title, ctx.user, ctx.ip);
  const row = await q1(ctx.env, 'SELECT * FROM phones WHERE id = ?', key);
  return json({ phone: { title: row.title, number: row.number, carrier: row.carrier, sim: row.sim,
    connected: !!row.connected, forwarding: !!row.forwarding, lastSeen: row.last_seen } });
}
async function requestSim(ctx) {
  const number = String((ctx.body || {}).number || '').trim().slice(0, 30);
  if (number.length < 6) return err('invalid_number', 'أدخل رقم الشريحة أولاً');
  const id = 'RQ-' + rand6();
  await qRun(ctx.env, 'UPDATE sim_requests SET status = ? WHERE status IN (?,?)', 'replaced', 'waiting', 'approved_msg');
  await qRun(ctx.env, 'INSERT INTO sim_requests (id,number,status,created_at) VALUES (?,?,?,?)', id, number, 'waiting', now());
  await audit(ctx.env, 'طلب ربط شريحة ' + number, ctx.user, ctx.ip);
  return json({ approval: { id: id, number: number, status: 'waiting', createdAt: now() } }, 201);
}
async function simulateSim(ctx) {
  const r = await q1(ctx.env, 'SELECT * FROM sim_requests WHERE id = ?', ctx.params.id);
  if (!r || r.status !== 'waiting') return err('invalid_status', 'لا يوجد طلب بانتظار الموافقة', 409);
  await qRun(ctx.env, "UPDATE sim_requests SET status = 'approved_msg' WHERE id = ?", r.id);
  await qRun(ctx.env, 'INSERT INTO messages (phone,sender,body,kind,created_at) VALUES (?,?,?,?,?)',
    'p2', 'SIM ' + r.number, 'رسالة موافقة: أوافق على ربط رسائل هذا الرقم بمنصة GlobalPay', 'approval', now());
  await audit(ctx.env, 'وصول رسالة موافقة من الشريحة ' + r.number, ctx.user, ctx.ip);
  return json({ ok: true, messages: await qAll(ctx.env, 'SELECT * FROM messages ORDER BY id DESC LIMIT 1') });
}
async function approveSim(ctx) {
  const r = await q1(ctx.env, 'SELECT * FROM sim_requests WHERE id = ?', ctx.params.id);
  if (!r || r.status !== 'approved_msg') return err('invalid_status', 'لا توجد رسالة موافقة لهذا الطلب', 409);
  await qRun(ctx.env, "UPDATE sim_requests SET status = 'approved' WHERE id = ?", r.id);
  await qRun(ctx.env, "UPDATE phones SET forwarding = 1 WHERE id = 'p1'");
  await audit(ctx.env, 'الموافقة على ربط الشريحة ' + r.number + ' وتفعيل تحويل الرسائل', ctx.user, ctx.ip);
  return json({ ok: true });
}
async function rejectSim(ctx) {
  const r = await q1(ctx.env, 'SELECT * FROM sim_requests WHERE id = ?', ctx.params.id);
  if (!r) return err('not_found', 'الطلب غير موجود', 404);
  await qRun(ctx.env, "UPDATE sim_requests SET status = 'rejected' WHERE id = ?", r.id);
  await audit(ctx.env, 'رفض طلب ربط الشريحة ' + r.number, ctx.user, ctx.ip);
  return json({ ok: true });
}
async function toggleEmergency(ctx) {
  const cfgRow = await q1(ctx.env, "SELECT * FROM settings WHERE id = 'cfg'");
  const on = cfgRow && cfgRow.emergency ? 0 : 1;
  await qRun(ctx.env, "UPDATE settings SET emergency = ? WHERE id = 'cfg'", on);
  await audit(ctx.env, (on ? 'تفعيل' : 'إيقاف') + ' وضع الطوارئ للرسائل', ctx.user, ctx.ip);
  return json({ emergency: !!on });
}

async function connectProvider(ctx) {
  const p = await q1(ctx.env, 'SELECT * FROM providers WHERE id = ?', ctx.params.id);
  if (!p) return err('not_found', 'المزود غير موجود', 404);
  const key = String((ctx.body || {}).key || '').trim();
  const envName = String((ctx.body || {}).env || 'sandbox');
  if (key.length < 8) return err('invalid_key', 'مفتاح غير صحيح');
  await qRun(ctx.env, "UPDATE providers SET status = 'pending_keys', env = ?, key_last4 = ? WHERE id = ?",
    envName === 'live' ? 'live' : 'sandbox', key.slice(-4), p.id);
  await audit(ctx.env, 'تسجيل طلب ربط مزود ' + p.name + ' (' + envName + ') — المفتاح غير مخزَّن', ctx.user, ctx.ip);
  return json({ provider: { id: p.id, status: 'pending_keys', env: envName, key: '••••' + key.slice(-4) },
    message: 'سُجّل الطلب. المفتاح الكامل لا يُخزَّن في قاعدة البيانات — يُضاف كسر (Secret) على السيرفر لتفعيل المزود.' });
}
async function testProvider(ctx) {
  const p = await q1(ctx.env, 'SELECT * FROM providers WHERE id = ?', ctx.params.id);
  if (!p) return err('not_found', 'المزود غير موجود', 404);
  await audit(ctx.env, 'اختبار اتصال مزود ' + p.name, ctx.user, ctx.ip);
  return json({ ok: false, status: p.status,
    message: 'لا يمكن الاتصال: لم تُضف مفاتيح ' + p.name + ' على السيرفر بعد. المفاتيح تُحفظ كأسرار ولا تمر عبر الواجهة.' });
}
async function disconnectProvider(ctx) {
  const p = await q1(ctx.env, 'SELECT * FROM providers WHERE id = ?', ctx.params.id);
  if (!p) return err('not_found', 'المزود غير موجود', 404);
  await qRun(ctx.env, "UPDATE providers SET status = 'not_configured', key_last4 = NULL, env = NULL WHERE id = ?", p.id);
  await audit(ctx.env, 'فصل المزود ' + p.name, ctx.user, ctx.ip);
  return json({ ok: true });
}

async function saveSettings(ctx) {
  const b = ctx.body || {};
  const merchant = String(b.merchant || '').trim().slice(0, 60);
  const terminalId = String(b.terminalId || '').trim().slice(0, 30);
  const currency = String(b.currency || 'USD').toUpperCase();
  const receipts = b.receipts ? 1 : 0;
  if (!merchant || !terminalId) return err('missing_fields', 'أكمل اسم التاجر ورقم الجهاز');
  if (!CURRENCIES[currency]) return err('invalid_currency', 'العملة غير مدعومة');
  await qRun(ctx.env, "UPDATE settings SET merchant = ?, terminal_id = ?, currency = ?, receipts = ? WHERE id = 'cfg'",
    merchant, terminalId, currency, receipts);
  await audit(ctx.env, 'تحديث إعدادات الماكينة', ctx.user, ctx.ip);
  return json({ settings: { merchant: merchant, terminalId: terminalId, currency: currency, receipts: !!receipts } });
}
async function changePassword(ctx) {
  const b = ctx.body || {};
  const current = String(b.current || '');
  const next = String(b.next || '');
  if (next.length < 10) return err('weak_password', 'كلمة المرور الجديدة يجب أن تكون 10 أحرف على الأقل');
  const u = await q1(ctx.env, 'SELECT * FROM users WHERE id = ?', ctx.user.id);
  if (!u || !(await verifyPassword(current, u.password_hash))) return err('invalid_credentials', 'كلمة المرور الحالية غير صحيحة', 401);
  await qRun(ctx.env, 'UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(next), ctx.user.id);
  await qRun(ctx.env, 'DELETE FROM sessions WHERE user_id = ? AND id <> ?', ctx.user.id, ctx.user.sessionId);
  await audit(ctx.env, 'تغيير كلمة المرور', ctx.user, ctx.ip);
  return json({ ok: true, message: 'تم تغيير كلمة المرور وإنهاء الجلسات الأخرى' });
}
async function killSession(ctx) {
  const s = await q1(ctx.env, 'SELECT * FROM sessions WHERE id = ? AND user_id = ?', ctx.params.id, ctx.user.id);
  if (!s) return err('not_found', 'الجلسة غير موجودة', 404);
  if (s.id === ctx.user.sessionId) return err('current_session', 'لا يمكن إنهاء الجلسة الحالية من هنا', 409);
  await qRun(ctx.env, 'DELETE FROM sessions WHERE id = ?', s.id);
  await audit(ctx.env, 'إنهاء جلسة مستخدم', ctx.user, ctx.ip);
  return json({ ok: true });
}

/* ---------------- التوجيه ---------------- */
const ROUTES = [
  ['GET', /^\/api\/overview$/, overview, true],
  ['POST', /^\/api\/cards$/, addCard, true],
  ['POST', /^\/api\/cards\/([^/]+)\/toggle$/, toggleCard, true],
  ['POST', /^\/api\/cards\/([^/]+)\/link$/, linkCard, true],
  ['DELETE', /^\/api\/cards\/([^/]+)$/, deleteCard, true],
  ['POST', /^\/api\/invoices$/, addInvoice, true],
  ['POST', /^\/api\/invoices\/([^/]+)\/send$/, sendInvoice, true],
  ['POST', /^\/api\/invoices\/([^/]+)\/pay$/, payInvoice, true],
  ['POST', /^\/api\/invoices\/([^/]+)\/cancel$/, cancelInvoice, true],
  ['POST', /^\/api\/invoices\/([^/]+)\/refund$/, refundInvoice, true],
  ['POST', /^\/api\/dual\/phones\/([^/]+)\/toggle$/, togglePhone, true],
  ['POST', /^\/api\/dual\/requests$/, requestSim, true],
  ['POST', /^\/api\/dual\/requests\/([^/]+)\/simulate$/, simulateSim, true],
  ['POST', /^\/api\/dual\/requests\/([^/]+)\/approve$/, approveSim, true],
  ['POST', /^\/api\/dual\/requests\/([^/]+)\/reject$/, rejectSim, true],
  ['POST', /^\/api\/dual\/emergency$/, toggleEmergency, true],
  ['POST', /^\/api\/providers\/([^/]+)\/connect$/, connectProvider, true],
  ['POST', /^\/api\/providers\/([^/]+)\/test$/, testProvider, true],
  ['POST', /^\/api\/providers\/([^/]+)\/disconnect$/, disconnectProvider, true],
  ['POST', /^\/api\/settings$/, saveSettings, true],
  ['POST', /^\/api\/me\/password$/, changePassword, true],
  ['DELETE', /^\/api\/sessions\/([^/]+)$/, killSession, true],

  ['GET', /^\/healthz$/, async function () { return json({ ok: true, time: now() }); }],
  ['GET', /^\/api\/setup\/status$/, setupStatus],
  ['POST', /^\/api\/setup$/, setup],
  ['POST', /^\/api\/auth\/login$/, login],
  ['POST', /^\/api\/auth\/logout$/, logout, true],
  ['GET', /^\/api\/me$/, me, true],
  ['GET', /^\/api\/summary$/, summary, true],
  ['GET', /^\/api\/customers$/, listCustomers, true],
  ['POST', /^\/api\/customers$/, addCustomer, true],
  ['GET', /^\/api\/invoices$/, listInvoices, true],
  ['GET', /^\/api\/transactions$/, listTransactions, true],
  ['GET', /^\/api\/providers$/, listProviders, true],
  ['GET', /^\/api\/audit$/, listAudit, true, true],
  ['GET', /^\/api\/users$/, listUsers, true, true],
  ['POST', /^\/api\/users$/, addUser, true, true],
  ['GET', /^\/api\/wallet$/, getWallet, true],
  ['POST', /^\/api\/wallet\/methods$/, addMethod, true],
  ['DELETE', /^\/api\/wallet\/methods\/([^/]+)$/, deleteMethod, true],
  ['POST', /^\/api\/wallet\/withdrawals$/, createWithdrawal, true],
  ['POST', /^\/api\/wallet\/withdrawals\/([^/]+)\/cancel$/, cancelWithdrawal, true],
  ['POST', /^\/api\/wallet\/deposits$/, createDeposit, true],
  ['GET', /^\/api\/admin\/payouts$/, adminPayouts, true, true],
  ['POST', /^\/api\/admin\/withdrawals\/([^/]+)\/pay$/, payWithdrawal, true, true],
  ['POST', /^\/api\/admin\/withdrawals\/([^/]+)\/reject$/, rejectWithdrawal, true, true],
  ['POST', /^\/api\/admin\/deposits\/([^/]+)\/confirm$/, confirmDeposit, true, true],
  ['POST', /^\/api\/admin\/deposits\/([^/]+)\/reject$/, rejectDeposit, true, true]
];

function withHeaders(res) {
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('X-Frame-Options', 'DENY');
  res.headers.set('Referrer-Policy', 'no-referrer');
  res.headers.set('Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  return res;
}

const PAGES = { '/login': '/login.html', '/app': '/app.html', '/wallet': '/wallet.html' };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const secure = url.protocol === 'https:';
    try {
      await ensureSchema(env);

      /* منع الطلبات المُغيِّرة من أصل مختلف */
      if (['POST', 'PUT', 'PATCH', 'DELETE'].indexOf(request.method) >= 0) {
        const marked = request.headers.get('x-gp-client') === '1' &&
          /^application\/json\b/i.test(String(request.headers.get('content-type') || ''));
        const origin = request.headers.get('origin');
        let sameOrigin = false;
        if (origin) { try { sameOrigin = new URL(origin).origin === url.origin; } catch (e) { sameOrigin = false; } }
        if (!sameOrigin && !marked) {
          return withHeaders(json({ error: 'bad_origin', message: 'طلب من أصل غير مسموح' }, 403));
        }
      }

      /* الصفحات */
      if (url.pathname === '/') {
        return withHeaders(new Response(null, { status: 302, headers: { Location: '/app' } }));
      }
      if (PAGES[url.pathname]) {
        if (url.pathname !== '/login') {
          const user = await sessionUser(request, env);
          if (!user) return withHeaders(new Response(null, { status: 302, headers: { Location: '/login' } }));
        }
        const page = await env.ASSETS.fetch(new Request(url.origin + PAGES[url.pathname], { method: 'GET' }));
        return withHeaders(new Response(page.body, { status: page.status, headers: new Headers(page.headers) }));
      }

      /* API */
      for (let i = 0; i < ROUTES.length; i++) {
        const r = ROUTES[i];
        if (r[0] !== request.method) continue;
        const m = r[1].exec(url.pathname);
        if (!m) continue;
        const needAuth = r[3] === true;
        const needAdmin = r[4] === true;
        const ctx = {
          req: request, env: env, url: url, ip: request.headers.get('cf-connecting-ip') || '',
          secure: secure, params: { id: m[1] ? decodeURIComponent(m[1]) : null },
          body: null, user: null
        };
        if (needAuth || needAdmin) {
          ctx.user = await sessionUser(request, env);
          if (!ctx.user) return withHeaders(err('unauthorized', 'يجب تسجيل الدخول', 401));
          if (needAdmin && ctx.user.role !== 'admin') return withHeaders(err('forbidden', 'هذه العملية للمدير فقط', 403));
        }
        if (['POST', 'PUT', 'PATCH', 'DELETE'].indexOf(request.method) >= 0) {
          ctx.body = await request.json().catch(function () { return {}; });
        }
        return withHeaders(await r[2](ctx));
      }

      if (url.pathname.indexOf('/api/') === 0) {
        return withHeaders(json({ error: 'not_found' }, 404));
      }

      /* ملفات ثابتة */
      const asset = await env.ASSETS.fetch(request);
      if (asset.status === 404) return withHeaders(new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
      return withHeaders(new Response(asset.body, { status: asset.status, headers: new Headers(asset.headers) }));
    } catch (e) {
      console.error('[globalpay]', e && e.stack ? e.stack : e);
      return withHeaders(json({ error: 'server_error', message: 'خطأ غير متوقع في السيرفر' }, 500));
    }
  }
};
