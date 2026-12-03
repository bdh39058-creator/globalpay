import express from 'express';
import crypto from 'node:crypto';
import { db, now, audit } from './db.js';
import { requireAuth, requireAdmin } from './session.js';
import {
  CURRENCIES, NETWORKS, DEPOSIT_METHODS, FEE_PERCENT, MIN_WITHDRAW_CENTS,
  isCurrency, parseMinor, formatMinor, feeFor
} from './money.js';

const router = express.Router();

const MAX_CENTS = 100000000;      // 1,000,000.00 كحد أقصى للطلب الواحد
const MAX_PENDING = 5;            // أقصى عدد طلبات سحب معلّقة لكل مستخدم
const BANK_CURRENCIES = ['USD', 'ILS', 'EUR'];

function cash(c) { return formatMinor(c); }

function accountRow(userId, currency, write) {
  let a = db.prepare('SELECT * FROM accounts WHERE user_id = ? AND currency = ?').get(userId, currency);
  if (!a && write) {
    db.prepare('INSERT INTO accounts (id,user_id,currency,balance_cents,held_cents,created_at) VALUES (?,?,?,0,0,?)')
      .run('A-' + crypto.randomUUID(), userId, currency, now());
    a = db.prepare('SELECT * FROM accounts WHERE user_id = ? AND currency = ?').get(userId, currency);
  }
  return a;
}

function entry(userId, currency, kind, amountCents, balanceAfter, meta) {
  db.prepare(`INSERT INTO wallet_entries
    (user_id,currency,kind,amount_cents,balance_after,withdrawal_id,deposit_id,note,created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(userId, currency, kind, amountCents, balanceAfter,
      (meta && meta.withdrawalId) || null, (meta && meta.depositId) || null, (meta && meta.note) || null, now());
}

function accountsFor(userId) {
  const rows = db.prepare('SELECT * FROM accounts WHERE user_id = ?').all(userId);
  const map = {};
  rows.forEach(function (r) { map[r.currency] = r; });
  return Object.keys(CURRENCIES).map(function (code) {
    const r = map[code];
    const bal = r ? r.balance_cents : 0;
    const held = r ? r.held_cents : 0;
    return {
      currency: code,
      label: CURRENCIES[code].label,
      symbol: CURRENCIES[code].symbol,
      balance: cash(bal),
      held: cash(held),
      available: cash(bal - held),
      availableCents: bal - held
    };
  });
}

function methodOut(m) {
  return {
    id: m.id, kind: m.kind, label: m.label, network: m.network, address: m.address,
    holder: m.holder, currency: m.currency, verified: !!m.verified, createdAt: m.created_at
  };
}

function withdrawalOut(w) {
  return {
    id: w.id, currency: w.currency,
    amount: cash(w.amount_cents), fee: cash(w.fee_cents), net: cash(w.net_cents),
    amountCents: w.amount_cents,
    status: w.status, reference: w.reference, note: w.note,
    methodLabel: w.method_label, methodKind: w.method_kind,
    methodNetwork: w.method_network, methodAddress: w.method_address, methodHolder: w.method_holder,
    createdAt: w.created_at, reviewedAt: w.reviewed_at,
    userEmail: w.user_email || null, userName: w.user_name || null
  };
}

function depositOut(d) {
  return {
    id: d.id, currency: d.currency, amount: cash(d.amount_cents), provider: d.provider,
    providerLabel: DEPOSIT_METHODS[d.provider] || d.provider,
    reference: d.reference, status: d.status, note: d.note,
    createdAt: d.created_at, reviewedAt: d.reviewed_at,
    userEmail: d.user_email || null, userName: d.user_name || null
  };
}

function txn(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
    throw e;
  }
}

/* ---------------- عرض المحفظة ---------------- */
router.get('/wallet', requireAuth, function (req, res) {
  const uid = req.user.id;
  res.json({
    accounts: accountsFor(uid),
    methods: db.prepare('SELECT * FROM payout_methods WHERE user_id = ? ORDER BY created_at DESC').all(uid).map(methodOut),
    withdrawals: db.prepare('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(uid).map(withdrawalOut),
    deposits: db.prepare('SELECT * FROM deposits WHERE user_id = ? ORDER BY created_at DESC LIMIT 30').all(uid).map(depositOut),
    entries: db.prepare('SELECT * FROM wallet_entries WHERE user_id = ? ORDER BY id DESC LIMIT 40').all(uid).map(function (e) {
      return {
        id: e.id, kind: e.kind, currency: e.currency,
        amount: cash(e.amount_cents), balanceAfter: cash(e.balance_after),
        note: e.note, createdAt: e.created_at
      };
    }),
    config: {
      feePercent: FEE_PERCENT,
      minWithdraw: cash(MIN_WITHDRAW_CENTS),
      minWithdrawCents: MIN_WITHDRAW_CENTS,
      currencies: Object.keys(CURRENCIES).map(function (c) { return { code: c, label: CURRENCIES[c].label, symbol: CURRENCIES[c].symbol }; }),
      networks: Object.keys(NETWORKS).map(function (n) {
        return { code: n, label: NETWORKS[n].label, currency: NETWORKS[n].currency, hint: NETWORKS[n].hint };
      }),
      depositMethods: Object.keys(DEPOSIT_METHODS).map(function (k) { return { code: k, label: DEPOSIT_METHODS[k] }; })
    }
  });
});

/* ---------------- طرق الاستلام ---------------- */
router.post('/wallet/methods', requireAuth, function (req, res) {
  const b = req.body || {};
  const kind = String(b.kind || '');
  if (['crypto', 'exchange', 'bank'].indexOf(kind) < 0) {
    return res.status(400).json({ error: 'invalid_kind', message: 'اختر نوع وسيلة الاستلام' });
  }

  let network, address, holder = null, currency;
  if (kind === 'crypto') {
    network = String(b.network || '').toUpperCase();
    if (!NETWORKS[network]) return res.status(400).json({ error: 'invalid_network', message: 'شبكة غير مدعومة' });
    address = String(b.address || '').trim();
    if (!NETWORKS[network].re.test(address)) {
      return res.status(400).json({ error: 'invalid_address', message: 'العنوان غير صالح: ' + NETWORKS[network].hint });
    }
    currency = NETWORKS[network].currency;
  } else if (kind === 'exchange') {
    network = 'BINANCE_PAY';
    address = String(b.address || '').replace(/\s+/g, '');
    if (!/^\d{6,12}$/.test(address)) {
      return res.status(400).json({ error: 'invalid_address', message: 'Binance Pay ID أرقام فقط (6 إلى 12 رقماً)' });
    }
    currency = 'USDT';
  } else {
    network = 'IBAN';
    address = String(b.address || '').replace(/\s+/g, '').toUpperCase();
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(address)) {
      return res.status(400).json({ error: 'invalid_address', message: 'رقم IBAN غير صالح' });
    }
    holder = String(b.holder || '').trim();
    if (holder.length < 2) return res.status(400).json({ error: 'invalid_holder', message: 'اسم صاحب الحساب مطلوب' });
    currency = String(b.currency || '').toUpperCase();
    if (BANK_CURRENCIES.indexOf(currency) < 0) {
      return res.status(400).json({ error: 'invalid_currency', message: 'عملة الحساب البنكي غير مدعومة' });
    }
  }

  const dup = db.prepare('SELECT id FROM payout_methods WHERE user_id = ? AND network = ? AND address = ?')
    .get(req.user.id, network, address);
  if (dup) return res.status(409).json({ error: 'duplicate_method', message: 'هذه الوسيلة مضافة مسبقاً' });

  const label = String(b.label || '').trim().slice(0, 60) ||
    (kind === 'bank' ? 'حساب بنكي ' + currency : (NETWORKS[network] ? NETWORKS[network].label : 'Binance Pay'));

  const id = 'PM-' + crypto.randomInt(100000, 999999);
  db.prepare(`INSERT INTO payout_methods (id,user_id,kind,label,network,address,holder,currency,verified,created_at)
              VALUES (?,?,?,?,?,?,?,?,0,?)`)
    .run(id, req.user.id, kind, label, network, address, holder, currency, now());
  audit('إضافة وسيلة استلام ' + label + ' (' + network + ')', req.user, req.ip);
  res.status(201).json({ method: methodOut(db.prepare('SELECT * FROM payout_methods WHERE id = ?').get(id)) });
});

router.delete('/wallet/methods/:id', requireAuth, function (req, res) {
  const m = db.prepare('SELECT * FROM payout_methods WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!m) return res.status(404).json({ error: 'not_found', message: 'الوسيلة غير موجودة' });
  const used = db.prepare("SELECT 1 FROM withdrawals WHERE method_id = ? AND status IN ('pending','paid')").get(m.id);
  if (used) return res.status(409).json({ error: 'in_use', message: 'لا يمكن حذف وسيلة مرتبطة بطلب سحب' });
  db.prepare('DELETE FROM payout_methods WHERE id = ?').run(m.id);
  audit('حذف وسيلة استلام ' + m.label, req.user, req.ip);
  res.status(204).end();
});

/* ---------------- طلب سحب ---------------- */
router.post('/wallet/withdrawals', requireAuth, function (req, res) {
  const b = req.body || {};
  const currency = String(b.currency || '').toUpperCase();
  const amount = parseMinor(b.amount);
  const methodId = String(b.methodId || '');

  if (!isCurrency(currency)) return res.status(400).json({ error: 'invalid_currency', message: 'عملة غير مدعومة' });
  if (!amount) return res.status(400).json({ error: 'invalid_amount', message: 'أدخل مبلغاً صحيحاً (منزلتين عشريتين كحد أقصى)' });
  if (amount < MIN_WITHDRAW_CENTS) {
    return res.status(400).json({ error: 'below_minimum', message: 'الحد الأدنى للسحب ' + cash(MIN_WITHDRAW_CENTS) + ' ' + currency });
  }
  if (amount > MAX_CENTS) return res.status(400).json({ error: 'above_maximum', message: 'المبلغ يتجاوز الحد الأقصى للطلب الواحد' });

  const m = db.prepare('SELECT * FROM payout_methods WHERE id = ? AND user_id = ?').get(methodId, req.user.id);
  if (!m) return res.status(404).json({ error: 'method_not_found', message: 'اختر وسيلة استلام مضافة مسبقاً' });
  if (m.currency !== currency) {
    return res.status(400).json({ error: 'currency_mismatch', message: 'وسيلة الاستلام هذه تستقبل ' + m.currency + ' فقط' });
  }

  const pending = db.prepare("SELECT COUNT(*) AS n FROM withdrawals WHERE user_id = ? AND status = 'pending'").get(req.user.id).n;
  if (pending >= MAX_PENDING) {
    return res.status(429).json({ error: 'too_many_pending', message: 'لديك ' + pending + ' طلبات معلّقة. انتظر معالجتها.' });
  }

  const fee = feeFor(amount, FEE_PERCENT);
  const net = amount - fee;

  let id;
  try {
    id = txn(function () {
      const a = accountRow(req.user.id, currency, true);
      const available = a.balance_cents - a.held_cents;
      if (amount > available) {
        const err = new Error('insufficient');
        err.code = 'insufficient';
        throw err;
      }
      db.prepare('UPDATE accounts SET held_cents = held_cents + ? WHERE id = ?').run(amount, a.id);
      const wid = 'W-' + crypto.randomInt(100000, 999999);
      db.prepare(`INSERT INTO withdrawals
        (id,user_id,currency,amount_cents,fee_cents,net_cents,method_id,method_label,method_kind,
         method_network,method_address,method_holder,status,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'pending', ?)`)
        .run(wid, req.user.id, currency, amount, fee, net, m.id, m.label, m.kind,
          m.network, m.address, m.holder, now());
      return wid;
    });
  } catch (e) {
    if (e && e.code === 'insufficient') {
      return res.status(400).json({ error: 'insufficient_funds', message: 'الرصيد المتاح لا يكفي' });
    }
    throw e;
  }

  audit('طلب سحب ' + cash(amount) + ' ' + currency + ' إلى ' + m.label, req.user, req.ip);
  res.status(201).json({
    withdrawal: withdrawalOut(db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id)),
    accounts: accountsFor(req.user.id),
    message: 'تم حجز المبلغ وإرسال الطلب للمراجعة'
  });
});

router.post('/wallet/withdrawals/:id/cancel', requireAuth, function (req, res) {
  const w = db.prepare('SELECT * FROM withdrawals WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!w) return res.status(404).json({ error: 'not_found', message: 'الطلب غير موجود' });
  if (w.status !== 'pending') return res.status(409).json({ error: 'not_pending', message: 'لا يمكن إلغاء طلب تمت معالجته' });

  txn(function () {
    const a = accountRow(req.user.id, w.currency, true);
    db.prepare('UPDATE accounts SET held_cents = MAX(0, held_cents - ?) WHERE id = ?').run(w.amount_cents, a.id);
    db.prepare("UPDATE withdrawals SET status = 'cancelled', reviewed_at = ? WHERE id = ?").run(now(), w.id);
  });

  audit('إلغاء طلب سحب ' + w.id, req.user, req.ip);
  res.json({ accounts: accountsFor(req.user.id) });
});

/* ---------------- إيداع رصيد (يُعتمد بعد التحقق) ---------------- */
router.post('/wallet/deposits', requireAuth, function (req, res) {
  const b = req.body || {};
  const currency = String(b.currency || '').toUpperCase();
  const amount = parseMinor(b.amount);
  const provider = String(b.provider || '');
  const reference = String(b.reference || '').trim().slice(0, 120);

  if (!isCurrency(currency)) return res.status(400).json({ error: 'invalid_currency', message: 'عملة غير مدعومة' });
  if (!amount) return res.status(400).json({ error: 'invalid_amount', message: 'أدخل مبلغاً صحيحاً' });
  if (amount > MAX_CENTS) return res.status(400).json({ error: 'above_maximum', message: 'المبلغ كبير جداً' });
  if (!DEPOSIT_METHODS[provider]) return res.status(400).json({ error: 'invalid_provider', message: 'اختر وسيلة الإيداع' });
  if (reference.length < 3) return res.status(400).json({ error: 'missing_reference', message: 'أدخل رقم عملية الإيداع أو المرجع' });

  const id = 'D-' + crypto.randomInt(100000, 999999);
  db.prepare(`INSERT INTO deposits (id,user_id,currency,amount_cents,provider,reference,status,created_at)
              VALUES (?,?,?,?,?,?, 'pending', ?)`)
    .run(id, req.user.id, currency, amount, provider, reference, now());
  audit('إعلان إيداع ' + cash(amount) + ' ' + currency + ' عبر ' + provider, req.user, req.ip);
  res.status(201).json({
    deposit: depositOut(db.prepare('SELECT * FROM deposits WHERE id = ?').get(id)),
    message: 'سُجّل الإيداع بانتظار التحقق'
  });
});

/* ---------------- الإدارة: مراجعة الطلبات ---------------- */
router.get('/admin/payouts', requireAuth, requireAdmin, function (req, res) {
  const ws = db.prepare(`SELECT w.*, u.email AS user_email, u.name AS user_name
    FROM withdrawals w JOIN users u ON u.id = w.user_id
    WHERE w.status = 'pending' ORDER BY w.created_at ASC`).all();
  const ds = db.prepare(`SELECT d.*, u.email AS user_email, u.name AS user_name
    FROM deposits d JOIN users u ON u.id = d.user_id
    WHERE d.status = 'pending' ORDER BY d.created_at ASC`).all();
  res.json({ withdrawals: ws.map(withdrawalOut), deposits: ds.map(depositOut) });
});

router.post('/admin/withdrawals/:id/pay', requireAuth, requireAdmin, function (req, res) {
  const b = req.body || {};
  const reference = String(b.reference || '').trim().slice(0, 160);
  const note = String(b.note || '').trim().slice(0, 300);
  if (reference.length < 3) return res.status(400).json({ error: 'missing_reference', message: 'أدخل رقم عملية التحويل (tx hash أو مرجع بنكي)' });

  const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(req.params.id);
  if (!w) return res.status(404).json({ error: 'not_found', message: 'الطلب غير موجود' });
  if (w.status !== 'pending') return res.status(409).json({ error: 'not_pending', message: 'الطلب ليس معلّقاً' });

  let accounts;
  try {
    accounts = txn(function () {
      const a = accountRow(w.user_id, w.currency, true);
      if (a.balance_cents < w.amount_cents) {
        const err = new Error('balance'); err.code = 'balance'; throw err;
      }
      db.prepare('UPDATE accounts SET balance_cents = balance_cents - ?, held_cents = MAX(0, held_cents - ?) WHERE id = ?')
        .run(w.amount_cents, w.amount_cents, a.id);
      entry(w.user_id, w.currency, 'withdraw', -w.amount_cents, a.balance_cents - w.amount_cents, {
        withdrawalId: w.id,
        note: 'سحب إلى ' + w.method_label + ' · عمولة ' + cash(w.fee_cents) + ' · صافي ' + cash(w.net_cents)
      });
      db.prepare(`UPDATE withdrawals SET status = 'paid', reference = ?, note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?`)
        .run(reference, note || null, req.user.email, now(), w.id);
      return accountsFor(w.user_id);
    });
  } catch (e) {
    if (e && e.code === 'balance') return res.status(409).json({ error: 'ledger_mismatch', message: 'رصيد الحساب لا يطابق الطلب — راجع السجل' });
    throw e;
  }

  audit('تعليم طلب سحب ' + w.id + ' كمدفوع · مرجع ' + reference, req.user, req.ip);
  res.json({ withdrawal: withdrawalOut(db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(w.id)), accounts: accounts });
});

router.post('/admin/withdrawals/:id/reject', requireAuth, requireAdmin, function (req, res) {
  const note = String((req.body && req.body.note) || '').trim().slice(0, 300);
  const w = db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(req.params.id);
  if (!w) return res.status(404).json({ error: 'not_found', message: 'الطلب غير موجود' });
  if (w.status !== 'pending') return res.status(409).json({ error: 'not_pending', message: 'الطلب ليس معلّقاً' });

  const accounts = txn(function () {
    const a = accountRow(w.user_id, w.currency, true);
    db.prepare('UPDATE accounts SET held_cents = MAX(0, held_cents - ?) WHERE id = ?').run(w.amount_cents, a.id);
    db.prepare(`UPDATE withdrawals SET status = 'rejected', note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?`)
      .run(note || null, req.user.email, now(), w.id);
    return accountsFor(w.user_id);
  });

  audit('رفض طلب سحب ' + w.id, req.user, req.ip);
  res.json({ withdrawal: withdrawalOut(db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(w.id)), accounts: accounts });
});

router.post('/admin/deposits/:id/confirm', requireAuth, requireAdmin, function (req, res) {
  const note = String((req.body && req.body.note) || '').trim().slice(0, 300);
  const d = db.prepare('SELECT * FROM deposits WHERE id = ?').get(req.params.id);
  if (!d) return res.status(404).json({ error: 'not_found', message: 'الإيداع غير موجود' });
  if (d.status !== 'pending') return res.status(409).json({ error: 'not_pending', message: 'الإيداع ليس معلّقاً' });

  txn(function () {
    const a = accountRow(d.user_id, d.currency, true);
    db.prepare('UPDATE accounts SET balance_cents = balance_cents + ? WHERE id = ?').run(d.amount_cents, a.id);
    entry(d.user_id, d.currency, 'credit', d.amount_cents, a.balance_cents + d.amount_cents, {
      depositId: d.id, note: 'إيداع عبر ' + (DEPOSIT_METHODS[d.provider] || d.provider) + ' · ' + d.reference
    });
    db.prepare(`UPDATE deposits SET status = 'confirmed', note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?`)
      .run(note || null, req.user.email, now(), d.id);
  });

  audit('تأكيد إيداع ' + d.id + ' بمبلغ ' + cash(d.amount_cents) + ' ' + d.currency, req.user, req.ip);
  res.json({ deposit: depositOut(db.prepare('SELECT * FROM deposits WHERE id = ?').get(d.id)) });
});

router.post('/admin/deposits/:id/reject', requireAuth, requireAdmin, function (req, res) {
  const note = String((req.body && req.body.note) || '').trim().slice(0, 300);
  const d = db.prepare('SELECT * FROM deposits WHERE id = ?').get(req.params.id);
  if (!d) return res.status(404).json({ error: 'not_found', message: 'الإيداع غير موجود' });
  if (d.status !== 'pending') return res.status(409).json({ error: 'not_pending', message: 'الإيداع ليس معلّقاً' });
  db.prepare(`UPDATE deposits SET status = 'rejected', note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?`)
    .run(note || null, req.user.email, now(), d.id);
  audit('رفض إيداع ' + d.id, req.user, req.ip);
  res.json({ deposit: depositOut(db.prepare('SELECT * FROM deposits WHERE id = ?').get(d.id)) });
});

export default router;
