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
