(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function el(id) { return document.getElementById(id); }
  function toast(msg, bad) {
    var t = document.createElement('div');
    t.className = 'toast' + (bad ? ' bad' : '');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3600);
  }
  function shortAddr(a) {
    a = String(a || '');
    return a.length > 18 ? a.slice(0, 8) + '…' + a.slice(-6) : a;
  }
  async function api(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ 'Content-Type': 'application/json', 'X-GP-Client': '1' }, opts.headers || {});
    opts.credentials = 'same-origin';
    var res = await fetch(path, opts);
    if (res.status === 401) { location.href = '/login'; throw new Error('unauthorized'); }
    var data = null;
    if (res.status !== 204) data = await res.json().catch(function () { return null; });
    if (!res.ok) throw new Error((data && data.message) || 'فشلت العملية');
    return data;
  }

  var state = { me: null, cfg: null, accounts: [], methods: [] };

  var STATUS = {
    pending: { t: 'قيد المراجعة', c: '' },
    paid: { t: 'تم التحويل', c: 'ok' },
    rejected: { t: 'مرفوض', c: 'bad' },
    cancelled: { t: 'ملغى', c: 'bad' },
    confirmed: { t: 'مؤكد', c: 'ok' }
  };
  function badge(status) {
    var s = STATUS[status] || { t: status, c: '' };
    return '<span class="badge ' + s.c + '">' + esc(s.t) + '</span>';
  }

  var KIND = { crypto: 'محفظة USDT', exchange: 'Binance Pay', bank: 'حساب بنكي' };

  function renderBalances() {
    el('balances').innerHTML = state.accounts.map(function (a) {
      return '<div class="kpi"><span>' + esc(a.label) + '</span>' +
        '<strong dir="ltr">' + esc(a.symbol) + esc(a.available) + '</strong>' +
        '<span style="margin-top:4px">متاح · محجوز ' + esc(a.symbol) + esc(a.held) + '</span></div>';
    }).join('');
    var total = state.accounts.map(function (a) { return a.available + ' ' + a.currency; }).join(' · ');
    el('balancesNote').textContent = 'المتاح للسحب: ' + total;
  }

  function renderMethodSelect() {
    var cur = el('wCurrency').value;
    var list = state.methods.filter(function (m) { return m.currency === cur; });
    el('wMethod').innerHTML = list.length
      ? list.map(function (m) {
        return '<option value="' + esc(m.id) + '">' + esc(m.label) + ' — ' + esc(shortAddr(m.address)) + '</option>';
      }).join('')
      : '<option value="">— أضف وسيلة استلام أولاً —</option>';
    updatePreview();
  }

  function renderMethods() {
    if (!state.methods.length) {
      el('methods').innerHTML = '<p class="muted">لا وسائل بعد. أضف محفظتك أو حسابك البنكي بالأعلى.</p>';
      return;
    }
    el('methods').innerHTML = '<table><thead><tr><th>التسمية</th><th>النوع</th><th>العنوان</th><th>العملة</th><th>إجراء</th></tr></thead><tbody>' +
      state.methods.map(function (m) {
        return '<tr>' +
          '<td data-label="التسمية">' + esc(m.label) + '</td>' +
          '<td data-label="النوع">' + esc(KIND[m.kind] || m.kind) + (m.network !== 'IBAN' && m.kind !== 'exchange' ? ' · ' + esc(m.network.replace('USDT_', '')) : '') + '</td>' +
          '<td data-label="العنوان"><span class="mono" title="' + esc(m.address) + '">' + esc(m.address) + '</span></td>' +
          '<td data-label="العملة">' + esc(m.currency) + '</td>' +
          '<td data-label="إجراء"><button class="btn small danger" data-del="' + esc(m.id) + '">حذف</button></td></tr>';
      }).join('') + '</tbody></table>';
  }

  function renderWithdrawals(rows) {
    if (!rows.length) { el('withdrawals').innerHTML = '<p class="muted">لا طلبات سحب بعد.</p>'; return; }
    el('withdrawals').innerHTML = '<table><thead><tr><th>الطلب</th><th>المبلغ</th><th>الصافي</th><th>إلى</th><th>الحالة</th><th>المرجع</th><th>التاريخ</th><th></th></tr></thead><tbody>' +
      rows.map(function (w) {
        return '<tr>' +
          '<td data-label="الطلب">' + esc(w.id) + '</td>' +
          '<td data-label="المبلغ">' + esc(w.amount) + ' ' + esc(w.currency) + '</td>' +
          '<td data-label="الصافي">' + esc(w.net) + ' (عمولة ' + esc(w.fee) + ')</td>' +
          '<td data-label="إلى">' + esc(w.methodLabel) + '<br><span class="mono">' + esc(shortAddr(w.methodAddress)) + '</span></td>' +
          '<td data-label="الحالة">' + badge(w.status) + '</td>' +
          '<td data-label="المرجع"><span class="mono">' + esc(w.reference || '—') + '</span></td>' +
          '<td data-label="التاريخ">' + esc(new Date(w.createdAt).toLocaleString('en-GB')) + '</td>' +
          '<td data-label="إجراء">' + (w.status === 'pending' ? '<button class="btn small danger" data-cancel="' + esc(w.id) + '">إلغاء</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function renderDeposits(rows) {
    if (!rows.length) { el('deposits').innerHTML = '<p class="muted">لا إيداعات مسجّلة.</p>'; return; }
    el('deposits').innerHTML = '<table><thead><tr><th>الإيداع</th><th>المبلغ</th><th>الوسيلة</th><th>المرجع</th><th>الحالة</th><th>التاريخ</th></tr></thead><tbody>' +
      rows.map(function (d) {
        return '<tr>' +
          '<td data-label="الإيداع">' + esc(d.id) + '</td>' +
          '<td data-label="المبلغ">' + esc(d.amount) + ' ' + esc(d.currency) + '</td>' +
          '<td data-label="الوسيلة">' + esc(d.providerLabel) + '</td>' +
          '<td data-label="المرجع"><span class="mono">' + esc(d.reference || '—') + '</span></td>' +
          '<td data-label="الحالة">' + badge(d.status) + '</td>' +
          '<td data-label="التاريخ">' + esc(new Date(d.createdAt).toLocaleString('en-GB')) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function renderEntries(rows) {
    if (!rows.length) { el('entries').innerHTML = '<p class="muted">لا حركة بعد.</p>'; return; }
    el('entries').innerHTML = '<table><thead><tr><th>التاريخ</th><th>النوع</th><th>المبلغ</th><th>الرصيد بعدها</th><th>ملاحظة</th></tr></thead><tbody>' +
      rows.map(function (e) {
        var pos = Number(String(e.amount).replace('-', '')) >= 0 && e.kind === 'credit';
        return '<tr>' +
          '<td data-label="التاريخ">' + esc(new Date(e.createdAt).toLocaleString('en-GB')) + '</td>' +
          '<td data-label="النوع">' + (e.kind === 'credit' ? 'إيداع' : 'سحب') + '</td>' +
          '<td data-label="المبلغ" dir="ltr" style="color:' + (pos ? '#4de09a' : '#ff8ea3') + '">' + (pos ? '+' : '') + esc(e.amount) + ' ' + esc(e.currency) + '</td>' +
          '<td data-label="الرصيد بعدها" dir="ltr">' + esc(e.balanceAfter) + ' ' + esc(e.currency) + '</td>' +
          '<td data-label="ملاحظة">' + esc(e.note || '—') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function renderAdminQueue(q) {
    var parts = [];
    parts.push('<h4 style="font-size:12px;margin:6px 0 10px;color:var(--muted)">طلبات سحب معلّقة (' + q.withdrawals.length + ')</h4>');
    parts.push(q.withdrawals.length ? q.withdrawals.map(function (w) {
      return '<div class="qcard">' +
        '<div><b>' + esc(w.userName || w.userEmail || '—') + '</b> <span class="muted" dir="ltr">' + esc(w.userEmail || '') + '</span><br>' +
        '<span class="muted">' + esc(w.id) + ' · ' + esc(new Date(w.createdAt).toLocaleString('en-GB')) + '</span></div>' +
        '<div style="margin-top:6px"><b dir="ltr">' + esc(w.amount) + ' ' + esc(w.currency) + '</b> · صافي ' + esc(w.net) +
        ' · إلى ' + esc(w.methodLabel) + ' <span class="mono">' + esc(w.methodAddress) + '</span></div>' +
        '<div class="actions" style="margin-top:8px">' +
        '<button class="btn small primary" data-pay="' + esc(w.id) + '">تم التحويل — سجّل المرجع</button>' +
        '<button class="btn small danger" data-reject="' + esc(w.id) + '">رفض وإرجاع المبلغ</button>' +
        '</div></div>';
    }).join('') : '<p class="muted">لا طلبات سحب معلّقة.</p>');

    parts.push('<h4 style="font-size:12px;margin:18px 0 10px;color:var(--muted)">إيداعات بانتظار التحقق (' + q.deposits.length + ')</h4>');
    parts.push(q.deposits.length ? q.deposits.map(function (d) {
      return '<div class="qcard">' +
        '<div><b>' + esc(d.userName || d.userEmail || '—') + '</b> <span class="muted" dir="ltr">' + esc(d.userEmail || '') + '</span><br>' +
        '<span class="muted">' + esc(d.id) + ' · ' + esc(new Date(d.createdAt).toLocaleString('en-GB')) + '</span></div>' +
        '<div style="margin-top:6px"><b dir="ltr">' + esc(d.amount) + ' ' + esc(d.currency) + '</b> · ' + esc(d.providerLabel) +
        ' · مرجع <span class="mono">' + esc(d.reference || '—') + '</span></div>' +
        '<div class="actions" style="margin-top:8px">' +
        '<button class="btn small primary" data-confirm="' + esc(d.id) + '">تأكيد الإيداع وإضافة الرصيد</button>' +
        '<button class="btn small danger" data-dreject="' + esc(d.id) + '">رفض</button>' +
        '</div></div>';
    }).join('') : '<p class="muted">لا إيداعات معلّقة.</p>');

    el('adminQueue').innerHTML = parts.join('');
  }

  function updatePreview() {
    var cur = el('wCurrency').value;
    var acc = state.accounts.filter(function (a) { return a.currency === cur; })[0];
    var raw = el('wAmount').value.trim();
    var cents = /^\d{1,10}(\.\d{1,2})?$/.test(raw) ? Math.round(Number(raw) * 100) : 0;
    if (!cents) {
      el('wPreview').textContent = 'المتاح: ' + (acc ? acc.available : '0.00') + ' ' + cur +
        ' · الحد الأدنى ' + state.cfg.minWithdraw + ' ' + cur;
      return;
    }
    var fee = Math.min(Math.round(cents * state.cfg.feePercent / 100), Math.max(0, cents - 1));
    var net = cents - fee;
    el('wPreview').innerHTML = 'عمولة ' + state.cfg.feePercent + '% = <b dir="ltr">' +
      (fee / 100).toFixed(2) + ' ' + esc(cur) + '</b> · الصافي الذي سيصل <b dir="ltr">' +
      (net / 100).toFixed(2) + ' ' + esc(cur) + '</b> · المتاح الآن ' + (acc ? acc.available : '0.00');
  }

  function fillSelects() {
    var opts = state.cfg.currencies.map(function (c) {
      return '<option value="' + esc(c.code) + '">' + esc(c.code) + ' — ' + esc(c.label) + '</option>';
    }).join('');
    el('wCurrency').innerHTML = opts;
    el('dCurrency').innerHTML = opts;
    el('mNetwork').innerHTML = state.cfg.networks.map(function (n) {
      return '<option value="' + esc(n.code) + '" data-hint="' + esc(n.hint) + '">' + esc(n.label) + '</option>';
    }).join('');
    el('dProvider').innerHTML = state.cfg.depositMethods.map(function (p) {
      return '<option value="' + esc(p.code) + '">' + esc(p.label) + '</option>';
    }).join('');
    el('feeNote').textContent = 'عمولة ' + state.cfg.feePercent + '% · حد أدنى ' + state.cfg.minWithdraw;
    var curMethod = state.methods[0];
    if (curMethod) el('wCurrency').value = curMethod.currency;
    var pn = state.cfg.networks[0];
    if (pn) el('mHint').textContent = pn.hint;
  }

  async function loadAll() {
    var me = await api('/api/me');
    state.me = me.user;
    el('who').textContent = me.user.name;
    el('role').textContent = me.user.email + ' · ' + me.user.role;

    var w = await api('/api/wallet');
    state.cfg = w.config;
    state.accounts = w.accounts;
    state.methods = w.methods;

    fillSelects();
    renderBalances();
    renderMethods();
    renderMethodSelect();
    renderWithdrawals(w.withdrawals);
    renderDeposits(w.deposits);
    renderEntries(w.entries);

    if (me.user.role === 'admin') {
      el('adminPanel').classList.remove('hide');
      var q = await api('/api/admin/payouts');
      renderAdminQueue(q);
    }
  }

  function onlyNumbers(e) { e.target.value = e.target.value.replace(/[^\d.]/g, ''); }

  el('wCurrency').addEventListener('change', renderMethodSelect);
  el('wAmount').addEventListener('input', function (e) { onlyNumbers(e); updatePreview(); });

  el('mKind').addEventListener('change', function () {
    var k = this.value;
    el('mNetworkWrap').classList.toggle('hide', k !== 'crypto');
    el('mHolderWrap').classList.toggle('hide', k !== 'bank');
    el('mBankCurWrap').classList.toggle('hide', k !== 'bank');
    el('mHint').textContent = k === 'crypto'
      ? (el('mNetwork').selectedOptions[0] ? el('mNetwork').selectedOptions[0].getAttribute('data-hint') : '')
      : (k === 'exchange' ? 'Binance Pay ID: أرقام فقط 6 إلى 12 رقماً' : 'IBAN بصيغة دولية، مثال PS92...');
  });
  el('mNetwork').addEventListener('change', function () {
    el('mHint').textContent = this.selectedOptions[0] ? this.selectedOptions[0].getAttribute('data-hint') : '';
  });
  el('mAddress').addEventListener('input', function (e) {
    if (el('mKind').value !== 'bank') e.target.value = e.target.value.replace(/\s+/g, '');
  });

  el('mAdd').addEventListener('click', async function () {
    var btn = this; btn.disabled = true;
    try {
      var kind = el('mKind').value;
      var body = { kind: kind, label: el('mLabel').value, address: el('mAddress').value };
      if (kind === 'crypto') body.network = el('mNetwork').value;
      if (kind === 'bank') { body.holder = el('mHolder').value; body.currency = el('mBankCur').value; }
      var data = await api('/api/wallet/methods', { method: 'POST', body: JSON.stringify(body) });
      toast('أُضيفت وسيلة الاستلام ' + data.method.label);
      el('mLabel').value = ''; el('mAddress').value = ''; el('mHolder').value = '';
      await loadAll();
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; }
  });

  el('methods').addEventListener('click', async function (ev) {
    var id = ev.target.getAttribute && ev.target.getAttribute('data-del');
    if (!id) return;
    if (!confirm('حذف وسيلة الاستلام هذه؟')) return;
    try { await api('/api/wallet/methods/' + encodeURIComponent(id), { method: 'DELETE' }); toast('تم الحذف'); await loadAll(); }
    catch (e) { toast(e.message, true); }
  });

  el('wSubmit').addEventListener('click', async function () {
    var btn = this; btn.disabled = true;
    try {
      var data = await api('/api/wallet/withdrawals', {
        method: 'POST',
        body: JSON.stringify({
          currency: el('wCurrency').value,
          amount: el('wAmount').value,
          methodId: el('wMethod').value
        })
      });
      toast('تم حجز ' + data.withdrawal.amount + ' ' + data.withdrawal.currency + ' وإرسال الطلب للمراجعة');
      el('wAmount').value = '';
      await loadAll();
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; }
  });

  el('withdrawals').addEventListener('click', async function (ev) {
    var id = ev.target.getAttribute && ev.target.getAttribute('data-cancel');
    if (!id) return;
    if (!confirm('إلغاء الطلب وإرجاع المبلغ للرصيد المتاح؟')) return;
    try { await api('/api/wallet/withdrawals/' + encodeURIComponent(id) + '/cancel', { method: 'POST', body: '{}' }); toast('أُلغي الطلب وأُعيد المبلغ'); await loadAll(); }
    catch (e) { toast(e.message, true); }
  });

  el('dAmount').addEventListener('input', onlyNumbers);

  el('dSubmit').addEventListener('click', async function () {
    var btn = this; btn.disabled = true;
    try {
      await api('/api/wallet/deposits', {
        method: 'POST',
        body: JSON.stringify({
          currency: el('dCurrency').value,
          amount: el('dAmount').value,
          provider: el('dProvider').value,
          reference: el('dRef').value
        })
      });
      toast('سُجّل الإيداع بانتظار التحقق');
      el('dAmount').value = ''; el('dRef').value = '';
      await loadAll();
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; }
  });

  el('adminQueue').addEventListener('click', async function (ev) {
    var t = ev.target;
    if (!t.getAttribute) return;
    try {
      var pay = t.getAttribute('data-pay');
      if (pay) {
        var ref = prompt('رقم عملية التحويل (tx hash أو مرجع بنكي):');
        if (!ref || ref.trim().length < 3) return;
        await api('/api/admin/withdrawals/' + encodeURIComponent(pay) + '/pay', {
          method: 'POST', body: JSON.stringify({ reference: ref.trim() })
        });
        toast('سُجّل التحويل وأُغلق الطلب');
        return loadAll();
      }
      var rej = t.getAttribute('data-reject');
      if (rej) {
        var note = prompt('سبب الرفض (اختياري):') || '';
        if (!confirm('رفض الطلب وإرجاع المبلغ إلى الرصيد المتاح؟')) return;
        await api('/api/admin/withdrawals/' + encodeURIComponent(rej) + '/reject', {
          method: 'POST', body: JSON.stringify({ note: note })
        });
        toast('رُفض الطلب وأُعيد المبلغ');
        return loadAll();
      }
      var con = t.getAttribute('data-confirm');
      if (con) {
        if (!confirm('تأكيد وصول المبلغ وإضافته إلى رصيد المستخدم؟')) return;
        await api('/api/admin/deposits/' + encodeURIComponent(con) + '/confirm', { method: 'POST', body: '{}' });
        toast('أُضيف الرصيد');
        return loadAll();
      }
      var drej = t.getAttribute('data-dreject');
      if (drej) {
        var note2 = prompt('سبب رفض الإيداع (اختياري):') || '';
        await api('/api/admin/deposits/' + encodeURIComponent(drej) + '/reject', {
          method: 'POST', body: JSON.stringify({ note: note2 })
        });
        toast('رُفض الإيداع');
        return loadAll();
      }
    } catch (e) { toast(e.message, true); }
  });

  el('logout').addEventListener('click', async function () {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
    location.href = '/login';
  });

  loadAll().catch(function (e) {
    if (e && e.message === 'unauthorized') return;
    toast('تعذر تحميل المحفظة: ' + (e && e.message ? e.message : ''), true);
  });
})();
