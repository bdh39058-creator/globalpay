import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hashPassword } from './password.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'globalpay.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

export function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id            TEXT PRIMARY KEY,
      email         TEXT NOT NULL UNIQUE,
      name          TEXT NOT NULL,
      role          TEXT NOT NULL DEFAULT 'viewer',
      password_hash TEXT NOT NULL,
      disabled      INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id         TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      ip         TEXT,
      user_agent TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS audit_log (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    TEXT,
      actor      TEXT,
      action     TEXT NOT NULL,
      ip         TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customers (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      email      TEXT,
      phone      TEXT,
      country    TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id          TEXT PRIMARY KEY,
      customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
      customer    TEXT NOT NULL,
      amount      REAL NOT NULL,
      currency    TEXT NOT NULL,
      description TEXT,
      status      TEXT NOT NULL DEFAULT 'draft',
      due_date    TEXT,
      created_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id         TEXT PRIMARY KEY,
      customer   TEXT,
      amount     REAL NOT NULL,
      currency   TEXT NOT NULL DEFAULT 'USD',
      method     TEXT,
      status     TEXT NOT NULL DEFAULT 'pending',
      reference  TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS providers (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      kind       TEXT NOT NULL,
      status     TEXT NOT NULL DEFAULT 'not_configured',
      created_at TEXT NOT NULL
    );

    /* ---------- المحفظة والسحب ---------- */
    CREATE TABLE IF NOT EXISTS accounts (
      id            TEXT PRIMARY KEY,
      user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      currency      TEXT NOT NULL,
      balance_cents INTEGER NOT NULL DEFAULT 0,
      held_cents    INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT NOT NULL,
      UNIQUE (user_id, currency)
    );

    CREATE TABLE IF NOT EXISTS payout_methods (
      id            TEXT PRIMARY KEY,
      user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind          TEXT NOT NULL,
      label         TEXT NOT NULL,
      network       TEXT NOT NULL,
      address       TEXT NOT NULL,
      holder        TEXT,
      currency      TEXT NOT NULL,
      verified      INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_payout_methods_user ON payout_methods(user_id);

    CREATE TABLE IF NOT EXISTS deposits (
      id          TEXT PRIMARY KEY,
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      currency    TEXT NOT NULL,
      amount_cents INTEGER NOT NULL,
      provider    TEXT NOT NULL,
      reference   TEXT,
      status      TEXT NOT NULL DEFAULT 'pending',
      note        TEXT,
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS withdrawals (
      id              TEXT PRIMARY KEY,
      user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      currency        TEXT NOT NULL,
      amount_cents    INTEGER NOT NULL,
      fee_cents       INTEGER NOT NULL,
      net_cents       INTEGER NOT NULL,
      method_id       TEXT,
      method_label    TEXT NOT NULL,
      method_kind     TEXT NOT NULL,
      method_network  TEXT NOT NULL,
      method_address  TEXT NOT NULL,
      method_holder   TEXT,
      status          TEXT NOT NULL DEFAULT 'pending',
      reference       TEXT,
      note            TEXT,
      reviewed_by     TEXT,
      reviewed_at     TEXT,
      created_at      TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals(user_id);
    CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals(status);

    CREATE TABLE IF NOT EXISTS wallet_entries (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      currency      TEXT NOT NULL,
      kind          TEXT NOT NULL,
      amount_cents  INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      withdrawal_id TEXT,
      deposit_id    TEXT,
      note          TEXT,
      created_at    TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_wallet_entries_user ON wallet_entries(user_id);
  `);
}

export function now() {
  return new Date().toISOString();
}

export function audit(action, user, ip) {
  db.prepare('INSERT INTO audit_log (user_id, actor, action, ip, created_at) VALUES (?,?,?,?,?)')
    .run(user ? user.id : null, user ? user.email : 'system', action, ip || null, now());
}

function countUsers() {
  return db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
}

export function seed() {
  const n = countUsers();
  if (n === 0) {
    const email = (process.env.ADMIN_EMAIL || 'admin@globalpay.local').trim().toLowerCase();
    const generated = !process.env.ADMIN_PASSWORD;
    const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(12).toString('base64url');
    db.prepare('INSERT INTO users (id,email,name,role,password_hash,disabled,created_at) VALUES (?,?,?,?,?,0,?)')
      .run('U-' + crypto.randomUUID(), email, 'مدير النظام / Administrator', 'admin', hashPassword(password), now());
    audit('إنشاء حساب المدير الأول');
    console.log('\n=== GlobalPay bootstrap ===');
    console.log('تم إنشاء حساب المدير: ' + email);
    if (generated) {
      console.log('كلمة المرور المؤقتة (تُعرض مرة واحدة، احفظها الآن):');
      console.log('    ' + password);
      console.log('يمكنك تغييرها لاحقاً بالأمر: npm run set-password -- <email> <new-password>');
    }
    console.log('===========================\n');
  }

  if (db.prepare('SELECT COUNT(*) AS n FROM providers').get().n === 0) {
    const stmt = db.prepare('INSERT INTO providers (id,name,kind,status,created_at) VALUES (?,?,?,?,?)');
    const t = now();
    stmt.run('paypal', 'PayPal', 'بوابة دفع / Payment gateway', 'not_configured', t);
    stmt.run('binancepay', 'Binance Pay', 'محفظة رقمية / Digital wallet', 'not_configured', t);
    stmt.run('bybit', 'Bybit Pay', 'محفظة رقمية / Digital wallet', 'not_configured', t);
    stmt.run('stripe', 'Stripe', 'بوابة دفع / Payment gateway', 'not_configured', t);
  }

  if (db.prepare('SELECT COUNT(*) AS n FROM customers').get().n === 0) {
    const t = now();
    const c = [
      ['C-1001', 'شركة النور للتجارة / Al Noor Trading', 'billing@alnoor.co', '+970 59 111 2233', 'PS'],
      ['C-1002', 'متجر السلام / Al Salam Store', 'sales@alsalam.ps', '+970 59 777 4411', 'PS'],
      ['C-1003', 'Lina Haddad', 'lina.h@mail.com', '+972 52 330 8890', 'IL']
    ];
    const ins = db.prepare('INSERT INTO customers (id,name,email,phone,country,created_at) VALUES (?,?,?,?,?,?)');
    c.forEach(function (x) { ins.run(x[0], x[1], x[2], x[3], x[4], t); });

    const inv = db.prepare('INSERT INTO invoices (id,customer_id,customer,amount,currency,description,status,due_date,created_at) VALUES (?,?,?,?,?,?,?,?,?)');
    inv.run('INV-1001', 'C-1001', c[0][1], 2450, 'USD', 'توريد أنظمة نقاط بيع / POS systems supply', 'paid', '2026-12-14', t);
    inv.run('INV-1002', 'C-1002', c[1][1], 890, 'ILS', 'اشتراك سنوي في المنصة / Annual subscription', 'pending', '2026-12-20', t);
    inv.run('INV-1003', 'C-1003', c[2][1], 320, 'EUR', 'خدمات استشارية / Consulting services', 'draft', '2026-12-28', t);

    const tx = db.prepare('INSERT INTO transactions (id,customer,amount,currency,method,status,reference,created_at) VALUES (?,?,?,?,?,?,?,?)');
    tx.run('TX-90121', c[0][1], 2450, 'USD', 'invoice', 'success', 'REF-88213', t);
    tx.run('TX-90118', 'Walk-in customer', 150, 'USD', 'wallet', 'success', 'REF-55120', t);
    tx.run('TX-90112', c[2][1], 320, 'EUR', 'card', 'pending', 'REF-11820', t);
  }
}
