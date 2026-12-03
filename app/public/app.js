(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function el(id) { return document.getElementById(id); }
  function money(v, c) {
    var sym = { USD: '$', EUR: '€', ILS: '₪', GBP: '£' }[c] || '';
    return sym + Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function toast(msg, bad) {
    var t = document.createElement('div');
    t.className = 'toast' + (bad ? ' bad' : '');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3200);
  }

  async function api(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ 'Content-Type': 'application/json', 'X-GP-Client': '1' }, opts.headers || {});
    opts.credentials = 'same-origin';
    var res = await fetch(path, opts);
    if (res.status === 401) { location.href = '/login'; throw new Error('unauthorized'); }
    var data = null;
    if (res.status !== 204) data = await res.json().catch(function () { return null; });
    if (!res.ok) {
      var msg = (data && data.message) || 'فشلت العملية';
      throw new Error(msg);
    }
    return data;
  }

  var state = { me: null };

  function renderKpis(s) {
    var items = [
      { l: 'العملاء / Customers', v: s.customers },
      { l: 'الفواتير / Invoices', v: s.invoices, s: s.draftInvoices + ' مسودة' },
      { l: 'المعاملات / Transactions', v: s.transactions },
      { l: 'المستخدمون / Users', v: s.users },
      { l: 'المدفوعات / Payments', v: 'معطّلة', s: 'لا مزود مربوط' }
    ];
    el('kpis').innerHTML = items.map(function (i) {
      return '<div class="kpi"><span>' + esc(i.l) + '</span><strong>' + esc(i.v) + '</strong>' +
        (i.s ? '<span style="margin-top:4px">' + esc(i.s) + '</span>' : '') + '</div>';
    }).join('');
  }

  function renderCustomers(rows) {
    el('custCount').textContent = rows.length + ' عميل';
    if (!rows.length) { el('customers').innerHTML = '<p class="muted">لا عملاء بعد.</p>'; return; }
    el('customers').innerHTML = '<table><thead><tr><th>الرقم</th><th>الاسم</th><th>البريد</th><th>الهاتف</th><th>الدولة</th></tr></thead><tbody>' +
      rows.map(function (c) {
        return '<tr>' +
          '<td data-label="الرقم">' + esc(c.id) + '</td>' +
          '<td data-label="الاسم">' + esc(c.name) + '</td>' +
          '<td data-label="البريد" dir="ltr">' + esc(c.email || '—') + '</td>' +
          '<td data-label="الهاتف" dir="ltr">' + esc(c.phone || '—') + '</td>' +
          '<td data-label="الدولة">' + esc(c.country || '—') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function renderInvoices(rows) {
    if (!rows.length) { el('invoices').innerHTML = '<p class="muted">لا فواتير بعد.</p>'; return; }
    el('invoices').innerHTML = '<table><thead><tr><th>الفاتورة</th><th>العميل</th><th>المبلغ</th><th>الحالة</th><th>الاستحقاق</th></tr></thead><tbody>' +
      rows.map(function (i) {
        var cls = i.status === 'paid' ? 'ok' : (i.status === 'pending' ? '' : 'bad');
        return '<tr>' +
          '<td data-label="الفاتورة">' + esc(i.id) + '</td>' +
          '<td data-label="العميل">' + esc(i.customer) + '</td>' +
          '<td data-label="المبلغ">' + money(i.amount, i.currency) + '</td>' +
          '<td data-label="الحالة"><span class="badge ' + cls + '">' + esc(i.status) + '</span></td>' +
          '<td data-label="الاستحقاق">' + esc(i.due_date || '—') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function renderProviders(rows) {
    el('providers').innerHTML = '<table><thead><tr><th>المزود</th><th>النوع</th><th>الحالة</th></tr></thead><tbody>' +
      rows.map(function (p) {
        return '<tr>' +
          '<td data-label="المزود">' + esc(p.name) + '</td>' +
          '<td data-label="النوع">' + esc(p.kind) + '</td>' +
          '<td data-label="الحالة"><span class="badge bad">' + esc(p.status) + '</span></td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="muted" style="margin-top:10px">لتفعيل أي مزود يلزم حساب تاجر ومفاتيح API تُحفظ على السيرفر فقط.</p>';
  }

  function renderUsers(rows) {
    el('users').innerHTML = '<table><thead><tr><th>الاسم</th><th>البريد</th><th>الصلاحية</th><th>آخر دخول</th></tr></thead><tbody>' +
      rows.map(function (u) {
        return '<tr>' +
          '<td data-label="الاسم">' + esc(u.name) + '</td>' +
          '<td data-label="البريد" dir="ltr">' + esc(u.email) + '</td>' +
          '<td data-label="الصلاحية">' + esc(u.role) + '</td>' +
          '<td data-label="آخر دخول">' + esc(u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString('en-GB') : '—') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function renderAudit(rows) {
    el('audit').innerHTML = '<table><thead><tr><th>الوقت</th><th>المستخدم</th><th>العملية</th><th>IP</th></tr></thead><tbody>' +
      rows.map(function (a) {
        return '<tr>' +
          '<td data-label="الوقت">' + esc(new Date(a.created_at).toLocaleString('en-GB')) + '</td>' +
          '<td data-label="المستخدم" dir="ltr">' + esc(a.actor || '—') + '</td>' +
          '<td data-label="العملية">' + esc(a.action) + '</td>' +
          '<td data-label="IP" dir="ltr">' + esc(a.ip || '—') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  async function loadAll() {
    var me = await api('/api/me');
    state.me = me.user;
    el('who').textContent = me.user.name;
    el('role').textContent = me.user.email + ' · ' + me.user.role;

    var results = await Promise.all([
      api('/api/summary'), api('/api/customers'), api('/api/invoices'), api('/api/providers')
    ]);
    renderKpis(results[0]);
    renderCustomers(results[1].customers);
    renderInvoices(results[2].invoices);
    renderProviders(results[3].providers);

    if (me.user.role === 'admin') {
      el('usersPanel').classList.remove('hide');
      el('auditPanel').classList.remove('hide');
      var extra = await Promise.all([api('/api/users'), api('/api/audit')]);
      renderUsers(extra[0].users);
      renderAudit(extra[1].entries);
    }
  }

  el('addCustomer').addEventListener('click', async function () {
    var btn = this;
    btn.disabled = true;
    try {
      var data = await api('/api/customers', {
        method: 'POST',
        body: JSON.stringify({
          name: el('cName').value, email: el('cEmail').value,
          phone: el('cPhone').value, country: el('cCountry').value
        })
      });
      toast('تمت إضافة العميل ' + data.customer.id);
      el('cName').value = ''; el('cEmail').value = ''; el('cPhone').value = '';
      await loadAll();
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; }
  });

  el('addUser').addEventListener('click', async function () {
    var btn = this;
    btn.disabled = true;
    try {
      var data = await api('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          name: el('uName').value, email: el('uEmail').value,
          password: el('uPass').value, role: el('uRole').value
        })
      });
      toast('تم إنشاء المستخدم ' + data.user.email);
      el('uName').value = ''; el('uEmail').value = ''; el('uPass').value = '';
      await loadAll();
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; }
  });

  el('logout').addEventListener('click', async function () {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
    location.href = '/login';
  });

  loadAll().catch(function (e) {
    if (e && e.message === 'unauthorized') return;
    toast('تعذر تحميل البيانات: ' + (e && e.message ? e.message : ''), true);
  });
})();
