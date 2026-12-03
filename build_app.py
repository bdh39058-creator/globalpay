import re, json, pathlib

root = pathlib.Path('/workspace/chats/8c2087ea7b4bc5a227b6fd81')
src = (root / 'files/GlobalPay.html').read_text(encoding='utf-8')

# ---------- CSS ----------
css = src.split('<style>', 1)[1].split('</style>', 1)[0].strip()
css += """
/* ---- إضافات النسخة الحقيقية ---- */
body.gp-busy{opacity:.6}
.side-foot .btn.block{margin-top:0}
#gpAvatar{text-transform:uppercase}
.sim-banner{border:1px solid rgba(244,187,69,.35);background:rgba(244,187,69,.07);color:#f6d38b;
border-radius:12px;padding:10px 14px;font-size:11.5px;line-height:1.7}
.ts-note code{background:#0b1526;padding:1px 5px;border-radius:5px}
.nav{scrollbar-width:thin;scrollbar-color:#22304a transparent}
.nav::-webkit-scrollbar{width:6px}
.nav::-webkit-scrollbar-thumb{background:#22304a;border-radius:6px}
.nav::-webkit-scrollbar-track{background:transparent}
@media(max-width:760px){
  .nav a{padding:7px 9px;font-size:12px;gap:7px;border-radius:8px}
  .nav a .en{display:none}
  .brand{padding:0 4px 10px}
  .side-foot{gap:6px}
  .wallet-chip{padding:8px 10px}
  .side-foot .btn{padding:8px 10px}
}
"""
(root / 'worker/public/app.css').write_text(css, encoding='utf-8')

# ---------- HELPERS / SECTIONS / VIEWS ----------
helpers = re.search(r"var FX = \{.*?\nfunction badge\(st\)\{[^\n]*\n", src, re.S).group(0)

sections = re.search(r"var SECTIONS=\[.*?\n\];\n", src, re.S).group(0)
nav_and_tools = re.search(r"var FILTERS=\{.*?\n/\* ================= 6\. الصفحات", src, re.S).group(0)
nav_and_tools = nav_and_tools.rsplit('/*', 1)[0]

views = re.search(r"/\* ---- 6\.1 الرئيسية ---- \*/.*?\n/\* ================= 7\. ماكينة الدفع", src, re.S).group(0)
views = views.rsplit('/*', 1)[0]
views = 'var VIEWS={},AFTER={};\n' + views

pos = re.search(r"var POS=\{.*?\n/\* ================= 8\. الأحداث ================= \*/", src, re.S).group(0)
pos = pos.replace('/* ================= 8. الأحداث ================= */', '')

events = re.search(r"document\.addEventListener\('click',function\(e\)\{.*?\n/\* ================= 8\.5", src, re.S).group(0)
events = events.rsplit('/*', 1)[0]

terminals = src.split('/* ================= 8.5', 1)[1]
terminals = ('/* ================= 8.5' + terminals).split('</script>', 1)[0]
# drop the original boot lines at the very end
terminals = terminals.replace("load();\ninitGate();\n", "")

# ---------- POS sandbox ----------
pos = pos.replace('db.wallet.balance', 'db.sim.balance')
pos = pos.replace('db.txs.unshift(tx);', 'db.simTx.unshift(tx);')
pos = pos.replace("    if($('#sideWallet'))$('#sideWallet').textContent=money(db.sim.balance,db.sim.currency);\n", "")
pos = pos.replace("    if($('#sideWallet'))$('#sideWallet').textContent=money(db.sim.balance,db.wallet.currency);\n", "")
pos = pos.replace("else{db.sim.balance+=toUSD(amt,s.invoice.currency);s.invoice.status='paid'}", "else{db.sim.balance+=toUSD(amt,s.invoice.currency);}")
pos = pos.replace('var h=db.txs.slice(0,6);', 'var h=db.simTx.slice(0,6);')
pos = pos.replace('واجهة محاكاة كاملة: شاشة، لوحة أرقام، منطقة بطاقة، ومؤشر اتصال. كل عملية تُسجَّل في قسم المعاملات وتُضاف إلى محفظة المنصة.',
                  'محاكاة تدريبية كاملة: شاشة، لوحة أرقام، منطقة بطاقة، ومؤشر اتصال. العمليات هنا لا تمسّ الأرصدة الحقيقية ولا تظهر في سجل المعاملات.')
pos = pos.replace("'<div class=\"kv\"><span>رصيد المحفظة</span><b>'+money(db.sim.balance,'USD')+'</b></div>'",
                  "'<div class=\"kv\"><span>رصيد المحاكاة</span><b>'+money(db.sim.balance,'USD')+'</b></div>'")

# ---------- SETTINGS VIEW (real) ----------
settings_view = r"""/* ---- 6.9 الإعدادات ---- */
VIEWS.settings=function(){
  var isAdmin=db.me&&db.me.role==='admin';
  return '<div class="grid two">'+
   '<div class="panel"><h4>الأمان / Security</h4>'+
    '<div class="kv"><span>تشفير الاتصالات</span><b>TLS 1.3 ✔</b></div>'+
    '<div class="kv"><span>تخزين كلمات المرور</span><b>PBKDF2-SHA256 ✔</b></div>'+
    '<div class="kv"><span>الجلسات الفعّالة</span><b>'+db.sessions.length+'</b></div>'+
    '<div class="kv"><span>دورك الحالي</span><b>'+esc(db.me?db.me.role:'—')+'</b></div>'+
    '<div class="filters" style="margin-top:12px"><button class="btn small" data-act="set-password">تغيير كلمة المرور</button>'+
    '<button class="btn small danger" data-act="lock">قفل الجلسة</button></div></div>'+
   '<div class="panel"><h4>إعدادات الماكينة / Terminal settings</h4>'+
    '<form data-form="settings" class="form-grid">'+
    '<label>اسم التاجر / Merchant<input name="merchant" value="'+esc(db.settings.merchant)+'" required></label>'+
    '<label>رقم الجهاز / Terminal ID<input name="terminalId" value="'+esc(db.settings.terminalId)+'" required></label>'+
    '<label>عملة الجهاز / Currency<select name="currency">'+['USD','EUR','ILS','USDT'].map(function(c){
      return '<option value="'+c+'" '+(db.settings.currency===c?'selected':'')+'>'+c+'</option>'}).join('')+'</select></label>'+
    '<label style="display:flex;align-items:center;gap:8px;margin-top:16px"><input type="checkbox" name="receipts" style="width:auto" '+(db.settings.receipts?'checked':'')+'> طباعة الإيصالات / Receipts</label>'+
    '<div class="form-foot" style="grid-column:1/-1"><button class="btn primary">حفظ الإعدادات</button></div></form></div>'+
  '</div>'+
  '<div class="panel"><h4>المستخدمون والصلاحيات / Users &amp; roles'+
   (isAdmin?'<button class="btn small primary" data-act="set-newuser">+ مستخدم</button>':'')+'</h4>'+
   '<table><thead><tr><th>الاسم</th><th>البريد</th><th>الصلاحية</th><th>الحالة</th></tr></thead><tbody>'+
   db.users.map(function(u){return '<tr><td>'+esc(u.name)+'</td><td dir="ltr">'+esc(u.email)+'</td><td>'+esc(u.role)+'</td><td>'+
     badge(u.active?'success':'failed')+'</td></tr>'}).join('')+'</tbody></table></div>'+
  '<div class="grid two">'+
   '<div class="panel"><h4>جلسات الدخول / Sessions</h4>'+
    db.sessions.map(function(s){return '<div class="kv"><span dir="ltr">'+esc(s.device)+' · '+esc(s.ip)+'</span><b>'+
      (s.current?'الجلسة الحالية':'<button class="btn small danger" data-act="set-session-kill" data-id="'+s.id+'">إنهاء</button>')+'</b></div>'}).join('')+
    (db.sessions.length?'':'<p class="muted">لا جلسات أخرى.</p>')+'</div>'+
   '<div class="panel"><h4>سجل التدقيق المالي / Audit log</h4>'+
    db.audit.slice(0,8).map(function(a){return '<div class="msg"><div class="body"><span>'+esc(a.action)+'</span>'+
      '<small>'+esc(a.actor)+' · '+fDT(a.time)+'</small></div></div>'}).join('')+'</div>'+
  '</div>'+
  '<div class="panel"><h4>المحفظة والأرصدة / Wallet</h4>'+
   '<p class="muted" style="margin-bottom:10px">الأرصدة الحقيقية ووسائل الاستلام وطلبات السحب في صفحة المحفظة.</p>'+
   '<div class="filters"><a class="btn gold" href="/wallet">فتح المحفظة والسحب</a></div></div>';
};
"""
idx = views.find('/* ---- 6.9 الإعدادات ---- */')
assert idx > 0, 'settings marker missing'
views = views[:idx] + settings_view

# ---------- NEW ACTIONS + FORMS ----------
actions = r"""
/* ================= 8. الأحداث والعمليات الحقيقية ================= */
function act(fn){
  return function(id,el,e){
    Promise.resolve().then(function(){return fn(id,el,e)}).catch(function(err){
      if(err&&err.message==='unauthorized')return;
      toast((err&&err.message)||'فشلت العملية','bad');
    });
  };
}
async function refresh(){ await loadData(); render(); }

var ACTIONS={
  'lock':act(async function(){
    try{await API.post('/api/auth/logout')}catch(e){}
    location.href='/login';
  }),
  'modal-close':function(){closeModal()},
  'modal-bg':function(id,el,e){if(e.target===el)closeModal()},

  'card-new':function(){
    modal('إضافة بطاقة بنكية / Add card',
     '<form data-form="card" class="form-grid two-col">'+
      '<label>البنك / Bank<input name="bank" required placeholder="Bank of Palestine"></label>'+
      '<label>النوع / Brand<select name="brand"><option>Visa</option><option>Mastercard</option></select></label>'+
      '<label>الاسم التعريفي / Nickname<input name="nick" required placeholder="بطاقة التسوق"></label>'+
      '<label>العملة / Currency<select name="currency"><option>USD</option><option>EUR</option><option>ILS</option></select></label>'+
      '<label>آخر 4 أرقام / Last 4<input name="last4" maxlength="4" inputmode="numeric" required placeholder="4242"></label>'+
      '<label>الانتهاء / Expiry<input name="exp" required placeholder="08/28" maxlength="5"></label>'+
      '<label>اسم الحامل / Cardholder<input name="holder" required placeholder="AHMAD ALI"></label>'+
      '<div class="form-foot" style="grid-column:1/-1"><button type="button" class="btn ghost" data-act="modal-close">إلغاء</button>'+
      '<button class="btn primary">حفظ البطاقة</button></div></form>');
  },
  'card-toggle':act(async function(id){ await API.post('/api/cards/'+id+'/toggle'); await refresh(); toast('تم تحديث حالة البطاقة'); }),
  'card-del':act(async function(id){
    if(!confirm('حذف البطاقة من قائمة الإدارة؟'))return;
    await API.del('/api/cards/'+id); await refresh(); toast('تم حذف البطاقة');
  }),
  'card-link':function(id){
    var keys=Object.keys(db.providers);
    modal('ربط البطاقة بمزود الدفع / Link card',
     '<form data-form="link" class="form-grid"><input type="hidden" name="cardId" value="'+id+'">'+
     '<label>مزود الدفع / Provider<select name="provider">'+keys.map(function(k){
       return '<option value="'+k+'">'+db.providers[k].name+'</option>'}).join('')+'</select></label>'+
     '<p class="muted" style="font-size:11px">الربط سجلي فقط — لا تتم أي عملية دفع قبل حساب التاجر ومفاتيح المزود.</p>'+
     '<div class="form-foot"><button type="button" class="btn ghost" data-act="modal-close">إلغاء</button>'+
     '<button class="btn primary">ربط</button></div></form>');
  },

  'dual-connect':act(async function(key){ await API.post('/api/dual/phones/'+key+'/toggle'); await refresh(); }),
  'dual-request':act(async function(){
    var num=($('#simInput')&&$('#simInput').value||'').trim();
    if(num.length<6){toast('أدخل رقم الشريحة أولاً','bad');return}
    await API.post('/api/dual/requests',{number:num});
    await refresh(); toast('تم إرسال طلب الموافقة إلى الشريحة');
  }),
  'dual-simulate':act(async function(){
    var r=db.approvals[0]; if(!r)return;
    await API.post('/api/dual/requests/'+r.id+'/simulate'); await refresh();
  }),
  'dual-approve':act(async function(){
    var r=db.approvals[0]; if(!r)return;
    await API.post('/api/dual/requests/'+r.id+'/approve'); await refresh();
    toast('تم تفعيل نقل رسائل الشريحة إلى الموقع');
  }),
  'dual-reject':act(async function(){
    var r=db.approvals[0]; if(!r)return;
    await API.post('/api/dual/requests/'+r.id+'/reject'); await refresh(); toast('تم رفض الطلب','bad');
  }),
  'dual-emergency':act(async function(){ await API.post('/api/dual/emergency'); await refresh(); }),
  'msg-filter':function(id){FILTERS.msg=id;render()},

  'inv-new':function(){
    modal('فاتورة جديدة / New invoice',
     '<form data-form="invoice" class="form-grid two-col">'+
      '<label>العميل / Customer<select name="customerId">'+db.customers.map(function(c){
        return '<option value="'+c.id+'">'+esc(c.name)+'</option>'}).join('')+'</select></label>'+
      '<label>المبلغ / Amount<input name="amount" type="number" step="0.01" min="1" required placeholder="1200"></label>'+
      '<label>العملة / Currency<select name="currency"><option>USD</option><option>EUR</option><option>ILS</option><option>USDT</option></select></label>'+
      '<label>الاستحقاق / Due date<input name="due" type="date" required></label>'+
      '<label style="grid-column:1/-1">وصف الخدمة / Description<textarea name="desc" rows="2" required placeholder="خدمات تصميم…"></textarea></label>'+
      '<div class="form-foot" style="grid-column:1/-1"><button type="button" class="btn ghost" data-act="modal-close">إلغاء</button>'+
      '<button class="btn primary">إنشاء الفاتورة</button></div></form>');
  },
  'inv-filter':function(id){FILTERS.inv=id;render()},
  'inv-pdf':function(id){
    var inv=null;db.invoices.forEach(function(i){if(i.id===id)inv=i});
    if(inv)invoicePDF(inv);
  },
  'inv-send':act(async function(id){ await API.post('/api/invoices/'+id+'/send'); await refresh(); toast('تم إرسال الفاتورة وتحديث حالتها إلى Pending'); }),
  'inv-paid':act(async function(id){ await API.post('/api/invoices/'+id+'/pay'); await refresh(); toast('تم تسجيل السداد وإضافة المبلغ للمحفظة الحقيقية'); }),
  'inv-cancel':act(async function(id){ await API.post('/api/invoices/'+id+'/cancel'); await refresh(); toast('تم إلغاء الفاتورة'); }),
  'inv-refund':act(async function(id){ await API.post('/api/invoices/'+id+'/refund'); await refresh(); toast('تم تسجيل الاسترداد'); }),

  'prov-connect':function(id){
    var p=db.providers[id];
    modal('ربط '+esc(p.name),
     '<form data-form="provider" class="form-grid"><input type="hidden" name="pid" value="'+id+'">'+
     '<p class="muted" style="font-size:11.5px;line-height:1.7">أدخل مفتاح API / Client ID من لوحة تحكم '+esc(p.name)+' الرسمية. '+
     '<b>المفتاح الكامل لا يُخزَّن في قاعدة البيانات:</b> يُسجَّل آخر 4 أحرف فقط، ويُضاف المفتاح كسر (Secret) على السيرفر لتفعيل المزود.</p>'+
     '<label>API Key / Secret<input name="key" required placeholder="••••••••••••" autocomplete="off"></label>'+
     '<label>البيئة / Environment<select name="env"><option>sandbox</option><option>live</option></select></label>'+
     '<div class="form-foot"><button type="button" class="btn ghost" data-act="modal-close">إلغاء</button>'+
     '<button class="btn primary">حفظ الطلب</button></div></form>');
  },
  'prov-test':act(async function(id){
    var r=await API.post('/api/providers/'+id+'/test');
    toast(r.message||'تعذر الاتصال', r.ok?'ok':'bad');
    await refresh();
  }),
  'prov-disc':act(async function(id){
    if(!confirm('فصل المزود وإلغاء ربطه؟'))return;
    await API.post('/api/providers/'+id+'/disconnect'); await refresh(); toast('تم فصل المزود','bad');
  }),
  'wal-transfer':function(){
    modal('تحويل من محفظة المنصة / Transfer out',
     '<p class="muted" style="font-size:12px;line-height:1.8">الرصيد المتاح: <b>'+money(db.wallet.balance,'USD')+'</b><br>'+
     'لا يوجد تحويل آلي إلى محفظة خارجية قبل ربط مزوّد الدفع. استخدم صفحة المحفظة لطلب سحب حقيقي إلى عنوانك، '+
     'ثم تراجعه الإدارة وتنفّذه وتسجّل رقم العملية.</p>'+
     '<div class="form-foot" style="margin-top:12px"><button type="button" class="btn ghost" data-act="modal-close">إغلاق</button>'+
     '<a class="btn gold" href="/wallet">فتح المحفظة والسحب</a></div>');
  },

  'tx-export':function(){
    var rows=[['Transaction ID','Customer','Provider','Amount','Currency','Date','Status','Invoice']];
    db.txs.forEach(function(t){rows.push([t.id,t.customer,t.provider,t.amount,t.currency,fDT(t.date),t.status,t.invoice||''])});
    download('globalpay-transactions.csv',csv(rows));
  },
  'cust-new':function(){
    modal('عميل جديد / New customer',
     '<form data-form="customer" class="form-grid two-col">'+
      '<label>الاسم / Name<input name="name" required></label>'+
      '<label>البريد / Email<input name="email" type="email" required></label>'+
      '<label>الهاتف / Phone<input name="phone" required></label>'+
      '<label>الدولة / Country<input name="country" value="PS" maxlength="2" required></label>'+
      '<div class="form-foot" style="grid-column:1/-1"><button type="button" class="btn ghost" data-act="modal-close">إلغاء</button>'+
      '<button class="btn primary">حفظ</button></div></form>');
  },
  'set-newuser':function(){
    modal('مستخدم جديد / New user',
     '<form data-form="user" class="form-grid two-col">'+
      '<label>الاسم<input name="name" required></label>'+
      '<label>البريد<input name="email" type="email" required></label>'+
      '<label>كلمة المرور<input name="password" type="password" minlength="10" required placeholder="10 أحرف على الأقل"></label>'+
      '<label>الصلاحية<select name="role"><option value="viewer">viewer</option><option value="accountant">accountant</option><option value="admin">admin</option></select></label>'+
      '<div class="form-foot" style="grid-column:1/-1"><button type="button" class="btn ghost" data-act="modal-close">إلغاء</button>'+
      '<button class="btn primary">إضافة</button></div></form>');
  },
  'set-password':function(){
    modal('تغيير كلمة المرور / Change password',
     '<form data-form="password" class="form-grid">'+
      '<label>كلمة المرور الحالية<input name="current" type="password" required autocomplete="current-password"></label>'+
      '<label>كلمة المرور الجديدة<input name="next" type="password" minlength="10" required autocomplete="new-password" placeholder="10 أحرف على الأقل"></label>'+
      '<div class="form-foot"><button type="button" class="btn ghost" data-act="modal-close">إلغاء</button>'+
      '<button class="btn primary">حفظ</button></div></form>');
  },
  'set-session-kill':act(async function(id){ await API.del('/api/sessions/'+id); await refresh(); toast('تم إنهاء الجلسة'); }),

  /* الماكينة (محاكاة لا تمسّ الأرصدة الحقيقية) */
  'pos-device':function(id){POS.setDevice(id);render()},
  'pos-key':function(id){POS.press(id)},
  'pos-opt':function(id){var map=['card','manual','invoice','wallet','history','settings'];POS.opt(/^[0-9]$/.test(id)?map[+id]:id)},
  'pos-select':function(id){POS.selectCard(id)},
  'pos-invoice':function(id){
    var inv=null;db.invoices.forEach(function(i){if(i.id===id)inv=i});
    if(!inv)return;
    POS.state.invoice=inv;POS.state.amount=inv.amount;POS.state.method='invoice';
    POS.state.buf=String(inv.amount);POS.state.step='amount';POS.paint();
  },
  'pos-back':function(){POS.back()},
  'pos-cancel':function(){POS.cancel()},
  'pos-receipt':function(){POS.receipt()},
  'pos-new':function(){POS.state=POS.blank(POS.state.device);POS.paint()},
  'pos-settoggle':act(async function(){ await API.post("/api/settings",{merchant:db.settings.merchant,terminalId:db.settings.terminalId,currency:db.settings.currency,receipts:!db.settings.receipts}); await refresh(); POS.paint(); })
};
