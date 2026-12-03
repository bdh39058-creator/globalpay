/* =====================================================================
   GlobalPay — الواجهة الكاملة (نفس تصميم الموقع الأصلي و11 قسماً)
   البيانات كلها من قاعدة البيانات الحقيقية على السيرفر (D1).
   قسم الماكينة والبوابات المتقدمة محاكاة تدريبية لا تمسّ الأرصدة.
   ===================================================================== */
var API = {
  req: async function (path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ 'Content-Type': 'application/json', 'X-GP-Client': '1' }, opts.headers || {});
    opts.credentials = 'same-origin';
    var res = await fetch(path, opts);
    if (res.status === 401) { location.href = '/login'; throw new Error('unauthorized'); }
    var data = null;
    if (res.status !== 204) data = await res.json().catch(function () { return null; });
    if (!res.ok) throw new Error((data && data.message) || 'فشلت العملية');
    return data;
  },
  get: function (p) { return API.req(p); },
  post: function (p, b) { return API.req(p, { method: 'POST', body: JSON.stringify(b || {}) }); },
  del: function (p) { return API.req(p, { method: 'DELETE' }); }
};

var db = {
  me: null, customers: [], invoices: [], txs: [], cards: [], providers: {}, users: [],
  sessions: [], audit: [], devices: [], messages: [], approvals: [], emergency: false,
  settings: { terminalId: 'GP-POS-01', merchant: 'GlobalPay Store', currency: 'USD', receipts: true },
  phones: {
    p1: { title: 'الهاتف الأساسي / Primary phone', number: '—', carrier: '—', sim: '—', connected: false, forwarding: false, lastSeen: new Date().toISOString() },
    p2: { title: 'الهاتف الثاني / Secondary phone', number: '—', carrier: '—', sim: '—', connected: false, forwarding: false, lastSeen: new Date().toISOString() }
  },
  wallet: { balance: 0, currency: 'USD' },
  sim: { balance: 5000 },
  simTx: []
};
function save() { /* لا تخزين محلي: كل شيء على السيرفر */ }
function audit() { /* السجل يُكتب على السيرفر */ }

async function loadData() {
  var d = await API.get('/api/overview');
  db.me = d.user;
  db.customers = d.customers || [];
  db.invoices = d.invoices || [];
  db.txs = d.txs || [];
  db.cards = d.cards || [];
  db.providers = d.providers || {};
  db.users = d.users || [];
  db.sessions = d.sessions || [];
  db.audit = d.audit || [];
  db.settings = d.settings || db.settings;
  db.phones = d.phones || db.phones;
  db.devices = d.devices || [];
  db.messages = d.messages || [];
  db.approvals = d.approvals || [];
  db.emergency = !!d.emergency;
  db.wallet = d.wallet || db.wallet;
  var role = document.getElementById('gpRole');
  if (role) role.textContent = d.user.name + ' · ' + d.user.role;
  var av = document.getElementById('gpAvatar');
  if (av) {
    var parts = String(d.user.name || 'GP').trim().split(/\s+/);
    av.textContent = (parts.length > 1 ? parts.map(function (w) { return w[0]; }).join('').slice(0, 2) : String(d.user.name || 'GP').slice(0, 2)).toUpperCase();
  }
}

var FX = {USD:1, EUR:0.92, ILS:3.72, GBP:0.79};
var SYM = {USD:'$', EUR:'€', ILS:'₪', GBP:'£'};
function $(s,r){return (r||document).querySelector(s)}
function $$(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){
  return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function uid(p){return p+'-'+Math.random().toString(36).slice(2,6).toUpperCase()+String(Date.now()).slice(-4)}
function money(v,c){c=c||'USD';return (SYM[c]||'')+Number(v||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}
function toUSD(v,c){return Number(v||0)/(FX[c]||1)}
function nowISO(){return new Date().toISOString()}
function fDate(t){return new Date(t).toLocaleDateString('en-GB')}
function fDT(t){return new Date(t).toLocaleString('en-GB',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})}
function ago(t){var m=Math.round((Date.now()-new Date(t).getTime())/60000)
  if(m<1)return 'الآن / now';if(m<60)return 'قبل '+m+' دقيقة'
  var h=Math.round(m/60);if(h<24)return 'قبل '+h+' ساعة';return 'قبل '+Math.round(h/24)+' يوم'}
var ST_AR={success:'ناجحة',pending:'معلقة',failed:'فاشلة',refunded:'مستردة',draft:'مسودة',paid:'مدفوعة',cancelled:'ملغاة',
connected:'متصل',disconnected:'غير متصل'};
function badge(st){return '<span class="badge '+st+'">'+(ST_AR[st]||st)+' · '+st+'</span>'}
var SECTIONS=[
  {id:'dashboard',ar:'الصفحة الرئيسية',en:'Dashboard',icon:'📊'},
  {id:'cards',ar:'إدارة البطاقات',en:'Card Manager',icon:'💳'},
  {id:'dual',ar:'إدارة الهاتفين والرسائل',en:'DualConnect',icon:'📱'},
  {id:'invoices',ar:'الفواتير',en:'Invoice Center',icon:'🧾'},
  {id:'providers',ar:'المحافظ وبوابات الدفع',en:'Payment Providers',icon:'🏦'},
  {id:'pos',ar:'محاكاة ماكينة الدفع والصراف',en:'Smart POS & ATM',icon:'🖥️'},
  {id:'terminals',ar:'بوابات الدفع المتقدمة',en:'Terminal Suite',icon:'🛰️'},
  {id:'transactions',ar:'المعاملات المالية',en:'Transactions',icon:'🔁'},
  {id:'reports',ar:'التقارير',en:'Reports',icon:'📈'},
  {id:'customers',ar:'العملاء',en:'Customers',icon:'👥'},
  {id:'settings',ar:'الإعدادات',en:'Settings',icon:'⚙️'}
];
var FILTERS={txq:'',txstatus:'all',txprov:'all',inv:'all',msg:'all'};
function buildNav(){
  $('#nav').innerHTML=SECTIONS.map(function(s){
    return '<a href="#'+s.id+'" data-id="'+s.id+'"><span>'+s.icon+'</span><span>'+s.ar+'</span><span class="en">'+s.en+'</span></a>'
  }).join('');
}
function currentId(){
  var h=(location.hash||'#dashboard').slice(1).split('?')[0];
  return SECTIONS.some(function(s){return s.id===h})?h:'dashboard';
}
function render(){
  var id=currentId(),sec=null;
  SECTIONS.forEach(function(s){if(s.id===id)sec=s});
  $('#pageTitle').textContent=sec.ar;$('#pageSub').textContent=sec.en;
  $('#sideWallet').textContent=money(db.wallet.balance,db.wallet.currency);
  $$('#nav a').forEach(function(a){a.classList.toggle('active',a.dataset.id===id)});
  var v=$('#view');
  v.className='content'+(id==='pos'?' pos-page':'');
  v.innerHTML=VIEWS[id]?VIEWS[id]():'<p class="muted">—</p>';
  if(AFTER[id])AFTER[id]();
  applyMobileTables();
  $('#sidebar').classList.remove('open');
  window.scrollTo(0,0);
}

/* ================= 5. الأدوات ================= */
function modal(title,body){
  $('#modalRoot').innerHTML='<div class="modal-wrap" data-act="modal-bg"><div class="modal"><h3>'+title+'</h3>'+body+'</div></div>';
}
function closeModal(){$('#modalRoot').innerHTML=''}
function download(name,text,type){
  var blob=new Blob(['\ufeff'+text],{type:type||'text/csv;charset=utf-8'});
  var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;
  document.body.appendChild(a);a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},800);
  toast('تم تنزيل الملف: '+name);
}
function csv(rows){return rows.map(function(r){
  return r.map(function(c){return '"'+String(c==null?'':c).replace(/"/g,'""')+'"'}).join(',')}).join('\r\n')}
function printHTML(html){
  $('#printRoot').innerHTML=html;
  window.print();
  setTimeout(function(){},100);
}
function receiptHTML(o){
  return '<div class="doc" style="max-width:420px;padding:24px">'+
   '<div style="text-align:center;border-bottom:2px dashed #0b1526;padding-bottom:10px">'+
   '<h1 style="font-size:20px;letter-spacing:3px;margin:0">GLOBALPAY</h1>'+
   '<p style="font-size:10px;color:#5a6b85;margin:4px 0 0">'+esc(o.merchant)+' · '+esc(o.terminal)+'</p></div>'+
   '<div style="font-family:ui-monospace,monospace;font-size:12px;margin-top:14px">'+
   '<div class="kv" style="display:flex;justify-content:space-between;padding:5px 0"><span>المرجع / Ref</span><b>'+esc(o.ref)+'</b></div>'+
   '<div style="display:flex;justify-content:space-between;padding:5px 0"><span>التاريخ / Date</span><b>'+fDT(o.date)+'</b></div>'+
   '<div style="display:flex;justify-content:space-between;padding:5px 0"><span>الطريقة / Method</span><b>'+esc(o.method)+'</b></div>'+
   '<div style="display:flex;justify-content:space-between;padding:5px 0"><span>الحالة / Status</span><b>'+esc(o.status)+'</b></div>'+
   '<div style="display:flex;justify-content:space-between;padding:10px 0;border-top:2px solid #0b1526;margin-top:8px;font-size:16px"><span>المبلغ / Total</span><b>'+money(o.amount,o.currency)+'</b></div>'+
   '</div><p style="text-align:center;font-size:10px;color:#5a6b85;margin-top:18px">شكراً لتعاملكم معنا — Thank you</p></div>';
}
var VIEWS={},AFTER={};
/* ---- 6.1 الرئيسية ---- */
VIEWS.dashboard=function(){
  var ok=db.txs.filter(function(t){return t.status==='success'});
  var totalPaid=ok.reduce(function(s,t){return s+toUSD(t.amount,t.currency)},0);
  var paidInv=db.invoices.filter(function(i){return i.status==='paid'});
  var received=paidInv.reduce(function(s,i){return s+toUSD(i.amount,i.currency)},0);
  var pendTx=db.txs.filter(function(t){return t.status==='pending'}).length;
  var pendInv=db.invoices.filter(function(i){return i.status==='pending'}).length;
  var kpis=[
    {l:'إجمالي المدفوعات / Total payments',v:money(totalPaid,'USD'),s:ok.length+' عملية ناجحة',c:''},
    {l:'إجمالي المبالغ المستلمة / Received',v:money(received,'USD'),s:paidInv.length+' فاتورة مدفوعة',c:'green'},
    {l:'البطاقات المسجلة / Registered cards',v:String(db.cards.length),s:db.cards.filter(function(c){return c.enabled}).length+' مفعّلة',c:'violet'},
    {l:'عدد الفواتير / Invoices',v:String(db.invoices.length),s:db.invoices.filter(function(i){return i.status==='draft'}).length+' مسودة',c:'gold'},
    {l:'معاملات ناجحة / Successful',v:String(ok.length),s:'موقّعة رقمياً / signed',c:'green'},
    {l:'معاملات معلقة / Pending',v:String(pendTx+pendInv),s:pendTx+' معاملة · '+pendInv+' فاتورة',c:'red'}
  ];
  var recent=db.txs.slice(0,6);
  var notices=[];
  db.invoices.filter(function(i){return i.status==='pending'}).slice(0,2).forEach(function(i){
    notices.push({t:'فاتورة '+i.id+' بانتظار السداد من '+i.customerName,time:i.createdAt})});
  if(db.wallet.balance>0)notices.push({t:'رصيد محفظة المنصة: '+money(db.wallet.balance,'USD'),time:nowISO()});
  notices.push({t:'الهاتف الثاني '+(db.phones.p2.connected?'متصل':'غير متصل')+' — آخر ظهور '+ago(db.phones.p2.lastSeen),time:db.phones.p2.lastSeen});
  db.audit.slice(0,3).forEach(function(a){notices.push({t:a.action,time:a.time})});
  notices=notices.slice(0,6);
  return '<section class="grid kpis">'+kpis.map(function(k){
    return '<div class="kpi '+k.c+'"><span>'+k.l+'</span><strong>'+k.v+'</strong><em>'+k.s+'</em></div>'}).join('')+'</section>'+
  '<section class="grid two">'+
   '<div class="panel"><h4>آخر العمليات المالية / Latest transactions <a class="muted" href="#transactions">عرض الكل</a></h4>'+
    '<table><thead><tr><th>ID</th><th>العميل</th><th>المزود</th><th>المبلغ</th><th>الحالة</th></tr></thead><tbody>'+
    recent.map(function(t){return '<tr><td>'+t.id+'</td><td>'+esc(t.customer)+'</td><td>'+esc(t.provider)+'</td><td>'+money(t.amount,t.currency)+'</td><td>'+badge(t.status)+'</td></tr>'}).join('')+
    '</tbody></table></div>'+
   '<div class="grid">'+
    '<div class="panel"><h4>حالة اتصال الهواتف / Phone connection</h4>'+
     '<div class="kv"><span>الهاتف الأساسي</span><b>'+badge(db.phones.p1.connected?'connected':'disconnected')+'</b></div>'+
     '<div class="kv"><span>الهاتف الثاني</span><b>'+badge(db.phones.p2.connected?'connected':'disconnected')+'</b></div>'+
     '<div class="kv"><span>تحويل الرسائل / Forwarding</span><b>'+(db.phones.p1.forwarding?'مفعّل':'متوقف')+'</b></div>'+
    '</div>'+
    '<div class="panel"><h4>إشعارات النظام / System notifications</h4>'+
     notices.map(function(n){return '<div class="msg"><div class="body"><span>'+esc(n.t)+'</span></div><span class="when">'+ago(n.time)+'</span></div>'}).join('')+
    '</div>'+
   '</div>'+
  '</section>';
};

/* ---- 6.2 البطاقات ---- */
function cardHTML(c){
  return '<div><div class="cc '+(c.brand==='Mastercard'?'mastercard':'')+(c.enabled?'':' off')+'">'+
   '<div class="cc-nick">'+esc(c.nick)+'</div>'+
   '<div class="cc-top"><span>'+esc(c.bank)+'</span><span class="cc-brand">'+esc(c.brand)+'</span></div>'+
   '<div class="cc-chip"></div>'+
   '<div class="cc-num">•••• •••• •••• '+esc(c.last4)+'</div>'+
   '<div class="cc-row"><div><small>NAME</small>'+esc(c.holder)+'</div>'+
   '<div><small>EXP</small>'+esc(c.exp)+'</div><div><small>CURRENCY</small>'+esc(c.currency)+'</div></div>'+
   '</div>'+
   '<div class="card-actions">'+
    '<button class="btn small" data-act="card-toggle" data-id="'+c.id+'">'+(c.enabled?'تعطيل':'تفعيل')+'</button>'+
    '<button class="btn small" data-act="card-link" data-id="'+c.id+'">ربط مزود الدفع</button>'+
    '<button class="btn small danger" data-act="card-del" data-id="'+c.id+'">حذف</button>'+
   '</div>'+
   '<div class="kv"><span>حالة الربط / Provider link</span><b>'+(c.provider?(db.providers[c.provider].name+(c.linked?' · مربوط':' · بانتظار الربط')):'غير مربوط')+'</b></div>'+
   '</div>';
}
VIEWS.cards=function(){
  return '<div class="head-row"><div><h3>إدارة البطاقات البنكية / Card Manager</h3>'+
   '<p class="muted">'+db.cards.length+' بطاقة مسجلة · '+db.cards.filter(function(c){return c.enabled}).length+' مفعّلة داخل المنصة</p></div>'+
   '<button class="btn primary" data-act="card-new">+ إضافة بطاقة / Add card</button></div>'+
   '<div class="cards-grid">'+(db.cards.map(cardHTML).join('')||'<p class="muted">لا توجد بطاقات مسجّلة بعد.</p>')+'</div>';
};

/* ---- 6.3 DualConnect ---- */
function phoneHTML(key){
  var p=db.phones[key];
  return '<div class="panel"><div class="phone">'+
   '<div class="ptop"><b>'+esc(p.title)+'</b>'+badge(p.connected?'connected':'disconnected')+'</div>'+
   '<div class="kv"><span>رقم الشريحة</span><b>'+esc(p.number)+'</b></div>'+
   '<div class="kv"><span>الشبكة</span><b>'+esc(p.carrier)+'</b></div>'+
   '<div class="kv"><span>حالة الشريحة</span><b>'+esc(p.sim)+'</b></div>'+
   '<div class="kv"><span>آخر ظهور</span><b>'+ago(p.lastSeen)+'</b></div>'+
   '<div class="kv"><span>تحويل الرسائل إلى الموقع</span><b>'+(p.forwarding?'مفعّل ✔':'متوقف')+'</b></div>'+
   '<button class="btn small '+(p.connected?'danger':'primary')+'" data-act="dual-connect" data-id="'+key+'">'+
    (p.connected?'قطع الاتصال':'تسجيل الاتصال')+'</button>'+
  '</div></div>';
}
VIEWS.dual=function(){
  var msgs=db.messages.filter(function(m){return FILTERS.msg==='all'||m.phone===FILTERS.msg});
  var req=db.approvals[0];
  return (db.emergency?'<div class="panel" style="border-color:rgba(255,91,121,.5)"><h4 style="color:#ff8ea3">وضع الطوارئ مفعّل / Emergency mode</h4>'+
     '<p class="muted">يتم إرسال جميع إشعارات الرسائل فوراً وتلقائياً إلى الموقع. <button class="btn small danger" data-act="dual-emergency">إيقاف الطوارئ</button></p></div>':'')+
  '<div class="grid two">'+phoneHTML('p1')+phoneHTML('p2')+'</div>'+
  '<div class="panel"><h4>ربط شريحة جديدة واستقبال رسائلها / Link a SIM</h4>'+
   '<p class="muted" style="margin-bottom:10px">أدخل رقم الشريحة، ثم أرسل طلب الموافقة. عند وصول رسالة الموافقة اضغط «موافق» ليبدأ نقل الرسائل إلى الموقع.</p>'+
   '<div class="filters">'+
    '<input id="simInput" placeholder="+970 59 000 0000" style="max-width:240px">'+
    '<button class="btn primary" data-act="dual-request">إرسال طلب الموافقة</button>'+
    (req&&req.status==='waiting'?'<button class="btn gold" data-act="dual-simulate">محاكاة وصول رسالة الموافقة</button>':'')+
   '</div>'+
   (req?'<div class="kv" style="margin-top:12px"><span>الطلب '+req.id+' — الشريحة '+esc(req.number)+'</span><b>'+badge(req.status==='waiting'?'pending':'success')+'</b></div>':'')+
   (req&&req.status==='approved_msg'?
     '<div class="panel" style="margin-top:12px;background:#0a2130;border-color:#1d5a6b"><p style="font-size:12.5px">'+
     '📩 رسالة موافقة من الشريحة '+esc(req.number)+': «أتعهد بربط رسائل هذا الرقم بالموقع»</p>'+
     '<div class="filters" style="margin-top:10px"><button class="btn primary" data-act="dual-approve">موافق</button>'+
     '<button class="btn ghost" data-act="dual-reject">رفض</button></div></div>':'')+
  '</div>'+
  '<div class="grid two"><div class="panel"><h4>سجل الرسائل / Message log'+
   '<span class="filters"><button class="chip '+(FILTERS.msg==='all'?'on':'')+'" data-act="msg-filter" data-id="all">الكل</button>'+
   '<button class="chip '+(FILTERS.msg==='p1'?'on':'')+'" data-act="msg-filter" data-id="p1">الهاتف ١</button>'+
   '<button class="chip '+(FILTERS.msg==='p2'?'on':'')+'" data-act="msg-filter" data-id="p2">الهاتف ٢</button></span></h4>'+
   (msgs.length?msgs.map(function(m){
     return '<div class="msg"><span>'+ (m.phone==='p1'?'📱':'📲') +'</span><div class="body"><b style="font-size:11.5px">'+esc(m.from)+'</b>'+
     '<span>'+esc(m.text)+'</span><small>'+fDT(m.time)+'</small></div><span class="when">'+ago(m.time)+'</span></div>'}).join(''):'<p class="muted">لا رسائل.</p>')+
   '</div>'+
   '<div class="panel"><h4>سجل الأجهزة / Device registry</h4>'+
    '<table><thead><tr><th>الجهاز</th><th>النوع</th><th>الشريحة</th><th>الحالة</th><th>آخر ظهور</th></tr></thead><tbody>'+
    db.devices.map(function(d){return '<tr><td>'+esc(d.name)+'</td><td>'+esc(d.type)+'</td><td>'+esc(d.sim)+'</td><td>'+
      badge(d.status==='online'?'connected':'disconnected')+'</td><td>'+ago(d.lastSeen)+'</td></tr>'}).join('')+
    '</tbody></table>'+
    '<button class="btn small danger" style="margin-top:12px" data-act="dual-emergency">'+(db.emergency?'إيقاف':'تفعيل')+' وضع الطوارئ</button>'+
   '</div></div>';
};

/* ---- 6.4 الفواتير ---- */
VIEWS.invoices=function(){
  var list=db.invoices.filter(function(i){return FILTERS.inv==='all'||i.status===FILTERS.inv});
  var tabs=['all','draft','pending','paid','cancelled','refunded'];
  function invActions(i){
    return '<button class="btn small" data-act="inv-pdf" data-id="'+i.id+'">⬇ PDF</button> '+
     (i.status==='draft'?'<button class="btn small" data-act="inv-send" data-id="'+i.id+'">إرسال</button> ':'')+
     (i.status==='pending'?'<button class="btn small gold" data-act="inv-paid" data-id="'+i.id+'">تسجيل السداد</button> ':'')+
     (i.status==='pending'||i.status==='draft'?'<button class="btn small danger" data-act="inv-cancel" data-id="'+i.id+'">إلغاء</button>':'')+
     (i.status==='paid'?'<button class="btn small danger" data-act="inv-refund" data-id="'+i.id+'">استرداد</button>':'');
  }
  if(window.innerWidth<=760){
    return '<div class="head-row"><div><h3>مركز الفواتير / Invoice Center</h3>'+
     '<p class="muted">'+db.invoices.length+' فاتورة · إجمالي '+money(db.invoices.reduce(function(s,i){return s+toUSD(i.amount,i.currency)},0),'USD')+'</p></div>'+
     '<button class="btn primary" data-act="inv-new">+ فاتورة جديدة / New invoice</button></div>'+
    '<div class="filters">'+tabs.map(function(t){
      return '<button class="chip '+(FILTERS.inv===t?'on':'')+'" data-act="inv-filter" data-id="'+t+'">'+
        (t==='all'?'الكل / All':(ST_AR[t]+' · '+t))+'</button>'}).join('')+'</div>'+
    (list.length?list.map(function(i){
      return '<div class="panel" style="margin-bottom:12px">'+
       '<div style="display:flex;justify-content:space-between;gap:10px;align-items:center;margin-bottom:6px">'+
       '<b style="font-size:13.5px">'+i.id+'</b>'+badge(i.status)+'</div>'+
       '<div style="font-size:12.5px;margin-bottom:8px">'+esc(i.customerName)+'</div>'+
       '<div class="kv"><span>المبلغ / Amount</span><b>'+money(i.amount,i.currency)+'</b></div>'+
       '<div class="kv"><span>الاستحقاق / Due</span><b>'+fDate(i.due)+'</b></div>'+
       '<div class="filters" style="margin-top:10px">'+invActions(i)+'</div></div>';
    }).join(''):'<p class="muted">لا فواتير مطابقة.</p>');
  }
  return '<div class="head-row"><div><h3>مركز الفواتير / Invoice Center</h3>'+
   '<p class="muted">'+db.invoices.length+' فاتورة · إجمالي '+money(db.invoices.reduce(function(s,i){return s+toUSD(i.amount,i.currency)},0),'USD')+'</p></div>'+
   '<button class="btn primary" data-act="inv-new">+ فاتورة جديدة / New invoice</button></div>'+
  '<div class="filters">'+tabs.map(function(t){
    return '<button class="chip '+(FILTERS.inv===t?'on':'')+'" data-act="inv-filter" data-id="'+t+'">'+
      (t==='all'?'الكل / All':(ST_AR[t]+' · '+t))+'</button>'}).join('')+'</div>'+
  '<div class="panel"><table><thead><tr><th>الفاتورة</th><th>العميل</th><th>الوصف</th><th>المبلغ</th><th>الاستحقاق</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>'+
   (list.length?list.map(function(i){
     return '<tr><td><b>'+i.id+'</b></td><td>'+esc(i.customerName)+'</td><td class="muted">'+esc(i.desc)+'</td>'+
     '<td>'+money(i.amount,i.currency)+'</td><td>'+fDate(i.due)+'</td><td>'+badge(i.status)+'</td>'+
     '<td>'+invActions(i)+'</td></tr>'}).join(''):'<tr><td colspan="7" class="muted">لا فواتير مطابقة.</td></tr>')+
  '</tbody></table></div>';
};
function invoiceDoc(inv){
  return '<div class="doc"><div class="doc-head"><div><h1>GLOBALPAY</h1><p>Smart Financial Platform · GlobalPay Ltd.</p></div>'+
   '<div class="doc-meta"><b>'+inv.id+'</b><br>'+fDate(inv.createdAt)+'<br>'+esc(inv.status.toUpperCase())+'</div></div>'+
   '<div class="doc-cols"><div><small>العميل / Bill to</small><b>'+esc(inv.customerName)+'</b></div>'+
   '<div><small>تاريخ الاستحقاق / Due date</small><b>'+fDate(inv.due)+'</b></div>'+
   '<div><small>العملة / Currency</small><b>'+inv.currency+'</b></div></div>'+
   '<table class="doc-table"><thead><tr><th>الوصف / Description</th><th style="width:150px">المبلغ / Amount</th></tr></thead><tbody>'+
   '<tr><td>'+esc(inv.desc)+'</td><td>'+money(inv.amount,inv.currency)+'</td></tr>'+
   '<tr class="tot"><td>الإجمالي / Total</td><td>'+money(inv.amount,inv.currency)+'</td></tr></tbody></table>'+
   '<p class="doc-foot">فاتورة إلكترونية صادرة عن GlobalPay · التوقيع: '+esc(inv.sig||'—')+' · للاستفسار: billing@globalpay.app</p></div>';
}

/* ---- تنزيل الفاتورة كملف PDF حقيقي (بدون نافذة طباعة) ---- */
function b64ToBytes(b64){
  var bin=atob(b64),a=new Uint8Array(bin.length);
  for(var i=0;i<bin.length;i++)a[i]=bin.charCodeAt(i);
  return a;
}
function strBytes(s){
  var a=new Uint8Array(s.length);
  for(var i=0;i<s.length;i++)a[i]=s.charCodeAt(i)&255;
  return a;
}
function makeImagePDF(jpeg,imgW,imgH,pageW,pageH,title){
  var content='q '+pageW+' 0 0 '+pageH+' 0 0 cm /Im0 Do Q\n';
  var d={};
  d[1]='<< /Type /Catalog /Pages 2 0 R >>';
  d[2]='<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  d[3]='<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+pageW+' '+pageH+'] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>';
  d[4]='<< /Length '+content.length+' >>\nstream\n'+content+'endstream';
  d[5]='<< /Type /XObject /Subtype /Image /Width '+imgW+' /Height '+imgH+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpeg.length+' >>';
  d[6]='<< /Title ('+pdfEsc(title||'Invoice')+') /Producer (GlobalPay) >>';
  var parts=[],off={},pos=0,i;
  function push(b){parts.push(b);pos+=b.length}
  push(strBytes('%PDF-1.4\n'));
  for(i=1;i<=6;i++){
    off[i]=pos;
    if(i===5){
      push(strBytes(i+' 0 obj\n'+d[5]+'\nstream\n'));
      push(jpeg);
      push(strBytes('\nendstream\nendobj\n'));
    }else{
      push(strBytes(i+' 0 obj\n'+d[i]+'\nendobj\n'));
    }
  }
  var xref=pos;
  var xr='xref\n0 7\n0000000000 65535 f \n';
  for(i=1;i<=6;i++)xr+=('0000000000'+off[i]).slice(-10)+' 00000 n \n';
  xr+='trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n'+xref+'\n%%EOF';
  push(strBytes(xr));
  return new Blob(parts,{type:'application/pdf'});
}
function cvsFont(x,size,bold){x.font=(bold?'700 ':'400 ')+size+'px "Segoe UI",Tahoma,system-ui,sans-serif'}
function cvsWrap(x,t,maxW,size,bold){
  cvsFont(x,size,bold);
  var words=String(t||'').split(/\s+/),lines=[],cur='';
  words.forEach(function(w){
    var test=cur?cur+' '+w:w;
    if(x.measureText(test).width>maxW&&cur){lines.push(cur);cur=w}else cur=test;
  });
  if(cur)lines.push(cur);
  return lines.length?lines:[''];
}
function invoicePDF(inv){
  var S=2,W=595*S,H=842*S,M=48*S;
  var cv=document.createElement('canvas');cv.width=W;cv.height=H;
  var x=cv.getContext('2d');
  x.fillStyle='#ffffff';x.fillRect(0,0,W,H);
  x.textBaseline='alphabetic';
  /* الترويسة */
  x.fillStyle='#0a1b33';x.fillRect(0,0,W,132*S);
  cvsFont(x,34*S,1);x.fillStyle='#ffffff';x.textAlign='left';x.direction='ltr';
  x.fillText('GLOBALPAY',M,56*S);
  cvsFont(x,12.5*S,0);x.fillStyle='#93a7c4';
  x.fillText('Smart Financial Platform · GlobalPay Ltd.',M,78*S);
  x.textAlign='right';
  cvsFont(x,24*S,1);x.fillStyle='#ffffff';x.fillText(inv.id,W-M,52*S);
  cvsFont(x,11.5*S,0);x.fillStyle='#f4bb45';
  x.fillText('INVOICE · '+String(inv.status||'').toUpperCase(),W-M,76*S);
  /* بيانات الفاتورة */
  var y=172*S;
  x.textAlign='right';x.direction='rtl';
  cvsFont(x,12*S,1);x.fillStyle='#64748b';
  x.fillText('فاتورة إلى / Bill to',W-M,y);
  y+=26*S;
  cvsFont(x,17*S,1);x.fillStyle='#0f2138';
  var nameLines=cvsWrap(x,inv.customerName,W-M*2-160*S,17*S,1);
  nameLines.forEach(function(l){x.fillText(l,W-M,y);y+=24*S});
  y+=18*S;
  var cy=y;
  function meta(lbl,val,px,align,rtl){
    x.textAlign=align||'right';x.direction=rtl===false?'ltr':'rtl';
    cvsFont(x,10.5*S,0);x.fillStyle='#64748b';x.fillText(lbl,px,cy);
    cvsFont(x,13*S,1);x.fillStyle='#0f2138';x.fillText(val,px,cy+20*S);
  }
  meta('تاريخ الاستحقاق / Due date',fDate(inv.due),W-M,'right');
  meta('تاريخ الإصدار / Issued',fDate(inv.createdAt),W-250*S,'right');
  meta('العملة / Currency',inv.currency,M,'left',false);
  /* جدول البنود */
  var ty=cy+64*S;
  x.fillStyle='#0a1b33';x.fillRect(M,ty,W-M*2,34*S);
  x.direction='rtl';x.textAlign='right';cvsFont(x,11.5*S,1);x.fillStyle='#ffffff';
  x.fillText('الوصف / Description',W-M-14*S,ty+22*S);
  x.direction='ltr';x.textAlign='left';
  x.fillText('المبلغ / Amount',M+14*S,ty+22*S);
  var descLines=cvsWrap(x,inv.desc,W-M*2-160*S,12.5*S,0);
  var rowH=Math.max(56*S,descLines.length*20*S+30*S);
  x.strokeStyle='#dbe3ef';x.lineWidth=1.5*S;
  x.strokeRect(M,ty,W-M*2,34*S+rowH);
  x.direction='rtl';x.textAlign='right';cvsFont(x,12.5*S,0);x.fillStyle='#0f2138';
  var dy=ty+34*S+24*S;
  descLines.forEach(function(l){x.fillText(l,W-M-14*S,dy);dy+=20*S});
  x.direction='ltr';x.textAlign='left';cvsFont(x,13*S,1);
  x.fillText(money(inv.amount,inv.currency),M+14*S,ty+34*S+24*S);
  /* الإجمالي */
  var totY=ty+34*S+rowH;
  x.fillStyle='#eef3fa';x.fillRect(M,totY,W-M*2,38*S);
  x.direction='rtl';x.textAlign='right';cvsFont(x,13*S,1);x.fillStyle='#0a1b33';
  x.fillText('الإجمالي / Total',W-M-14*S,totY+25*S);
  x.direction='ltr';x.textAlign='left';cvsFont(x,15*S,1);
  x.fillText(money(inv.amount,inv.currency),M+14*S,totY+26*S);
  /* التذييل */
  var fy=totY+70*S;
  x.textAlign='center';x.direction='rtl';cvsFont(x,11.5*S,0);x.fillStyle='#64748b';
  x.fillText('شكراً لتعاملكم معنا — Thank you for your business',W/2,fy);
  x.strokeStyle='#dbe3ef';x.lineWidth=1.5*S;
  x.beginPath();x.moveTo(M,H-70*S);x.lineTo(W-M,H-70*S);x.stroke();
  x.textAlign='left';x.direction='ltr';cvsFont(x,9.5*S,0);x.fillStyle='#8794a8';
  x.fillText('GlobalPay Ltd. · billing@globalpay.app',M,H-46*S);
  x.textAlign='right';
  x.fillText('Signature: '+(inv.sig||'—'),W-M,H-46*S);
  var jpg=b64ToBytes(cv.toDataURL('image/jpeg',0.94).split(',')[1]);
  tsSavePDF(makeImagePDF(jpg,cv.width,cv.height,595,842,'Invoice '+inv.id),
    'invoice_'+inv.id+'_'+tsPDFStamp()+'.pdf');
}

/* ---- 6.5 مزودو الدفع ---- */
VIEWS.providers=function(){
  var keys=Object.keys(db.providers);
  return '<div class="head-row"><div><h3>المحافظ ومنصات الدفع / Payment providers</h3>'+
   '<p class="muted">كل مزود يُربط بحسابك الرسمي ومفاتيحه تُحفظ على السيرفر كأسرار. لا يتم أي اتصال قبل إضافة المفاتيح.</p></div></div>'+
  '<div class="panel"><h4>محفظة المنصة / Platform wallet</h4>'+
   '<div style="display:flex;gap:20px;align-items:center;flex-wrap:wrap">'+
   '<div><span class="muted">الرصيد المتاح / Available</span><div style="font-size:26px;color:var(--gold);font-weight:800">'+money(db.wallet.balance,'USD')+'</div></div>'+
   '<div class="muted" style="font-size:11.5px;max-width:420px">تُستقبل الأموال من كل خيارات قسم الماكينة (بطاقة، إدخال يدوي، فاتورة، محفظة)، ومنها تُحوَّل إلى المحافظ الإلكترونية والمنصات.</div>'+
   '<button class="btn gold" data-act="wal-transfer" style="margin-inline-start:auto">تحويل إلى محفظة/منصة / Transfer out</button></div></div>'+
  '<div class="cards-grid">'+keys.map(function(k){
    var p=db.providers[k];
    return '<div class="panel"><h4>'+esc(p.name)+' '+badge(p.status)+'</h4>'+
     '<p class="muted" style="margin-bottom:10px">'+esc(p.kind)+' · عملات: '+p.cur.join(' ')+'</p>'+
     '<div class="kv"><span>المفتاح / API key</span><b>'+(p.key?'••••••'+p.key.slice(-4):'غير مُدخل')+'</b></div>'+
     '<div class="filters" style="margin-top:10px">'+
     '<button class="btn small primary" data-act="prov-connect" data-id="'+k+'">'+(p.key?'تحديث المفتاح':'ربط المزود')+'</button>'+
     (p.status==='connected'?'<button class="btn small" data-act="prov-test" data-id="'+k+'">اختبار الاتصال</button>'+
       '<button class="btn small danger" data-act="prov-disc" data-id="'+k+'">فصل</button>':'')+
     '</div></div>'}).join('')+'</div>';
};

/* ---- 6.6 المعاملات ---- */
VIEWS.transactions=function(){
  var q=FILTERS.txq.toLowerCase();
  var list=db.txs.filter(function(t){
    if(FILTERS.txstatus!=='all'&&t.status!==FILTERS.txstatus)return false;
    if(FILTERS.txprov!=='all'&&t.provider!==FILTERS.txprov)return false;
    if(!q)return true;
    return (t.id+' '+t.customer+' '+t.method+' '+t.invoice).toLowerCase().indexOf(q)>-1;
  });
  var sts=['all','success','pending','failed','refunded'];
  var provs=['all'].concat(Object.keys(db.providers)).concat(['wallet']);
  return '<div class="head-row"><div><h3>المعاملات المالية / Transactions</h3>'+
   '<p class="muted">'+list.length+' من '+db.txs.length+' معاملة</p></div>'+
   '<button class="btn" data-act="tx-export">⬇ تصدير CSV</button></div>'+
  '<div class="filters">'+
   '<input data-filter="txq" value="'+esc(FILTERS.txq)+'" placeholder="بحث / Search ID, customer, method…" style="max-width:280px">'+
   '<select data-filter="txstatus" style="max-width:170px">'+sts.map(function(s){
     return '<option value="'+s+'" '+(FILTERS.txstatus===s?'selected':'')+'>'+(s==='all'?'كل الحالات / All':ST_AR[s])+'</option>'}).join('')+'</select>'+
   '<select data-filter="txprov" style="max-width:180px">'+provs.map(function(p){
     return '<option value="'+p+'" '+(FILTERS.txprov===p?'selected':'')+'>'+(p==='all'?'كل المزودين / All providers':p)+'</option>'}).join('')+'</select>'+
  '</div>'+
  '<div class="panel"><table><thead><tr><th>Transaction ID</th><th>Customer</th><th>Provider</th><th>Amount</th><th>Currency</th><th>Date</th><th>Status</th><th>Invoice</th></tr></thead><tbody>'+
   (list.length?list.map(function(t){
     return '<tr><td><b>'+t.id+'</b><br><small class="muted">'+esc(t.method)+'</small></td><td>'+esc(t.customer)+'</td>'+
     '<td>'+esc((db.providers[t.provider]?db.providers[t.provider].name:t.provider))+'</td>'+
     '<td>'+Number(t.amount).toFixed(2)+'</td><td>'+t.currency+'</td><td>'+fDT(t.date)+'</td>'+
     '<td>'+badge(t.status)+'</td><td>'+(t.invoice||'—')+'</td></tr>'}).join(''):'<tr><td colspan="8" class="muted">لا نتائج.</td></tr>')+
  '</tbody></table></div>';
};

/* ---- 6.7 التقارير ---- */
VIEWS.reports=function(){
  var ok=db.txs.filter(function(t){return t.status==='success'});
  var total=db.txs.length;
  var rate=total?Math.round(ok.length/total*100):0;
  var byProv={};
  db.txs.forEach(function(t){byProv[t.provider]=(byProv[t.provider]||0)+toUSD(t.amount,t.currency)});
  var maxP=Math.max.apply(null,Object.keys(byProv).map(function(k){return byProv[k]}).concat([1]));
  var months=[];
  for(var i=5;i>=0;i--){var dd=new Date();dd.setDate(1);dd.setMonth(dd.getMonth()-i);
    months.push({key:dd.getFullYear()+'-'+dd.getMonth(),label:dd.toLocaleDateString('en-GB',{month:'short'}),v:0})}
  ok.forEach(function(t){var dd=new Date(t.date);var k=dd.getFullYear()+'-'+dd.getMonth();
    months.forEach(function(m){if(m.key===k)m.v+=toUSD(t.amount,t.currency)})});
  var maxM=Math.max.apply(null,months.map(function(m){return m.v}).concat([1]));
  return '<div class="grid kpis">'+
   '<div class="kpi"><span>نسبة نجاح المعاملات</span><strong>'+rate+'%</strong><em>'+ok.length+'/'+total+'</em></div>'+
   '<div class="kpi gold"><span>إجمالي المحصّل</span><strong>'+money(ok.reduce(function(s,t){return s+toUSD(t.amount,t.currency)},0),'USD')+'</strong><em>USD مُكافئ</em></div>'+
   '<div class="kpi green"><span>رصيد المحفظة</span><strong>'+money(db.wallet.balance,'USD')+'</strong><em>قابل للتحويل</em></div></div>'+
  '<div class="grid two"><div class="panel"><h4>الإيرادات حسب المزود / Revenue by provider</h4>'+
   Object.keys(byProv).sort(function(a,b){return byProv[b]-byProv[a]}).map(function(k){
     return '<div class="bar-row"><div class="lb"><span>'+esc(db.providers[k]?db.providers[k].name:k)+'</span><b>'+money(byProv[k],'USD')+'</b></div>'+
     '<div class="bar"><i style="width:'+Math.max(3,byProv[k]/maxP*100)+'%"></i></div></div>'}).join('')+
   '</div><div class="panel"><h4>الأداء الشهري / Monthly volume</h4>'+
   months.map(function(m){
     return '<div class="bar-row"><div class="lb"><span>'+m.label+'</span><b>'+money(m.v,'USD')+'</b></div>'+
     '<div class="bar"><i style="width:'+Math.max(3,m.v/maxM*100)+'%"></i></div></div>'}).join('')+
   '</div></div>'+
  '<div class="panel"><h4>التوقيع والتحقق الرسمي / Signature verification</h4>'+
   '<table><thead><tr><th>المعاملة</th><th>المرجع</th><th>التوقيع</th><th>التحقق</th></tr></thead><tbody>'+
   db.txs.slice(0,5).map(function(t){
     return '<tr><td>'+t.id+'</td><td>'+esc(t.ref)+'</td><td class="muted">'+esc(t.sig)+'</td><td>'+badge('success')+'</td></tr>'}).join('')+
   '</tbody></table></div>';
};

/* ---- 6.8 العملاء ---- */
VIEWS.customers=function(){
  return '<div class="head-row"><div><h3>العملاء / Customers</h3><p class="muted">'+db.customers.length+' عميل</p></div>'+
   '<button class="btn primary" data-act="cust-new">+ عميل جديد</button></div>'+
  '<div class="panel"><table><thead><tr><th>الرقم</th><th>الاسم</th><th>البريد</th><th>الهاتف</th><th>الدولة</th><th>الفواتير</th><th>إجمالي المدفوع</th></tr></thead><tbody>'+
   db.customers.map(function(c){
     var invs=db.invoices.filter(function(i){return i.customerId===c.id});
     var paid=invs.filter(function(i){return i.status==='paid'}).reduce(function(s,i){return s+toUSD(i.amount,i.currency)},0);
     return '<tr><td>'+c.id+'</td><td>'+esc(c.name)+'</td><td>'+esc(c.email)+'</td><td>'+esc(c.phone)+'</td>'+
     '<td>'+esc(c.country)+'</td><td>'+invs.length+'</td><td>'+money(paid,'USD')+'</td></tr>'}).join('')+
  '</tbody></table></div>';
};

/* ---- 6.9 الإعدادات ---- */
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
var POS={
  state:null,
  devices:[
    {id:'pos',name:'POS Terminal',ar:'ماكينة دفع كبيرة'},
    {id:'mini',name:'Mini POS',ar:'ماكينة دفع صغيرة'},
    {id:'atm',name:'ATM Interface',ar:'صراف آلي'},
    {id:'kiosk',name:'Self-Service Kiosk',ar:'كشك خدمة ذاتية'}
  ],
  init:function(){
    if(!this.state)this.state=this.blank('pos');
    this.paint();
  },
  blank:function(dev){
    return {device:dev,step:dev==='atm'?'atm-card':'menu',buf:'',amount:0,card:null,
      manual:{number:'',exp:'',cvv:''},field:'number',pin:'',result:null,online:true,sel:null};
  },
  setDevice:function(dev){this.state=this.blank(dev);this.paint()},
  paint:function(){
    var host=$('#terminalHost');if(!host)return;
    host.innerHTML=this.html();
  },
  devName:function(){var d=null;this.devices.forEach(function(x){if(x.id===POS.state.device)d=x});return d?d.name:'POS'},
  html:function(){
    var s=this.state;
    return '<div class="terminal"><div class="t-head"><span class="t-brand" style="letter-spacing:2px;color:#c8d6ea">GLOBALPAY</span>'+
     '<span class="t-conn '+(s.online?'on':'')+'"></span><small>'+esc(db.settings.terminalId)+' · '+this.devName()+'</small></div>'+
     '<div class="t-screen" id="tScreen">'+this.screen()+'</div>'+
     '<div class="t-keys">'+[1,2,3,4,5,6,7,8,9].map(function(n){
       return '<button data-act="pos-key" data-id="'+n+'">'+n+'</button>'}).join('')+
      '<button data-act="pos-key" data-id="C">C</button>'+
      '<button data-act="pos-key" data-id="0">0</button>'+
      '<button data-act="pos-key" data-id="OK" class="ok">↵</button></div>'+
     '<div class="t-fn"><button data-act="pos-back">↩ رجوع</button>'+
      '<button data-act="pos-cancel" class="danger">✕ إلغاء</button>'+
      '<button data-act="pos-receipt">⬇ إيصال PDF</button></div>'+
     '<div class="t-slot"></div></div>';
  },
  screen:function(){
    var s=this.state;
    var head='<div class="scr-head"><b>GLOBALPAY</b><span>'+esc(this.devName())+'</span></div>';
    if(s.step==='menu'){
      var opts=[['1','Physical Card','بطاقة فعلية'],['2','Manual Entry','إدخال يدوي'],
        ['3','Invoice Payment','دفع فاتورة'],['4','Wallet Payment','دفع من المحفظة'],
        ['5','Transaction History','سجل العمليات'],['6','Settings','إعدادات الماكينة']];
      return head+opts.map(function(o,i){
        return '<button class="opt" data-act="pos-opt" data-id="'+i+'"><b>'+o[0]+'</b> '+o[1]+'<em>'+o[2]+'</em></button>'}).join('');
    }
    if(s.step==='atm-card'){
      return head+'<p style="color:#7fc9c4;margin-bottom:8px">أدخل البطاقة / Insert card</p>'+
        db.cards.filter(function(c){return c.enabled}).map(function(c,i){
          return '<button class="opt" data-act="pos-select" data-id="'+c.id+'">💳 ••••'+c.last4+'<em>'+esc(c.nick)+'</em></button>'}).join('')+
        (db.cards.filter(function(c){return c.enabled}).length?'':'<p>لا بطاقات مفعّلة — أضف بطاقة من قسم البطاقات.</p>');
    }
    if(s.step==='pin'){
      return head+'<p style="text-align:center;color:#7fc9c4">أدخل الرقم السري / PIN</p>'+
        '<div class="big-amt">'+'•'.repeat(s.pin.length)+'</div>'+
        '<p style="text-align:center;font-size:9.5px;color:#4f8f92">4 أرقام ثم ↵</p>';
    }
    if(s.step==='atm-menu'){
      return head+'<div class="scr-line"><span>الرصيد</span><span>'+money(db.sim.balance,'USD')+'</span></div>'+
        '<button class="opt" data-act="pos-opt" data-id="b1" style="margin-top:10px"><b>1</b> Balance Inquiry<em>الاستعلام</em></button>'+
        '<button class="opt" data-act="pos-opt" data-id="b2"><b>2</b> Cash Withdrawal<em>سحب</em></button>'+
        '<button class="opt" data-act="pos-opt" data-id="b3"><b>3</b> Cash Deposit<em>إيداع</em></button>'+
        '<button class="opt" data-act="pos-opt" data-id="b4"><b>4</b> Mini Statement<em>كشف مصغّر</em></button>';
    }
    if(s.step==='amount'||s.step==='atm-amount'){
      var curAmt=(s.method==='invoice'&&s.invoice)?s.invoice.currency:db.settings.currency;
      return head+'<p style="text-align:center;color:#7fc9c4">'+(s.step==='amount'?'أدخل المبلغ / Enter amount':'المبلغ / Amount')+'</p>'+
        '<div class="big-amt">'+money(s.amount||0,curAmt)+'</div>'+
        '<p style="text-align:center;font-size:9.5px;color:#4f8f92">اكتب المبلغ ثم اضغط ↵</p>';
    }
    if(s.step==='select-card'){
      return head+'<p style="color:#7fc9c4">اختر البطاقة / Select card</p>'+
        db.cards.filter(function(c){return c.enabled}).map(function(c){
          return '<button class="opt" data-act="pos-select" data-id="'+c.id+'">💳 ••••'+c.last4+' · '+esc(c.brand)+'<em>'+esc(c.currency)+'</em></button>'}).join('');
    }
    if(s.step==='manual'){
      var m=s.manual;
      var lbl={number:'رقم البطاقة / Card number',exp:'الانتهاء MMYY',cvv:'CVV'}[s.field];
      var val=s.field==='number'?m.number.replace(/(.{4})/g,'$1 '):s.field==='exp'?(m.exp?m.exp.slice(0,2)+'/'+m.exp.slice(2):''):(m.cvv.replace(/./g,'•'));
      return head+'<p style="color:#7fc9c4;font-size:10px">'+lbl+'</p>'+
        '<div class="big-amt" style="font-size:22px">'+(val||'—')+'</div>'+
        '<div class="scr-line"><span>العلامة</span><span>'+brandOf(m.number)+'</span></div>'+
        '<div class="scr-line"><span>التحقق (Luhn)</span><span class="'+(luhn(m.number)?'scr-ok':'scr-bad')+'">'+(luhn(m.number)?'صالح':'غير مكتمل')+'</span></div>'+
        '<p style="text-align:center;font-size:9.5px;color:#4f8f92;margin-top:8px">↵ للحقل التالي</p>';
    }
    if(s.step==='invoice'){
      var pend=db.invoices.filter(function(i){return i.status==='pending'});
      return head+'<p style="color:#7fc9c4">اختر الفاتورة / Pick invoice</p>'+
        (pend.length?pend.map(function(i){
          return '<button class="opt" data-act="pos-invoice" data-id="'+i.id+'">'+i.id+' · '+money(i.amount,i.currency)+'<em>'+esc(i.customerName.slice(0,14))+'</em></button>'}).join(''):
          '<p>لا فواتير معلّقة.</p>');
    }
    if(s.step==='wallet'){
      return head+'<p style="text-align:center;color:#7fc9c4">رصيد المحفظة</p>'+
        '<div class="big-amt" style="font-size:22px">'+money(db.sim.balance,'USD')+'</div>'+
        '<p style="text-align:center">أدخل المبلغ ثم ↵</p>'+
        '<div class="scr-line"><span>المبلغ</span><span>'+money(s.amount||0,db.settings.currency)+'</span></div>';
    }
    if(s.step==='history'){
      var h=db.simTx.slice(0,6);
      return head+h.map(function(t){
        return '<div class="scr-line"><span>'+t.id+' · '+esc(String(t.method).slice(0,16))+'</span><span>'+money(t.amount,t.currency)+'</span></div>'}).join('')+
        '<p style="margin-top:10px;color:#4f8f92;font-size:9.5px">↩ رجوع للقائمة</p>';
    }
    if(s.step==='settings'){
      return head+'<div class="scr-line"><span>Terminal ID</span><span>'+esc(db.settings.terminalId)+'</span></div>'+
        '<div class="scr-line"><span>Merchant</span><span>'+esc(db.settings.merchant)+'</span></div>'+
        '<div class="scr-line"><span>Currency</span><span>'+db.settings.currency+'</span></div>'+
        '<div class="scr-line"><span>Receipts</span><span>'+(db.settings.receipts?'ON':'OFF')+'</span></div>'+
        '<div class="scr-line"><span>Connection</span><span class="scr-ok">ONLINE</span></div>'+
        '<button class="opt" style="margin-top:10px" data-act="pos-settoggle">تبديل طباعة الإيصال</button>';
    }
    if(s.step==='processing'){
      return head+'<div class="spin"></div><p style="text-align:center">جارٍ تنفيذ العملية…</p>'+
        '<p style="text-align:center;font-size:9.5px;color:#4f8f92">الاتصال بمزود الدفع / contacting provider</p>';
    }
    if(s.step==='result'){
      var r=s.result;
      return head+'<div style="text-align:center;margin-top:8px;font-size:26px" class="'+(r.ok?'scr-ok':'scr-bad')+'">'+
        (r.ok?'✔ APPROVED':'✕ DECLINED')+'</div>'+
        '<div class="big-amt" style="font-size:24px">'+money(r.amount,r.currency)+'</div>'+
        '<div class="scr-line"><span>الطريقة / Method</span><span>'+esc(r.method)+'</span></div>'+
        '<div class="scr-line"><span>المرجع / Ref</span><span>'+esc(r.ref)+'</span></div>'+
        '<div class="scr-line"><span>التوقيع / Sig</span><span>'+esc(r.sig)+'</span></div>'+
        '<div class="scr-line"><span>الحالة</span><span>'+esc(r.msg)+'</span></div>'+
        '<button class="opt" style="margin-top:10px" data-act="pos-new">عملية جديدة / New transaction</button>';
    }
    return head+'<p>—</p>';
  },
  press:function(k){
    var s=this.state;
    if(s.step==='processing'||s.step==='result')return;
    if(s.step==='menu'){
      if(k>='1'&&k<='6'){this.opt(['card','manual','invoice','wallet','history','settings'][+k-1])}
      return;
    }
    if(k==='C'){this.clearField();return}
    if(k==='OK'){this.enter();return}
    if(s.step==='amount'||s.step==='atm-amount'||s.step==='wallet'){
      s.buf=(s.buf+k).slice(0,9);s.amount=parseFloat(s.buf||'0');this.paint();return;
    }
    if(s.step==='manual'){
      var f=s.field;
      if(f==='number'){if(s.manual.number.length<16){s.manual.number+=k}}
      else if(f==='exp'){if(s.manual.exp.length<4){s.manual.exp+=k}}
      else {if(s.manual.cvv.length<3){s.manual.cvv+=k}}
      this.paint();return;
    }
    if(s.step==='pin'){
      if(s.pin.length<4)s.pin+=k;
      this.paint();return;
    }
  },
  clearField:function(){
    var s=this.state;
    if(s.step==='amount'||s.step==='atm-amount'){s.buf='';s.amount=0}
    else if(s.step==='manual'){
      if(s.field==='number')s.manual.number=s.manual.number.slice(0,-1);
      else if(s.field==='exp')s.manual.exp=s.manual.exp.slice(0,-1);
      else s.manual.cvv=s.manual.cvv.slice(0,-1);
    }else if(s.step==='pin'){s.pin=s.pin.slice(0,-1)}
    this.paint();
  },
  enter:function(){
    var s=this.state;
    if(s.step==='amount'){ this.nextAfterAmount(); return }
    if(s.step==='wallet'){ if(!(s.amount>0)){toast('أدخل مبلغاً صحيحاً','bad');return} this.process('wallet',null); return }
    if(s.step==='atm-amount'){ this.atmGo(); return }
    if(s.step==='manual'){
      if(s.field==='number'){ if(s.manual.number.length<13){toast('رقم البطاقة غير مكتمل','bad');return}
        if(!luhn(s.manual.number)){toast('رقم البطاقة غير صالح (Luhn)','bad');return}
        s.field='exp';this.paint();return }
      if(s.field==='exp'){ if(s.manual.exp.length<4){toast('أدخل MMYY','bad');return}
        s.field='cvv';this.paint();return }
      this.confirmManual();return;
    }
    if(s.step==='pin'){
      if(s.pin.length<4){toast('أدخل 4 أرقام','bad');return}
      s.step='atm-menu';this.paint();return;
    }
  },
  nextAfterAmount:function(){
    var s=this.state;
    if(!(s.amount>0)){toast('أدخل مبلغاً صحيحاً','bad');return}
    if(s.method==='wallet'){this.process('wallet',null);return}
    if(s.method==='invoice'){this.process('invoice',null);return}
    if(s.method==='manual'){this.process('manual',{ok:true,brand:brandOf(s.manual.number),last4:s.manual.number.slice(-4)});return}
    if(s.cardSaved){this.process('card',{ok:true,brand:s.cardSaved.brand,last4:s.cardSaved.last4});return}
    s.manual={number:'',exp:'',cvv:''};s.field='number';s.step='manual';this.paint();
  },
  opt:function(k){
    var s=this.state;
    if(k==='card'){s.method='card';s.cardSaved=null;s.step='select-card';this.paint();return}
    if(k==='manual'){s.method='manual';s.cardSaved=null;s.manual={number:'',exp:'',cvv:''};s.field='number';s.step='manual';this.paint();return}
    if(k==='invoice'){s.method='invoice';s.step='invoice';this.paint();return}
    if(k==='wallet'){s.method='wallet';s.buf='';s.amount=0;s.step='wallet';this.paint();return}
    if(k==='history'){s.step='history';this.paint();return}
    if(k==='settings'){s.step='settings';this.paint();return}
    if(k==='b1'){s.step='atm-menu';toast('الرصيد الحالي: '+money(db.sim.balance,'USD'));return}
    if(k==='b2'){s.atmAction='withdraw';s.buf='';s.amount=0;s.step='atm-amount';this.paint();return}
    if(k==='b3'){s.atmAction='deposit';s.buf='';s.amount=0;s.step='atm-amount';this.paint();return}
    if(k==='b4'){s.step='history';this.paint();return}
  },
  selectCard:function(id){
    var c=null;db.cards.forEach(function(x){if(x.id===id)c=x});
    var s=this.state;
    if(!c)return;
    if(s.device==='atm'){s.sel=c;s.pin='';s.step='pin';this.paint();return}
    s.cardSaved=c;s.method='card';s.buf='';s.amount=0;s.step='amount';this.paint();
  },
  confirmManual:function(){
    var s=this.state;
    if(s.manual.cvv.length<3){toast('أدخل CVV','bad');return}
    s.step='amount';s.buf='';s.amount=0;this.paint();
  },
  atmGo:function(){
    var s=this.state;
    if(s.atmAction==='withdraw'){
      if(s.amount<=0){toast('أدخل مبلغاً','bad');return}
      if(s.amount>db.sim.balance){toast('الرصيد غير كافٍ','bad');return}
      db.sim.balance-=s.amount;
      this.finish({ok:true,amount:s.amount,currency:db.settings.currency,method:'ATM — سحب نقدي',ref:uid('ATM'),msg:'تم صرف النقد'});
    }else{
      if(s.amount<=0){toast('أدخل مبلغاً','bad');return}
      db.sim.balance+=s.amount;
      this.finish({ok:true,amount:s.amount,currency:db.settings.currency,method:'ATM — إيداع نقدي',ref:uid('ATM'),msg:'تم الإيداع'});
    }
  },
  process:function(kind,card){
    var s=this.state;
    s.step='processing';this.paint();
    setTimeout(function(){
      var cur=(kind==='invoice'&&s.invoice)?s.invoice.currency:db.settings.currency;
      var amt=s.amount;
      var ok=true,msg='تمت الموافقة';
      if(kind==='wallet'){
        if(amt>db.sim.balance){ok=false;msg='رصيد المحفظة غير كافٍ'}
        else db.sim.balance-=amt;
      }
      if(kind==='invoice'&&s.invoice){
        if(s.invoice.status!=='pending'){ok=false;msg='الفاتورة غير معلّقة'}
        else{db.sim.balance+=toUSD(amt,s.invoice.currency);}
      }
      if(kind==='card'||kind==='manual'){
        if(!card||!card.ok){ok=false;msg='رفض من المُصدر'}
        else db.sim.balance+=amt;
      }
      POS.finish({ok:ok,amount:amt,currency:cur,method:
        (kind==='wallet'?'محفظة المنصة / Platform wallet':
         kind==='invoice'?'دفع فاتورة / Invoice '+(s.invoice?s.invoice.id:''):
         (card&&card.brand)?card.brand+' ••••'+(card.last4||''):'بطاقة / Card'),
        ref:uid('GP'),msg:msg,customer:(s.invoice?s.invoice.customerName:'عميل نقدي / Walk-in customer'),
        provider:(kind==='wallet'?'wallet':(kind==='invoice'?'visa':'visa')),invoice:s.invoice?s.invoice.id:''});
    },1400);
  },
  finish:function(r){
    var tx={id:uid('TX'),customer:r.customer||'عميل نقدي / Walk-in customer',provider:r.provider||'visa',
      amount:r.amount,currency:r.currency,date:nowISO(),status:r.ok?'success':'failed',
      invoice:r.invoice||'',method:r.method,device:POS.devName(),ref:r.ref,
      sig:'SIG-'+Math.random().toString(36).slice(2,8).toUpperCase()};
    db.simTx.unshift(tx);
    audit((r.ok?'عملية ناجحة عبر الماكينة ':'عملية مرفوضة عبر الماكينة ')+tx.id+' — '+money(tx.amount,tx.currency));
    save();
    POS.state.result={ok:r.ok,amount:r.amount,currency:r.currency,method:r.method,ref:r.ref,sig:tx.sig,msg:r.msg};
    POS.state.step='result';
    POS.paint();
  },
  back:function(){
    var s=this.state;
    if(s.step==='result'){this.state=this.blank(s.device);this.paint();return}
    if(s.step==='manual'&&s.field!=='number'){
      s.field=s.field==='cvv'?'exp':'number';this.paint();return;
    }
    if(s.step==='atm-menu'){s.step='pin';s.pin='';this.paint();return}
    if(s.step==='processing')return;
    this.state=this.blank(s.device);this.paint();
  },
  cancel:function(){
    this.state=this.blank(this.state.device);
    this.paint();toast('تم إلغاء العملية / Transaction cancelled','bad');
  },
  receipt:function(){
    var r=this.state.result;
    if(!r){toast('لا توجد عملية لتنزيل إيصالها','bad');return}
    var st=r.ok?'APPROVED':'DECLINED';
    thermalPDF({
      header:'GLOBALPAY',
      sub:'SMART POS - PAYMENT RECEIPT',
      rows:[['TERMINAL',db.settings.terminalId],['MERCHANT',db.settings.merchant],
            ['DATE',fDT(nowISO())],['REF',r.ref],['METHOD',pdfSafe(r.method)],['STATUS',st]],
      big:[['AMOUNT',pdfMoney(r.amount,r.currency)]],
      footer:[st,'CARDHOLDER COPY','THANK YOU']
    },'pos_receipt_'+tsPDFStamp()+'.pdf');
  }
};
function luhn(n){
  if(!n||n.length<13)return false;
  var ref='0',e=0,digits=n.split('').reverse();
  for(var i=0;i<digits.length;i++){if(i%2===1){var d=+digits[i]*2;if(d>9)d-=9;e+=d}else e+=+digits[i]}
  return e%10===0;
}
function brandOf(n){
  if(/^4/.test(n))return 'Visa';
  if(/^5[1-5]/.test(n))return 'Mastercard';
  return 'Unknown';
}
VIEWS.pos=function(){
  if(!POS.state)POS.state=POS.blank('pos');
  return '<div class="head-row"><div><h3>ماكينة الدفع والصراف / Smart POS &amp; ATM</h3>'+
   '<p class="muted">محاكاة تدريبية كاملة: شاشة، لوحة أرقام، منطقة بطاقة، ومؤشر اتصال. العمليات هنا لا تمسّ الأرصدة الحقيقية ولا تظهر في سجل المعاملات.</p></div>'+
   '<a class="btn" href="#transactions">سجل المعاملات</a></div>'+
  '<div class="pos-wrap"><div><div class="devices">'+POS.devices.map(function(d){
    return '<button class="device-card '+(POS.state&&POS.state.device===d.id?'on':'')+'" data-act="pos-device" data-id="'+d.id+'">'+
      '<b>'+d.name+'</b><span>'+d.ar+'</span></button>'}).join('')+'</div>'+
   '<div class="panel" style="margin-top:14px"><h4>الوضع الحالي / Current mode</h4>'+
    '<p class="muted">'+esc((POS.state&&POS.state.device==='atm')?
      'ATM Interface: أدخل بطاقة ← PIN ← الاستعلام/السحب/الإيداع.':
      'POS: المبلغ ← إدخال البطاقة ← المعالجة ← الموافقة ← الإيصال.')+'</p>'+
    '<div class="kv"><span>رصيد المحاكاة</span><b>'+money(db.sim.balance,'USD')+'</b></div>'+
    '<div class="kv"><span>عملة الجهاز</span><b>'+db.settings.currency+'</b></div></div>'+
  '</div><div id="terminalHost"></div></div>';
};
AFTER.pos=function(){POS.init()};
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

var FORMS={
  card:act(async function(f){
    var v=function(n){return (f.elements[n].value||'').trim()};
    await API.post('/api/cards',{bank:v('bank'),brand:v('brand'),nick:v('nick'),currency:v('currency'),
      last4:v('last4'),exp:v('exp'),holder:v('holder')});
    closeModal(); await refresh(); toast('تمت إضافة البطاقة');
  }),
  link:act(async function(f){
    await API.post('/api/cards/'+f.elements.cardId.value+'/link',{provider:f.elements.provider.value});
    closeModal(); await refresh(); toast('تم ربط البطاقة (سجلي)');
  }),
  invoice:act(async function(f){
    var v=function(n){return (f.elements[n].value||'').trim()};
    var r=await API.post('/api/invoices',{customerId:v('customerId'),amount:v('amount'),
      currency:v('currency'),due:v('due'),desc:v('desc')});
    closeModal(); location.hash='#invoices'; FILTERS.inv='all';
    await refresh(); toast('تم إنشاء الفاتورة '+r.invoice.id);
  }),
  provider:act(async function(f){
    var pid=f.elements.pid.value;
    var r=await API.post('/api/providers/'+pid+'/connect',{key:f.elements.key.value,env:f.elements.env.value});
    closeModal(); await refresh(); toast(r.message||'تم حفظ الطلب');
  }),
  customer:act(async function(f){
    var v=function(n){return (f.elements[n].value||'').trim()};
    await API.post('/api/customers',{name:v('name'),email:v('email'),phone:v('phone'),country:v('country')});
    closeModal(); await refresh(); toast('تمت إضافة العميل');
  }),
  user:act(async function(f){
    var v=function(n){return (f.elements[n].value||'').trim()};
    await API.post('/api/users',{name:v('name'),email:v('email'),password:f.elements.password.value,role:v('role')});
    closeModal(); await refresh(); toast('تم إنشاء المستخدم');
  }),
  settings:act(async function(f){
    var v=function(n){return (f.elements[n].value||'').trim()};
    await API.post('/api/settings',{merchant:v('merchant'),terminalId:v('terminalId'),
      currency:v('currency'),receipts:!!f.elements.receipts.checked});
    await refresh(); toast('تم حفظ إعدادات الماكينة');
  }),
  password:act(async function(f){
    var r=await API.post('/api/me/password',{current:f.elements.current.value,next:f.elements.next.value});
    closeModal(); toast(r.message||'تم تغيير كلمة المرور');
  })
};
document.addEventListener('click',function(e){
  var b=e.target.closest('[data-act]');if(!b)return;
  var fn=ACTIONS[b.dataset.act];if(!fn)return;
  var submitBtn=e.target.closest('button:not([type="button"])');
  if(submitBtn&&submitBtn.form)return;   /* اترك المتصفح يرسل النموذج بدل منع الافتراضي */
  e.preventDefault();fn(b.dataset.id,b,e);
});
document.addEventListener('submit',function(e){
  var f=e.target.closest('form[data-form]');if(!f)return;
  e.preventDefault();
  var fn=FORMS[f.dataset.form];if(fn)fn(f);
});
function applyMobileTables(){
  if(window.innerWidth>760)return;
  $$('#view table').forEach(function(t){
    if(t.getAttribute('data-mob'))return;
    var ths=$$('thead th',t).map(function(th){return th.textContent.replace(/\s+/g,' ').trim()});
    $$('tbody tr',t).forEach(function(tr){
      var tds=Array.prototype.filter.call(tr.children,function(c){return c.tagName==='TD'});
      if(tds.length<2)return;
      tds.forEach(function(td,i){
        if(ths[i])td.setAttribute('data-label',ths[i]);
        Array.prototype.slice.call(td.childNodes).forEach(function(n){
          if(n.nodeType===3&&n.textContent.trim()){
            var sp=document.createElement('span');sp.className='cv';sp.textContent=n.textContent;
            td.replaceChild(sp,n);
          }
        });
      });
    });
    t.setAttribute('data-mob','1');
  });
}
function applyFilter(e){
  var t=e.target;
  if(!t.dataset||!t.dataset.filter)return;
  FILTERS[t.dataset.filter]=t.value;
  var key=t.dataset.filter;
  render();
  var again=document.querySelector('[data-filter="'+key+'"]');
  if(again){again.focus();try{again.setSelectionRange(again.value.length,again.value.length)}catch(err){}}
}
document.addEventListener('input',applyFilter);
document.addEventListener('change',applyFilter);
/* ================= 8.5 منصة البوابات المتقدمة — 4 وحدات ================= */
var TS={tab:'m1',ubsProto:'101.1',ubsLogs:null,ubsWallet:'',vgs:null,vdp:null,pos:null,ing:null,ts:[]};
function tsClearTimers(){TS.ts.forEach(function(id){clearTimeout(id);clearInterval(id)});TS.ts=[]}
function tsLater(fn,ms){var id=setTimeout(fn,ms);TS.ts.push(id);return id}
function tsTick(fn,ms){var id=setInterval(fn,ms);TS.ts.push(id);return id}
function tsOn(){return currentId()==='terminals'}
function tsClock(){return new Date().toLocaleTimeString('en-GB',{hour12:false})}
function tsNow(){return new Date().toLocaleString('en-GB',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'})}
function pad2(n){return String(n).length<2?'0'+n:String(n)}
function luhnOk(num){
  var s=0,alt=false;
  for(var i=num.length-1;i>=0;i--){var d=+num[i];if(alt){d*=2;if(d>9)d-=9}s+=d;alt=!alt}
  return s%10===0;
}

/* ---------- الوحدة 1 : UBS vPOS Cloud Terminal ---------- */
var UBS_PROTOCOLS=[
  ['Online 6 DG','101.1'],['Online 4 DG','101.2'],['Cloud Purchase 4dg','101.3'],
  ['Cloud Purchase 6dg','101.4'],['Cloud Purchase 6dg','101.5'],['MO/TO Cloud','101.6'],
  ['Force Post','201'],['Offline Auth','201.1'],['Offline Post','201.3'],
  ['Offline 6dg','201.4'],['Approve Code','301'],['Recurring Payment','401'],
  ['One-Click Payment','402'],['No-3DS','403'],['Agent Payment','404']
];
function ubsWalletAddr(){
  var h='0123456789ABCDEF',s='0x';
  for(var i=0;i<38;i++)s+=h[Math.floor(Math.random()*16)];
  return s;
}
function ubsInit(){
  if(TS.ubsLogs)return;
  TS.ubsWallet=ubsWalletAddr();
  TS.ubsLogs=[
    {s:'[BOOT] UBS vPOS Cloud Terminal v3.5 initialising…'},
    {s:'[NODE] Node.js bridge listening on http://localhost:3000',ok:1},
    {s:'[WALLET] '+TS.ubsWallet},
    {s:'[NET] 16 protocols · 7 card networks · card-to-card transfer ready'},
    {s:'[SIM] Sandbox simulation — no live provider credentials configured.',ok:1}
  ];
}
function ubsLog(s,ok){ubsInit();TS.ubsLogs.unshift({s:s,ok:ok?1:0});TS.ubsLogs=TS.ubsLogs.slice(0,50)}
function ubsView(){
  ubsInit();
  var proto='';
  for(var i=0;i<UBS_PROTOCOLS.length;i++){
    var p=UBS_PROTOCOLS[i];
    proto+='<button class="proto'+(TS.ubsProto===p[1]?' on':'')+'" data-act="ts-proto" data-id="'+p[1]+'">'+
      '<b>'+esc(p[0])+'</b><span><em style="font-style:normal">'+p[1]+'</em><em style="font-style:normal">'+
      (TS.ubsProto===p[1]?'ACTIVE':'SELECT')+'</em></span></button>';
  }
  var logs=TS.ubsLogs.map(function(l){
    return '<div><span class="tm">['+tsClock()+']</span><span class="'+(l.ok?'ok':'')+'">'+esc(l.s)+'</span></div>';
  }).join('');
  return '<div class="ubs">'+
    '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">'+
      '<div>'+
        '<div class="ubs-sub"><i>◆</i> UNION BANK OF SWITZERLAND</div>'+
        '<div class="ubs-title">UBS <span>vPOS</span> Cloud Terminal</div>'+
      '</div>'+
      '<div style="display:grid;gap:8px;justify-items:end">'+
        '<span class="ubs-ver">🔒 Secure vPOS Terminal v3.5</span>'+
      '</div>'+
    '</div>'+
    '<div class="ubs-pills">'+
      '<span class="ubs-pill">المشغل: Auxiliatate (نشط)</span>'+
      '<span class="ubs-pill">يدعم 16 بروتوكولاً • 7 شبكات • تحويل بطاقة-بطاقة</span>'+
    '</div>'+
    '<div class="ubs-conn">'+
      '<b>وضع المحاكاة</b>'+
      '<p>تدريب فقط — لا يتحرك أي مال</p>'+
      '<p dir="ltr">Simulation mode: no live provider connection.</p>'+
    '</div>'+
    '<div class="ubs-grid">'+proto+'</div>'+
    '<div class="panel" style="background:#050c14;border-color:#16263c;margin:0">'+
      '<h4 style="color:#cfe0f7;margin-bottom:8px">Live Terminal Log'+
      '<button class="btn small ghost" data-act="ts-log-clear">Clear</button></h4>'+
      '<div class="ubs-log">'+logs+'</div>'+
    '</div>'+
  '</div>';
}

/* ---------- الوحدة 2 : VISA GLOBAL SERVER v3.6.5 ---------- */
var VGS_STAGES=[
  'Establishing Secure Payment Channel...',
  'Performing Fraud Detection Analysis',
  'Verifying Cardholder Identity',
  'Encrypting Transaction Data',
  'Processing Transaction Authorization',
  'Authenticating Global Processing Hub',
  'Validating Distributed Ledger Integrity',
  'Executing Interbank Settlement Protocol',
  'Applying Compliance Checks',
  'Generating Transaction Hash Signature',
  'Broadcasting Settlement Confirmation'
];
function vgsState(){
  if(!TS.vgs)TS.vgs={step:1,email:'',network:'TRC20 (Tron)',currency:'USD',amount:'',
    receiver:'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',sender:'TXk4mR8pQ2Ld7Vn3Hs6Yb1Ce9Wa5Zf',
    card:'4242',holder:'AHMAD ALI',txnId:'',sig:'',time:'',started:0,validating:false,running:false};
  return TS.vgs;
}
function vgsNewTxn(){
  var s=vgsState();
  s.txnId='VGS-'+String(Date.now()).slice(-8)+'-'+Math.floor(Math.random()*900+100);
  s.sig='0x'+Math.random().toString(16).slice(2,10)+Math.random().toString(16).slice(2,10);
  s.started=Date.now();
}
function vgsStepBar(step){
  var names=['Receipt Setup','Card Validation','Fund Transfer','Processing','Report','Settlement'];
  return '<div class="vgs-steps">'+names.map(function(n,i){
    var k=i+1,cls=k<step?'ok':(k===step?'cur':'');
    return '<span class="vgs-step '+cls+'"><b>'+(k<step?'✓':k)+'</b>'+n+'</span>';
  }).join('')+'</div>';
}
function vgsView(){
  var s=vgsState(),body='';
  if(s.step===1){
    body='<div class="vgs-card">'+
      '<h3>Digital Receipt Setup</h3>'+
      '<p>Enter the recipient e-mail address(es) that will receive the digital receipt after the transaction is settled.</p>'+
      '<form data-form="vgsEmail" style="display:grid;gap:13px">'+
        '<label>RECIPIENT EMAIL (Separate with comma \',\' for multiple)'+
        '<input name="email" type="text" required placeholder="client@example.com, finance@example.com" value="'+esc(s.email)+'"></label>'+
        '<div class="vgs-actions">'+
          '<button type="button" class="vgs-btn" data-act="vgs-cancel">Cancel</button>'+
          '<button class="vgs-btn go" type="submit">Start Session</button>'+
        '</div>'+
      '</form></div>';
  }else if(s.step===2){
    body='<div class="vgs-card" style="text-align:center;gap:14px">'+
      '<div class="vgs-spin"></div>'+
      '<h3>Card Validation</h3>'+
      '<p style="font-family:ui-monospace,monospace">Validating Payment Card Information...</p>'+
      '<div class="vgs-prog"><i style="width:0;animation:vgsfill 1.5s ease forwards"></i></div>'+
      '<div class="vgs-cardmock">VISA •••• •••• •••• '+esc(s.card)+' · 08/28</div>'+
      '<p style="font-size:10.5px">Secure channel · TLS 1.3 · 3-D Secure 2.2</p>'+
      '</div>';
  }else if(s.step===3){
    body='<div class="vgs-card">'+
      '<h3>Fund Transfer Details</h3>'+
      '<div style="display:grid;gap:10px">'+
        '<div><p style="font-size:9.5px;letter-spacing:1px;font-weight:800;color:#67788e">SOURCE CARD</p>'+
        '<div class="vgs-cardmock" style="margin:6px 0 0;max-width:100%">VISA •••• •••• •••• '+esc(s.card)+' · EXP 08/28 · '+esc(s.holder)+'</div></div>'+
        '<form data-form="vgsTransfer" style="display:grid;gap:12px">'+
          '<p style="font-size:9.5px;letter-spacing:1px;font-weight:800;color:#67788e">DESTINATION DETAILS</p>'+
          '<label>Receiver Address<input name="receiver" required value="'+esc(s.receiver)+'"></label>'+
          '<label>Sender Address<input name="sender" required value="'+esc(s.sender)+'"></label>'+
          '<label>Blockchain Network<select name="network">'+
            ['TRC20 (Tron)','ERC20 (Ethereum)','BEP20 (BSC)','SOL (Solana)'].map(function(n){
              return '<option'+(n===s.network?' selected':'')+'>'+n+'</option>'}).join('')+
          '</select></label>'+
          '<p style="font-size:9.5px;letter-spacing:1px;font-weight:800;color:#67788e;margin-top:4px">TRANSFER DETAILS</p>'+
          '<div class="vgs-split">'+
            '<label>Currency<select name="currency">'+
              ['USD','EUR','GBP'].map(function(c){return '<option'+(c===s.currency?' selected':'')+'>'+c+'</option>'}).join('')+
            '</select></label>'+
            '<label>Amount<input name="amount" type="number" min="1" step="0.01" required value="'+esc(s.amount||'2500')+'"></label>'+
          '</div>'+
          '<div class="vgs-actions"><button type="button" class="vgs-btn" data-act="vgs-back">Back</button>'+
          '<button class="vgs-btn go" type="submit">Continue to Processing</button></div>'+
        '</form>'+
      '</div></div>';
  }else if(s.step===4){
    var list=VGS_STAGES.map(function(n,i){
      var cls=i===0?'cur':'';
      return '<div class="vgs-stage '+cls+'"><span class="ic">'+(i===0?'◐':'•')+'</span><span>'+esc(n)+'</span></div>';
    }).join('');
    body='<div class="vgs-card">'+
      '<h3>Processing Secure Transaction</h3>'+
      '<p>Please do not refresh or close this window while the transaction is being processed.</p>'+
      '<div class="vgs-prog"><i id="vgsBar" style="width:0"></i></div>'+
      '<div style="display:flex;justify-content:space-between;font-size:11px;font-family:ui-monospace,monospace;color:#67788e">'+
        '<span id="vgsStageLabel">Stage 1 of 11</span><b id="vgsPct">0%</b></div>'+
      '<div id="vgsStages">'+list+'</div>'+
      '</div>';
  }else if(s.step===5){
    var cur=s.currency,amt=Number(s.amount||0);
    body='<div class="vgs-card">'+
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">'+
        '<h3>Transaction Processing Report</h3><span class="vgs-ok">● APPROVED</span></div>'+
      '<div class="vgs-row"><span>Transaction Status</span><b style="color:#1f8f5f">APPROVED - Transaction successful.</b></div>'+
      '<div class="vgs-row"><span>Transaction ID</span><b>'+esc(s.txnId)+'</b></div>'+
      '<div class="vgs-row"><span>Processing Time</span><b>'+esc(s.time||'—')+'</b></div>'+
      '<div class="vgs-row"><span>Protocol</span><b>101.1 Online 6 DG</b></div>'+
      '<div class="vgs-row"><span>Transaction Amount</span><b>'+money(amt,cur)+'</b></div>'+
      '<div class="vgs-row"><span>Source Card</span><b>VISA •••• '+esc(s.card)+'</b></div>'+
      '<div class="vgs-row"><span>Receiver Wallet</span><b style="font-family:ui-monospace,monospace;font-size:10.5px">'+esc(s.receiver)+'</b></div>'+
      '<div class="vgs-row"><span>Network</span><b>'+esc(s.network)+'</b></div>'+
      '<div class="vgs-row"><span>Issuing Bank</span><b>VISA GLOBAL · ASN 2559</b></div>'+
      '<div class="vgs-row"><span>Digital Signature</span><b style="font-family:ui-monospace,monospace;font-size:10px;word-break:break-all">'+esc(s.sig)+'</b></div>'+
      '<div class="vgs-actions" style="margin-top:4px">'+
        '<button type="button" class="vgs-btn" data-act="vgs-email">Resend Email Report</button>'+
        '<button type="button" class="vgs-btn" data-act="vgs-new">New Transaction</button>'+
        '<button type="button" class="vgs-btn go" data-act="vgs-settle">Proceed to Settlement</button>'+
      '</div></div>';
  }else if(s.step===6){
    var amt2=Number(s.amount||0),cur2=s.currency,recv=amt2*0.53,src=amt2*0.47,fee=amt2*0.009;
    body='<div class="vgs-banner">DO NOT PHOTOCOPY, COPY, OR DISTRIBUTE THIS DOCUMENT.</div>'+
      '<div class="vgs-card">'+
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">'+
          '<h3>Transaction Settlement Report</h3><span class="vgs-ok">STATUS APPROVED</span></div>'+
        '<div style="background:#f7fafd;border:1px solid #dbe3ee;border-radius:10px;padding:14px;text-align:center">'+
          '<span style="font-size:10px;letter-spacing:1px;color:#67788e;font-weight:700">TOTAL AMOUNT DISBURSED</span>'+
          '<div style="font-size:26px;font-weight:900;color:#0f2138;margin-top:4px">'+money(amt2,cur2)+'</div>'+
          '<span style="font-size:10.5px;color:#67788e">Settlement '+esc('STL-'+String(s.txnId).slice(-8))+' · '+esc(s.network)+'</span>'+
        '</div>'+
        '<div class="vgs-split">'+
          '<div class="box"><span>Receiver Amount (53%)</span><strong>'+money(recv,cur2)+'</strong></div>'+
          '<div class="box"><span>Funding Source Amount (47%)</span><strong>'+money(src,cur2)+'</strong></div>'+
        '</div>'+
        '<h4>Settlement Details</h4>'+
        '<table class="vgs-table"><tbody>'+
          '<tr><td>Settlement Reference</td><td>'+esc('STL-'+String(s.txnId).slice(-8))+'</td></tr>'+
          '<tr><td>Transaction ID</td><td>'+esc(s.txnId)+'</td></tr>'+
          '<tr><td>Settlement Date</td><td>'+esc(tsNow())+'</td></tr>'+
          '<tr><td>Settlement Method</td><td>Visa Global Settlement Network</td></tr>'+
          '<tr><td>Protocol</td><td>101.1 Online 6 DG</td></tr>'+
          '<tr><td>Gross Amount</td><td>'+money(amt2,cur2)+'</td></tr>'+
          '<tr><td>Interchange Fee (0.90%)</td><td>'+money(fee,cur2)+'</td></tr>'+
          '<tr><td><b>Net Amount</b></td><td><b>'+money(amt2-fee,cur2)+'</b></td></tr>'+
        '</tbody></table>'+
        '<h4>Funds Distribution</h4>'+
        '<table class="vgs-table"><thead><tr><th>Beneficiary</th><th>Percentage</th><th>Amount</th></tr></thead><tbody>'+
          '<tr><td>Receiver Wallet</td><td>53%</td><td>'+money(recv,cur2)+'</td></tr>'+
          '<tr><td>Funding Source</td><td>47%</td><td>'+money(src,cur2)+'</td></tr>'+
        '</tbody></table>'+
        '<div class="vgs-actions" style="margin-top:4px">'+
          '<button type="button" class="vgs-btn" data-act="vgs-new">New Transaction</button>'+
          '<button type="button" class="vgs-btn go" data-act="vgs-print">Download Settlement PDF</button>'+
        '</div>'+
      '</div>';
  }
  return '<div class="vgs">'+
    '<div class="vgs-top"><div class="vgs-logo">VISA<i>.</i></div><small>GLOBAL SERVER v3.6.5</small></div>'+
    '<div class="vgs-sub"><span>SYSTEM IP 10.24.6.118</span><span>PORT 22</span><span>ASN 2559</span><span>DOMAIN VISA.COM</span></div>'+
    '<div class="vgs-body">'+vgsStepBar(s.step)+body+'</div>'+
  '</div>';
}
function vgsRun(){
  var s=vgsState();
  if(s.step!==4||s.running)return;
  s.running=true;
  var i=0;
  function tick(){
    if(currentId()!=='terminals'||TS.tab!=='m2'){s.running=false;return}
    var list=$('#vgsStages');
    if(!list){s.running=false;return}
    var items=list.querySelectorAll('.vgs-stage');
    i++;
    if(items[i-1]){items[i-1].classList.remove('cur');items[i-1].classList.add('ok');
      items[i-1].querySelector('.ic').textContent='✓'}
    if(items[i]){items[i].classList.add('cur');items[i].querySelector('.ic').textContent='◐'}
    var pct=Math.round(i/11*100);
    var bar=$('#vgsBar');if(bar)bar.style.width=pct+'%';
    var lb=$('#vgsPct');if(lb)lb.textContent=pct+'%';
    var sl=$('#vgsStageLabel');if(sl)sl.textContent='Stage '+Math.min(i+1,11)+' of 11';
    if(i<VGS_STAGES.length){tsLater(tick,480)}
    else{
      s.running=false;
      s.time=((Date.now()-s.started)/1000).toFixed(1)+' seconds';
      tsLater(function(){s.step=5;render()},650);
    }
  }
  tsLater(tick,420);
}

/* ---------- الوحدة 3 : VISA Dark Portal + PDF ---------- */
function vdpState(){
  if(!TS.vdp)TS.vdp={step:1,login:'',pass:'',holder:'',number:'',exp:'',approval:'',
    amount:'',currency:'USD',protocol:'101.1',pct:0,busy:false,done:false,lookup:'',loading:false,cert:false};
  return TS.vdp;
}
function vdpCert(){return TS.vdp&&TS.vdp.cert?TS.vdp.cert:null}
function vdpAuthData(){
  var s=vdpState();
  var num=(s.number||'4242424242424242').replace(/\s/g,'');
  return {
    holder:s.holder||'AHMAD ALI',
    number:num,
    exp:s.exp||'08/28',
    approval:s.approval||String(Math.floor(Math.random()*900000+100000)),
    amount:Number(s.amount||0),
    currency:s.currency||'USD',
    protocol:s.protocol||'101.1',
    ref:'VA-'+String(Date.now()).slice(-9),
    date:tsNow()
  };
}
function vdpDownloadPDF(silent){
  var d=vdpCert();if(!d)return;
  var stamp=(function(x){
    return x.getFullYear()+pad2(x.getMonth()+1)+pad2(x.getDate())+'_'+pad2(x.getHours())+pad2(x.getMinutes())+pad2(x.getSeconds());
  })(new Date());
  var ops=[],W=595,H=842;
  ops.push({r:'0.043 0.106 0.2',x:0,y:H-150,w:W,h:150});
  ops.push({t:'VISA',x:48,y:H-72,size:36,bold:1,color:'1 1 1'});
  ops.push({t:'AUTHORIZATION CERTIFICATE',x:48,y:H-104,size:12,bold:1,color:'1 1 1'});
  ops.push({t:'GLOBAL SERVER v3.6.5  |  ASN 2559  |  PORT 22',x:48,y:H-124,size:9,color:'0.75 0.82 0.9'});
  ops.push({t:'STATUS: APPROVED',x:W-190,y:H-72,size:12,bold:1,color:'0.29 0.82 0.55'});
  ops.push({t:'Certificate No.',x:48,y:H-190,size:9,color:'0.45 0.5 0.58'});
  ops.push({t:d.ref,x:48,y:H-206,size:12,bold:1});
  ops.push({t:'Issued',x:W-230,y:H-190,size:9,color:'0.45 0.5 0.58'});
  ops.push({t:d.date,x:W-230,y:H-206,size:12,bold:1});
  var rows=[
    ['Card Holder Name',d.holder],
    ['Card Number','**** **** **** '+d.number.slice(-4)],
    ['Expiry Date',d.exp],
    ['Approval Code',d.approval],
    ['Protocol',d.protocol],
    ['Currency',d.currency]
  ];
  var y=H-250;
  rows.forEach(function(r){
    ops.push({t:r[0],x:48,y:y,size:9,color:'0.45 0.5 0.58'});
    ops.push({t:r[1],x:200,y:y,size:11,bold:1});
    ops.push({line:1,x1:48,y1:y-8,x2:W-48,y2:y-8});
    y-=36;
  });
  ops.push({r:'0.043 0.106 0.2',x:48,y:y-46,w:W-96,h:60});
  ops.push({t:'AUTHORIZED AMOUNT',x:64,y:y-16,size:9,color:'0.72 0.79 0.88'});
  ops.push({t:money(d.amount,d.currency),x:64,y:y-38,size:22,bold:1,color:'1 1 1'});
  ops.push({t:'Verified by Visa Payment Gateway System',x:W-300,y:y-38,size:9,color:'0.9 0.78 0.35'});
  ops.push({t:'This certificate confirms that the above transaction was authorized by the Visa',x:48,y:y-90,size:9,color:'0.3 0.34 0.4'});
  ops.push({t:'Global Processing Hub. Keep this document for your records.',x:48,y:y-104,size:9,color:'0.3 0.34 0.4'});
  ops.push({t:'GLOBALPAY · Smart Financial Platform',x:48,y:74,size:9,color:'0.45 0.5 0.58'});
  ops.push({t:'AUTHORIZED SIGNATURE',x:W-230,y:110,size:8,color:'0.45 0.5 0.58'});
  ops.push({line:1,x1:W-230,y1:100,x2:W-48,y2:100});
  ops.push({t:'Digitally signed · '+d.ref,x:48,y:110,size:8,color:'0.45 0.5 0.58'});
  var blob=makePDF(ops,'AUTHORIZATION CERTIFICATE');
  var a=document.createElement('a');a.href=URL.createObjectURL(blob);
  a.download='visa_authorization_'+stamp+'.pdf';
  document.body.appendChild(a);a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},1500);
  if(!silent)toast('تم تنزيل ملف PDF: visa_authorization_'+stamp+'.pdf');
}
function makePDF(ops,title,pageW,pageH){
  var PW=pageW||595,PH=pageH||842;
  var c='';
  ops.forEach(function(o){
    if(o.r){c+=o.r+' rg '+o.x+' '+o.y+' '+o.w+' '+o.h+' re f\n';return}
    if(o.line){c+='0.7 0.72 0.76 RG 0.7 w '+o.x1+' '+o.y1+' m '+o.x2+' '+o.y2+' l S\n';return}
    c+='BT '+(o.color||'0 0 0')+' rg '+(o.bold?'/F2':'/F1')+' '+(o.size||11)+' Tf 1 0 0 1 '+
       o.x+' '+o.y+' Tm ('+pdfEsc(o.t)+') Tj ET\n';
  });
  var objs=[];
  objs[1]='<< /Type /Catalog /Pages 2 0 R >>';
  objs[2]='<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[3]='<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+PW+' '+PH+'] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>';
  objs[4]='<< /Length '+c.length+' >>\nstream\n'+c+'endstream';
  objs[5]='<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[6]='<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objs[7]='<< /Title ('+pdfEsc(title||'GlobalPay')+') /Producer (GlobalPay) >>';
  var out='%PDF-1.4\n',off=[],i;
  for(i=1;i<=7;i++){off[i]=out.length;out+=i+' 0 obj\n'+objs[i]+'\nendobj\n'}
  var xref=out.length;
  out+='xref\n0 8\n0000000000 65535 f \n';
  for(i=1;i<=7;i++)out+=('0000000000'+off[i]).slice(-10)+' 00000 n \n';
  out+='trailer\n<< /Size 8 /Root 1 0 R /Info 7 0 R >>\nstartxref\n'+xref+'\n%%EOF';
  return new Blob([out],{type:'application/pdf'});
}
function pdfEsc(s){
  return String(s==null?'':s).replace(/[^\x20-\x7E]/g,'?').replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
}
/* ---- تنزيل PDF مباشر (بدون نافذة طباعة) ---- */
function tsPDFStamp(){
  var d=new Date();
  return d.getFullYear()+pad2(d.getMonth()+1)+pad2(d.getDate())+'_'+pad2(d.getHours())+pad2(d.getMinutes())+pad2(d.getSeconds());
}
function tsSavePDF(blob,name){
  var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;
  document.body.appendChild(a);a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);a.remove()},1500);
  toast('تم تنزيل الملف: '+name);
}
function pdfCenter(ops,txt,cx,y,size,bold,color){
  var w=String(txt).length*size*(bold?0.56:0.52);
  ops.push({t:txt,x:Math.round(cx-w/2),y:y,size:size,bold:bold?1:0,color:color||'0.06 0.08 0.1'});
}
function pdfSafe(s){
  s=String(s==null?'':s);
  if(s.indexOf(' / ')>=0)s=s.split(' / ').pop();
  return s.replace(/•/g,'*');
}
function pdfMoney(v,c){
  c=c||'USD';
  var n=Number(v||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  return (c==='USD'?'$':c+' ')+n;
}
function thermalPDF(o,name){
  var W=226,H=340,ops=[],y=H-28,cx=W/2;
  function dash(){ops.push({line:1,x1:12,y1:y+4,x2:W-12,y2:y+4});y-=14}
  function row(k,v,size,bold){
    size=size||9;
    ops.push({t:k,x:14,y:y,size:size,color:'0.28 0.31 0.36'});
    var w=String(v).length*size*(bold?0.56:0.5);
    ops.push({t:v,x:Math.round(W-14-w),y:y,size:size,bold:bold?1:0,color:'0.05 0.06 0.09'});
    y-=14;
  }
  pdfCenter(ops,o.header,cx,y,13,1);y-=16;
  pdfCenter(ops,o.sub,cx,y,7,0,'0.32 0.35 0.4');y-=12;
  dash();
  o.rows.forEach(function(r){row(r[0],r[1])});
  dash();
  o.big.forEach(function(r){row(r[0],r[1],11,1)});
  dash();
  (o.footer||[]).forEach(function(f,i){pdfCenter(ops,f,cx,y,i===0?11:8,1);y-=i===0?16:12});
  tsSavePDF(makePDF(ops,'GlobalPay Receipt',W,H),name);
}
function ingReceiptPDF(){
  var s=ingState();if(!s.receipt){toast('لا يوجد إيصال','bad');return}
  var r=s.receipt;
  thermalPDF({
    header:'GLOBALPAY',
    sub:(r.kind==='SETTLEMENT CLOSE'?'SETTLEMENT RECEIPT':'PREAUTH RECEIPT'),
    rows:[['TERMINAL','GP-POS-01'],['MERCHANT','GlobalPay Store'],['DATE',r.time],['REF',r.ref],['AUTH',r.auth],
          ['ENTRY',(r.kind==='SETTLEMENT CLOSE'?'BATCH':'CHIP')]],
    big:[['AMOUNT',Number(r.amount||0).toFixed(2)],['APPR CODE',r.appr||'------']],
    footer:['APPROVED','CARDHOLDER COPY','THANK YOU']
  },'ingenico_receipt_'+tsPDFStamp()+'.pdf');
}
function posReceiptPDF(){
  var s=pos2State();
  thermalPDF({
    header:'GLOBALPAY',
    sub:'SMART POS - MANUAL PURCHASE',
    rows:[['TERMINAL','GP-POS-01'],['DATE',s.at||tsNow()],['CARD','**** '+s.last4],['ENTRY','MANUAL']],
    big:[['AMOUNT','$'+pos2Amount(s)],['APPR CODE',s.appr]],
    footer:['APPROVED','CARDHOLDER COPY','THANK YOU']
  },'pos_receipt_'+tsPDFStamp()+'.pdf');
}
function vgsSettlementPDF(){
  var s=vgsState(),amt=Number(s.amount||0),cur=s.currency||'USD';
  var recv=amt*0.53,src=amt*0.47,fee=amt*0.009;
  var W=595,H=842,ops=[],x=48,xv=250,y;
  ops.push({r:'0.043 0.106 0.2',x:0,y:H-130,w:W,h:130});
  ops.push({t:'VISA',x:x,y:H-62,size:30,bold:1,color:'1 1 1'});
  ops.push({t:'GLOBAL SERVER v3.6.5 - TRANSACTION SETTLEMENT REPORT',x:x,y:H-86,size:9,bold:1,color:'0.78 0.84 0.92'});
  ops.push({t:'STATUS: APPROVED',x:W-190,y:H-58,size:12,bold:1,color:'0.35 0.85 0.58'});
  ops.push({t:'Issued '+tsNow(),x:W-190,y:H-76,size:8,color:'0.78 0.84 0.92'});
  ops.push({r:'0.75 0.22 0.17',x:0,y:H-160,w:W,h:22});
  ops.push({t:'DO NOT PHOTOCOPY, COPY, OR DISTRIBUTE THIS DOCUMENT.',x:x,y:H-153,size:8,bold:1,color:'1 1 1'});
  ops.push({r:'0.96 0.97 0.99',x:x,y:H-215,w:W-96,h:40});
  ops.push({t:'TOTAL AMOUNT DISBURSED',x:x+12,y:H-190,size:8,color:'0.42 0.46 0.52'});
  ops.push({t:pdfMoney(amt,cur),x:x+12,y:H-208,size:20,bold:1,color:'0.06 0.13 0.25'});
  ops.push({t:'Settlement STL-'+String(s.txnId||'').slice(-8),x:W-230,y:H-208,size:9,bold:1,color:'0.2 0.24 0.3'});
  var rows=[
    ['Transaction Status','APPROVED - Transaction successful.'],
    ['Transaction ID',s.txnId||'-'],
    ['Settlement Date',tsNow()],
    ['Settlement Method','Visa Global Settlement Network'],
    ['Protocol','101.1 Online 6 DG'],
    ['Network',s.network||'TRC20 (Tron)'],
    ['Transaction Amount',pdfMoney(amt,cur)],
    ['Source Card','VISA **** **** **** '+(s.card||'4242')],
    ['Receiver Wallet',s.receiver||'-'],
    ['Issuing Bank','VISA GLOBAL - ASN 2559'],
    ['Gross Amount',pdfMoney(amt,cur)],
    ['Interchange Fee (0.90%)',pdfMoney(fee,cur)],
    ['Net Amount',pdfMoney(amt-fee,cur)]
  ];
  y=H-250;
  rows.forEach(function(r){
    ops.push({t:r[0],x:x+8,y:y,size:9,color:'0.42 0.46 0.52'});
    ops.push({t:r[1],x:xv,y:y,size:9.5,bold:1,color:'0.06 0.1 0.16'});
    ops.push({line:1,x1:x+8,y1:y-8,x2:W-48,y2:y-8});
    y-=28;
  });
  ops.push({t:'FUNDS DISTRIBUTION',x:x,y:186,size:10,bold:1,color:'0.06 0.1 0.16'});
  ops.push({r:'0.043 0.106 0.2',x:x,y:164,w:W-96,h:20});
  ops.push({t:'BENEFICIARY',x:x+10,y:170,size:8,bold:1,color:'1 1 1'});
  ops.push({t:'PERCENTAGE',x:300,y:170,size:8,bold:1,color:'1 1 1'});
  ops.push({t:'AMOUNT',x:430,y:170,size:8,bold:1,color:'1 1 1'});
  ops.push({t:'Receiver Wallet',x:x+10,y:142,size:9,color:'0.15 0.2 0.27'});
  ops.push({t:'53%',x:300,y:142,size:9,color:'0.15 0.2 0.27'});
  ops.push({t:pdfMoney(recv,cur),x:430,y:142,size:9,bold:1,color:'0.06 0.1 0.16'});
  ops.push({t:'Funding Source',x:x+10,y:122,size:9,color:'0.15 0.2 0.27'});
  ops.push({t:'47%',x:300,y:122,size:9,color:'0.15 0.2 0.27'});
  ops.push({t:pdfMoney(src,cur),x:430,y:122,size:9,bold:1,color:'0.06 0.1 0.16'});
  ops.push({line:1,x1:x,y1:110,x2:W-48,y2:110});
  ops.push({t:'Total',x:x+10,y:94,size:9,bold:1,color:'0.06 0.1 0.16'});
  ops.push({t:'100%',x:300,y:94,size:9,bold:1,color:'0.06 0.1 0.16'});
  ops.push({t:pdfMoney(amt,cur),x:430,y:94,size:9,bold:1,color:'0.06 0.1 0.16'});
  ops.push({t:'Generated by GlobalPay - VISA Global Server v3.6.5',x:x,y:56,size:8,color:'0.42 0.46 0.52'});
  ops.push({t:'Digital signature: '+String(s.sig||'-'),x:x,y:42,size:7,color:'0.42 0.46 0.52'});
  tsSavePDF(makePDF(ops,'VISA Settlement Report',W,H),'visa_settlement_'+tsPDFStamp()+'.pdf');
}
function vdpProcess(){
  var s=vdpState();
  if(s.step!==3||s.busy||s.done)return;
  s.busy=true;s.pct=0;
  var iv=setInterval(function(){
    if(currentId()!=='terminals'||TS.tab!=='m3'){clearInterval(iv);s.busy=false;return}
    s.pct=Math.min(100,s.pct+Math.ceil(Math.random()*8));
    var bar=$('#vdpBar'),pc=$('#vdpPct');
    if(bar)bar.style.width=s.pct+'%';
    if(pc)pc.textContent='Processing '+s.pct+'%';
    if(s.pct>=100){clearInterval(iv);s.busy=false;s.done=true;render()}
  },130);
  TS.ts.push(iv);
}
function vdpView(){
  var s=vdpState(),body='';
  if(s.step===1){
    body='<div class="vdp-card">'+
      '<div class="vdp-logo">VISA</div>'+
      '<h3>Sign in to the portal</h3>'+
      '<form data-form="vdpLogin" style="display:grid;gap:12px">'+
        '<label>Login<input name="login" required autocomplete="off" placeholder="operator"></label>'+
        '<label>Password<input name="pass" type="password" required autocomplete="off" placeholder="••••••••"></label>'+
        '<button class="vdp-go" type="submit">Login</button>'+
      '</form>'+
    '</div>';
  }else if(s.step===2){
    body='<div class="vdp-card">'+
      '<h3>Transaction Form</h3>'+
      '<form data-form="vdpForm" style="display:grid;gap:11px">'+
        '<label>Card Holder Name<input name="holder" required placeholder="AHMAD ALI"></label>'+
        '<label>Card Number<input name="number" required maxlength="19" placeholder="4242 4242 4242 4242"></label>'+
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">'+
          '<label>Expiry Date (MM/YY)<input name="exp" required maxlength="5" placeholder="08/28"></label>'+
          '<label>Approval Code<input name="approval" required maxlength="8" placeholder="123456"></label>'+
        '</div>'+
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">'+
          '<label>Amount<input name="amount" type="number" min="1" step="0.01" required placeholder="1500"></label>'+
          '<label>Currency<select name="currency"><option>USD</option><option>EUR</option></select></label>'+
        '</div>'+
        '<label>Protocol<select name="protocol"><option>101.1</option><option>101.2</option><option>101.4</option><option>201</option></select></label>'+
        '<button class="vdp-go" type="submit">Submit</button>'+
      '</form></div>';
  }else if(s.step===3){
    body='<div class="vdp-card" style="text-align:center">'+
      '<h3>Processing Transaction</h3>'+
      '<div class="vdp-prog" style="margin:6px 0"><i id="vdpBar" style="width:'+s.pct+'%"></i></div>'+
      '<div class="vdp-pct" id="vdpPct">Processing '+s.pct+'%</div>'+
      '<p style="font-size:10.5px;color:#7f95b6">Secure channel · Visa Global Processing Hub</p>'+
      '</div>';
  }else if(s.step===4){
    var d=s.cert;
    body='<div class="vdp-card">'+
      '<h3>Authorization Document</h3>'+
      '<label>Card number lookup<input id="vdpLookup" placeholder="•••• •••• •••• ••••" value="'+esc(s.lookup)+'"></label>'+
      '<button class="vdp-go" type="button" data-act="vdp-enter">ENTER</button>'+
      (s.loading?'<div class="vdp-prog"><i style="width:100%;animation:vgsfill 1.4s ease forwards"></i></div>'+
        '<p class="vdp-pct">Loading authorization document…</p>':'')+
    '</div>'+
    (d?'<div class="vdp-cert">'+
      '<div class="ch"><b>VISA</b><span>AUTHORIZATION<br>CERTIFICATE</span></div>'+
      '<div class="rows">'+
        '<div><span>STATUS</span><b>APPROVED</b></div>'+
        '<div><span>Card Holder</span><b>'+esc(d.holder)+'</b></div>'+
        '<div><span>Card Number</span><b>**** **** **** '+esc(d.number.slice(-4))+'</b></div>'+
        '<div><span>Expiry</span><b>'+esc(d.exp)+'</b></div>'+
        '<div><span>Approval Code</span><b>'+esc(d.approval)+'</b></div>'+
        '<div><span>Protocol</span><b>'+esc(d.protocol)+'</b></div>'+
        '<div><span>Reference</span><b>'+esc(d.ref)+'</b></div>'+
        '<div><span>Issued</span><b>'+esc(d.date)+'</b></div>'+
      '</div>'+
      '<div class="amt"><span>AUTHORIZED AMOUNT</span><strong>'+money(d.amount,d.currency)+'</strong></div>'+
      '<div class="sign">Verified by Visa Payment Gateway System · This certificate is generated locally for demonstration.</div>'+
      '</div>'+
      '<button class="vdp-go" type="button" style="max-width:520px" data-act="vdp-pdf">Download PDF again</button>':'')+
    '<button class="btn ghost" type="button" data-act="vdp-new">New authorization</button>';
  }
  return '<div class="vdp">'+
    '<div class="vdp-top"><b>VISA</b><span>PORT 22</span><span>ASN 2559</span>'+
      '<span>DOMAIN https://visa.com</span><span class="tx">Transactions</span></div>'+
    '<div class="vdp-body">'+body+'</div>'+
    (s.step===3&&s.done?
      '<div class="vdp-overlay"><div class="vdp-modal">'+
        '<div class="tick">✓</div>'+
        '<h3 style="margin:0;font-size:14px">Successful!</h3>'+
        '<p style="font-size:12px;color:#9fb4d6;margin:0">Verified by Visa Payment Gateway System</p>'+
        '<button class="vdp-go" type="button" data-act="vdp-ok">OK</button>'+
      '</div></div>':'')+
  '</div>';
}

/* ---------- الوحدة 4 : محاكيا أجهزة نقاط البيع ---------- */
function pos2State(){
  if(!TS.pos)TS.pos={step:'amount',raw:'',card:'',exp:'',cvv:'',appr:'',at:'',last4:''};
  return TS.pos;
}
function pos2Amount(s){return (Number(s.raw||0)/100).toFixed(2)}
function pos2View(){
  var s=pos2State(),body='';
  if(s.step==='amount'){
    var keys=['1','2','3','4','5','6','7','8','9','00','0','DEL'];
    body='<div class="android-amt">$'+pos2Amount(s)+'</div>'+
      '<div class="android-note">Manual Purchase · أدخل المبلغ ثم OK</div>'+
      '<div class="android-keys">'+keys.map(function(k){
        return '<button data-act="pos2-key" data-id="'+esc(k)+'">'+k+'</button>'}).join('')+'</div>'+
      '<div class="android-row">'+
        '<button class="btn" data-act="pos2-key" data-id="cancel">Cancel</button>'+
        '<button class="btn primary" data-act="pos2-key" data-id="ok">OK</button>'+
      '</div>';
  }else if(s.step==='card'){
    body='<div style="font-size:12.5px;font-weight:800;text-align:center;color:#0f2138">Manual Card Entry</div>'+
      '<label>Bank card Number<input id="apCard" inputmode="numeric" maxlength="19" placeholder="4242 4242 4242 4242" value="'+esc(s.card)+'"></label>'+
      '<label>Expiry date (Month/Year)<input id="apExp" maxlength="5" placeholder="08/28" value="'+esc(s.exp)+'"></label>'+
      '<label>CVV<input id="apCvv" inputmode="numeric" maxlength="4" placeholder="123" value="'+esc(s.cvv)+'"></label>'+
      '<div class="android-row">'+
        '<button class="btn" data-act="pos2-back">Back</button>'+
        '<button class="btn primary" data-act="pos2-cardok">Continue</button>'+
      '</div>'+
      '<div class="android-note">Amount due: $'+pos2Amount(s)+'</div>';
  }else if(s.step==='connecting'){
    body='<div style="display:grid;place-items:center;min-height:220px;gap:12px">'+
      '<div class="vgs-spin"></div>'+
      '<div style="font-size:12.5px;font-weight:700;color:#0f2138">Connecting to network...</div>'+
      '<div class="android-note">Contacting acquiring bank · please wait</div></div>';
  }else if(s.step==='sign'){
    body='<div style="font-size:12.5px;font-weight:800;color:#0f2138;text-align:center">Sign on screen</div>'+
      '<div class="android-note">وقّع بإصبعك في المربع أدناه</div>'+
      '<div class="android-sign"><canvas id="sigPad"></canvas></div>'+
      '<div class="android-row">'+
        '<button class="btn" data-act="pos2-clear">Clear</button>'+
        '<button class="btn primary" data-act="pos2-signok">✓ Confirm</button>'+
      '</div>';
  }else if(s.step==='approved'){
    body='<div style="display:grid;place-items:center;gap:10px;text-align:center;min-height:210px">'+
      '<div class="tick" style="width:56px;height:56px;border-radius:50%;background:rgba(37,208,123,.16);color:#1f8f5f;display:grid;place-items:center;font-size:26px;border:1px solid rgba(37,208,123,.4)">✓</div>'+
      '<div style="font-size:16px;font-weight:800;color:#0f2138">APPROVED</div>'+
      '<div style="font-size:22px;font-weight:800;color:#1f6feb">$'+pos2Amount(s)+'</div>'+
      '<div class="android-note">Card •••• '+esc(s.last4)+' · APPR '+esc(s.appr)+'<br>'+esc(s.at)+'</div>'+
      '<div class="android-row" style="width:100%">'+
        '<button class="btn" data-act="pos2-print">PDF receipt</button>'+
        '<button class="btn primary" data-act="pos2-new">New sale</button>'+
      '</div></div>';
  }
  return '<div class="android">'+
    '<div class="android-top"><b>Smart POS</b><span>Android Terminal · Manual Purchase</span></div>'+
    '<div class="android-screen">'+body+'</div>'+
    '<div class="android-note">اتصال آمن · TLS 1.3 · بطاقة-بطاقة</div>'+
  '</div>';
}
/* --- Ingenico Move/2500 --- */
function ingState(){
  if(!TS.ing)TS.ing={screen:'home',buf:'',amount:'',pass:'',code:'',appr:'',mode:'PREAUTH',receipt:null};
  return TS.ing;
}
function ingReceiptData(kind,amount,appr){
  return {kind:kind,amount:amount,appr:appr,time:tsNow(),
    tid:'GP'+String(Math.floor(Math.random()*9e5+1e5)),
    auth:String(Math.floor(Math.random()*9e5+1e5)),
    ref:String(Math.floor(Math.random()*9e5+1e5))};
}
function ingLcd(){
  var s=ingState(),h='<div class="ig-hdr"><span>INGENICO</span><span>'+tsClock()+'</span></div>';
  switch(s.screen){
    case 'home':
      return h+'<div class="cen dim">SELECT FUNCTION</div>'+
        '<div style="margin-top:4px">'+
          '<div>1&nbsp; SALE</div><div>2&nbsp; REFUND</div><div>3&nbsp; VOID</div>'+
          '<div class="sel">4&nbsp; PREAUTH</div><div>5&nbsp; PREAUTH COMPLETE</div><div>6&nbsp; SETTLEMENT</div>'+
        '</div><div class="cen dim" style="margin-top:6px">PRESS 4 / 5 / 6</div>';
    case 'amt':
      return h+'<div class="cen">'+s.mode+'</div><div class="cen dim">ENTER AMOUNT</div>'+
        '<div class="big">'+(s.buf?Number(s.buf).toFixed(2):'0.00')+'</div>'+
        '<div class="cen dim">ENTER TO CONFIRM · CANCEL TO EXIT</div>';
    case 'send':
      return h+'<div class="cen" style="margin-top:16px">RECEIVE MESSAGE..</div>'+
        '<div class="cen dim" style="margin-top:10px">CONNECTING TO HOST</div>'+
        '<div class="cen" style="margin-top:14px">▌ ▌ ▌</div>';
    case 'pass':
      return h+'<div class="cen">PREAUTH COMPLETE</div><div class="cen dim">ENTER PASSWORD</div>'+
        '<div class="big">'+'*'.repeat((s.buf||'').length || 0)+'</div>'+
        '<div class="cen dim">4 DIGITS · ENTER</div>';
    case 'code':
      return h+'<div class="cen dim">APPROVAL CODE?</div>'+
        '<div class="big">'+esc(s.buf||'')+'</div>'+
        '<div class="cen dim">ENTER TO SUBMIT</div>';
    case 'receipt':
      var r=s.receipt||{};
      return h+'<div class="cen">'+(r.kind==='PREAUTH COMPLETE'?'PREAUTH COMPLETE':'PREAUTH')+'</div>'+
        '<div class="cen" style="color:#7ce0b0">APPROVED</div>'+
        '<div class="cen dim">AMOUNT</div><div class="big">'+(Number(r.amount||0)).toFixed(2)+'</div>'+
        '<div class="cen dim">APPR CODE</div><div class="cen" style="font-size:15px">'+esc(r.appr)+'</div>'+
        '<div class="cen dim" style="margin-top:6px">RECEIPT PRINTED</div>';
    case 'settle':
      return h+'<div class="cen" style="margin-top:6px">** REGULAR **</div>'+
        '<div style="margin-top:8px">'+
          '<div class="scr-line" style="display:flex;justify-content:space-between;border-bottom:1px dashed #1b3b5c"><span>TXN COUNT</span><span>12</span></div>'+
          '<div style="display:flex;justify-content:space-between"><span>TOTAL</span><span>4,218.50</span></div>'+
          '<div style="display:flex;justify-content:space-between"><span>DEBIT</span><span>2,090.00</span></div>'+
          '<div style="display:flex;justify-content:space-between"><span>CREDIT</span><span>2,128.50</span></div>'+
        '</div><div class="cen dim" style="margin-top:10px">ENTER = SETTLE · CANCEL = EXIT</div>';
    case 'settle-close':
      var q=s.receipt||{};
      return h+'<div class="cen" style="margin-top:6px">SETTLEMENT CLOSE</div>'+
        '<div class="cen" style="color:#7ce0b0">BATCH CLOSED</div>'+
        '<div class="cen dim">TOTAL SETTLED</div><div class="big">4,218.50</div>'+
        '<div class="cen dim">BATCH '+esc(q.batch||'000021')+'</div>'+
        '<div class="cen dim" style="margin-top:6px">RECEIPT PRINTED</div>';
  }
  return h;
}
function ingView(){
  var s=ingState();
  var keys=['1','2','3','4','5','6','7','8','9','CLR','0','DEL'];
  var kp=keys.map(function(k){
    return '<button data-act="ing-key" data-id="'+esc(k)+'">'+k+'</button>'}).join('');
  var receipt='';
  if(s.screen==='receipt'||s.screen==='settle-close'){
    receipt='<div style="margin-top:6px">'+thermalHTML(s.receipt)+
      '<div style="display:flex;gap:8px;margin-top:8px">'+
      '<button class="btn small" data-act="ts-print-receipt">⬇ Download receipt PDF</button>'+
      '<button class="btn small" data-act="ing-home">Home</button></div></div>';
  }
  var hint='';
  if(s.screen==='home')hint='اختر 4 لطلب تفويض مسبق، 5 لإتمام PREAUTH، 6 للتسوية.';
  else if(s.screen==='amt')hint='أدخل المبلغ بأرقام ثم ENTER.';
  else if(s.screen==='pass')hint='كلمة مرور المحاكاة: أي 4 أرقام.';
  else if(s.screen==='code')hint='أدخل كود الموافقة ثم ENTER.';
  else if(s.screen==='settle')hint='ENTER لتنفيذ التسوية وإغلاق الدفعة.';
  else if(s.screen==='receipt')hint='اضغط 5 لإتمام PREAUTH COMPLETE أو 6 للتسوية — أو CANCEL للقائمة.';
  else if(s.screen==='settle-close')hint='اضغط 4 لطلب PREAUTH جديد أو CANCEL للقائمة.';
  return '<div class="ingenico">'+
    '<div class="ig-brand"><b>Ingenico</b><span>MOVE/2500</span></div>'+
    '<div class="lcd">'+ingLcd()+'</div>'+
    '<div class="ig-keys">'+kp+
      '<button class="fn" data-act="ing-key" data-id="F1">F1</button>'+
      '<button class="fn" data-act="ing-key" data-id="F2">F2</button>'+
      '<button class="rd" data-act="ing-key" data-id="CANCEL">CANCEL</button>'+
      '<button class="ge" data-act="ing-key" data-id="ENTER">ENTER</button>'+
    '</div>'+
    '<div style="font-size:9.5px;color:#8a94a3;text-align:center">'+esc(hint)+'</div>'+
    receipt+
  '</div>';
}
function thermalHTML(r){
  if(!r)return '';
  var isSet=r.kind==='SETTLEMENT CLOSE';
  return '<div class="thermal">'+
    '<div class="c b">GLOBALPAY</div>'+
    '<div class="c">'+esc(isSet?'SETTLEMENT RECEIPT':'PREAUTH RECEIPT')+'</div>'+
    '<hr>'+
    '<div class="row"><span>TERMINAL</span><span>GP-POS-01</span></div>'+
    '<div class="row"><span>MERCHANT</span><span>GlobalPay Store</span></div>'+
    '<div class="row"><span>DATE</span><span>'+esc(r.time)+'</span></div>'+
    '<div class="row"><span>REF</span><span>'+esc(r.ref)+'</span></div>'+
    '<hr>'+
    '<div class="row" style="font-size:11px"><span>'+(isSet?'TOTAL SETTLED':'AMOUNT')+'</span><span class="b">'+Number(r.amount||4218.5).toFixed(2)+'</span></div>'+
    '<div class="row"><span>APPR CODE</span><span class="b">'+esc(r.appr||'------')+'</span></div>'+
    '<div class="row"><span>AUTH</span><span>'+esc(r.auth)+'</span></div>'+
    '<div class="row"><span>ENTRY</span><span>'+(isSet?'BATCH':'CHIP')+'</span></div>'+
    '<hr>'+
    '<div class="c b">APPROVED</div>'+
    '<div class="c">CARDHOLDER COPY</div>'+
    '<div class="c" style="margin-top:6px">THANK YOU</div>'+
    '<div class="c">— — — — — — — — — —</div>'+
    '<div class="c" style="font-size:8px">SIGNATURE</div>'+
    '<div style="height:16px"></div>'+
  '</div>';
}

/* ---------- الحاوية + التبويبات ---------- */
VIEWS.terminals=function(){
  var tabs=[
    {id:'m1',ar:'UBS vPOS',en:'Cloud Terminal v3.5',icon:'🛰️'},
    {id:'m2',ar:'Visa Global Server',en:'v3.6.5 · 6 steps',icon:'🌐'},
    {id:'m3',ar:'Visa Dark Portal',en:'Authorization + PDF',icon:'🔐'},
    {id:'m4',ar:'محاكيا الأجهزة',en:'Android & Ingenico',icon:'📟'}
  ];
  var bar='<div class="ts-tabs">'+tabs.map(function(t){
    return '<button class="ts-tab'+(TS.tab===t.id?' on':'')+'" data-act="ts-tab" data-id="'+t.id+'">'+
      '<span>'+t.icon+' '+esc(t.ar)+'</span><small>'+esc(t.en)+'</small></button>';
  }).join('')+'</div>';
  var body='';
  if(TS.tab==='m1')body=ubsView();
  else if(TS.tab==='m2')body=vgsView();
  else if(TS.tab==='m3')body=vdpView();
  else{
    var s=pos2State();
    body='<div class="dualpos">'+
      '<div><h4 class="ts-sec-title" style="margin-bottom:8px">A · Android Smart POS</h4>'+pos2View()+'</div>'+
      '<div><h4 class="ts-sec-title" style="margin-bottom:8px">B · Ingenico Move/2500</h4>'+ingView()+'</div>'+
    '</div>';
    if(s.step==='sign')body+='';
  }
  return '<div style="display:grid;gap:14px">'+bar+body+'</div>';
};
AFTER.terminals=function(){
  if(TS.tab==='m1'){
    var log=document.querySelector('.ubs-log');if(log)log.scrollTop=0;
  }
  if(TS.tab==='m2'){
    var s=vgsState();
    if(s.step===2&&!s.validating){
      s.validating=true;
      tsLater(function(){
        s.validating=false;
        if(currentId()==='terminals'&&TS.tab==='m2'&&s.step===2){s.step=3;render()}
      },1600);
    }
    if(s.step===4)vgsRun();
  }
  if(TS.tab==='m3'){
    if(!TS.vdp)vdpState();
    if(TS.vdp.step===3)vdpProcess();
    if(TS.vdp.step===4&&TS.vdp.cert&&!TS.vdp.sentPdf){
      TS.vdp.sentPdf=true;
      tsLater(function(){vdpDownloadPDF(true)},400);
    }
  }
  if(TS.tab==='m4'&&pos2State().step==='sign')sigInit();
};
function sigInit(){
  var cv=$('#sigPad');if(!cv)return;
  var dpr=window.devicePixelRatio||1;
  var w=cv.clientWidth||300,h=cv.clientHeight||140;
  cv.width=w*dpr;cv.height=h*dpr;
  var ctx=cv.getContext('2d');
  ctx.scale(dpr,dpr);
  ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);
  ctx.lineWidth=2;ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle='#10233a';
  var drawing=false,has=false,lx=0,ly=0;
  function pos(e){
    var r=cv.getBoundingClientRect();
    var t=e.touches?e.touches[0]:e;
    return {x:(t.clientX-r.left),y:(t.clientY-r.top)};
  }
  function start(e){e.preventDefault();drawing=true;var p=pos(e);lx=p.x;ly=p.y;ctx.beginPath();ctx.moveTo(lx,ly);}
  function move(e){
    if(!drawing)return;e.preventDefault();
    var p=pos(e);ctx.lineTo(p.x,p.y);ctx.stroke();lx=p.x;ly=p.y;
    if(Math.abs(p.x-lx)+Math.abs(p.y-ly)>=0)has=true;
  }
  function end(){drawing=false}
  cv.addEventListener('pointerdown',start);
  cv.addEventListener('pointermove',move);
  cv.addEventListener('pointerup',end);
  cv.addEventListener('pointerleave',end);
  cv.addEventListener('touchstart',start,{passive:false});
  cv.addEventListener('touchmove',move,{passive:false});
  cv.addEventListener('touchend',end);
  cv._hasSig=function(){return has};
  cv._clear=function(){ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);has=false};
}

/* ---------- إجراءات الوحدات ---------- */
Object.assign(ACTIONS,{
  'ts-tab':function(id){
    tsClearTimers();
    if(TS.tab===id&&!(TS.tab==='m2'&&TS.vgs&&TS.vgs.step===2)){render();return}
    TS.tab=id;
    if(id==='m2'&&TS.vgs&&TS.vgs.step===2)TS.vgs.validating=false;
    if(id==='m3'&&TS.vdp&&TS.vdp.step===3&&TS.vdp.done){TS.vdp.busy=false}
    render();
  },
  'ts-proto':function(id){
    TS.ubsProto=id;
    var nm='—';
    UBS_PROTOCOLS.forEach(function(p){if(p[1]===id)nm=p[0]});
    ubsLog('[PROTO] Selected '+id+' · '+nm+' — session armed');
    render();toast('تم اختيار البروتوكول '+id+' — '+nm);
  },
  'ts-log-clear':function(){
    TS.ubsLogs=[{s:'[LOG] Terminal log cleared by operator',ok:1}];render();
  },

  /* الوحدة 2 */
  'vgs-cancel':function(){
    TS.vgs=null;tsClearTimers();render();toast('تم إلغاء الجلسة');
  },
  'vgs-back':function(){var s=vgsState();s.step=1;render()},
  'vgs-new':function(){
    tsClearTimers();
    TS.vgs={step:1,email:'',network:'TRC20 (Tron)',currency:'USD',amount:'',
      receiver:'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',sender:'TXk4mR8pQ2Ld7Vn3Hs6Yb1Ce9Wa5Zf',
      card:'4242',holder:'AHMAD ALI',txnId:'',sig:'',time:'',started:0,validating:false,running:false};
    render();toast('معاملة جديدة — أدخل بريد الاستلام');
  },
  'vgs-email':function(){
    var s=vgsState();
    toast('تم إعادة إرسال تقرير المعاملة إلى '+(s.email||'recipient@visa.com'));
    ubsLog('[VGS] Report re-sent to '+(s.email||'recipient@visa.com'));
  },
  'vgs-settle':function(){var s=vgsState();s.step=6;render()},
  'vgs-print':function(){vgsSettlementPDF()},

  /* الوحدة 3 */
  'vdp-ok':function(){var s=vdpState();s.step=4;s.done=false;render()},
  'vdp-enter':function(){
    var s=vdpState(),el=$('#vdpLookup');
    s.lookup=el?el.value.trim():'';
    if(s.lookup&&s.lookup.replace(/\D/g,'').length>=4){s.number=s.lookup.replace(/\s/g,'')}
    s.loading=true;s.cert=null;s.sentPdf=false;render();
    tsLater(function(){
      s.loading=false;
      s.cert=vdpAuthData();
      s.sentPdf=false;
      render();
    },1500);
  },
  'vdp-pdf':function(){vdpDownloadPDF(false)},
  'vdp-new':function(){
    tsClearTimers();
    TS.vdp={step:2,login:'',pass:'',holder:'',number:'',exp:'',approval:'',
      amount:'',currency:'USD',protocol:'101.1',pct:0,busy:false,done:false,lookup:'',loading:false,cert:false};
    render();
  },

  /* الوحدة 4 — Android */
  'pos2-key':function(id){
    var s=pos2State();
    if(id==='cancel'){s.raw='';toast('تم إلغاء العملية');render();return}
    if(id==='ok'){
      if(Number(s.raw||0)<=0){toast('أدخل مبلغاً أكبر من صفر','bad');return}
      s.step='card';render();return;
    }
    if(id==='DEL'||id==='⌫'){s.raw=s.raw.slice(0,-1)}
    else if(s.raw.length<7){s.raw=(s.raw+id).replace(/^0+(?=\d)/,'')}
    render();
  },
  'pos2-back':function(){var s=pos2State();s.step='amount';render()},
  'pos2-cardok':function(){
    var s=pos2State();
    var card=$('#apCard')?$('#apCard').value.replace(/\s/g,''):'';
    var exp=$('#apExp')?$('#apExp').value.trim():'';
    var cvv=$('#apCvv')?$('#apCvv').value.trim():'';
    if(!/^\d{15,16}$/.test(card)||!luhnOk(card)){toast('رقم البطاقة غير صالح (Luhn)','bad');return}
    if(!/^(0[1-9]|1[0-2])\/\d{2}$/.test(exp)){toast('تاريخ الانتهاء يجب أن يكون MM/YY','bad');return}
    if(!/^\d{3,4}$/.test(cvv)){toast('CVV يجب أن يكون 3 أو 4 أرقام','bad');return}
    s.card=card;s.exp=exp;s.cvv=cvv;s.last4=card.slice(-4);
    s.step='connecting';render();
    tsLater(function(){
      if(!pos2State()||pos2State().step!=='connecting')return;
      pos2State().step='sign';render();
    },1600);
  },
  'pos2-clear':function(){
    var cv=$('#sigPad');if(cv&&cv._clear)cv._clear();
  },
  'pos2-signok':function(){
    var cv=$('#sigPad');
    if(cv&&cv._hasSig&&!cv._hasSig()){toast('الرجاء التوقيع أولاً','bad');return}
    var s=pos2State();
    s.appr=String(Math.floor(Math.random()*9e5+1e5));
    s.at=tsNow();
    s.step='approved';render();toast('تمت الموافقة على العملية');
  },
  'pos2-new':function(){
    tsClearTimers();
    TS.pos={step:'amount',raw:'',card:'',exp:'',cvv:'',appr:'',at:'',last4:''};
    render();
  },
  'pos2-print':function(){posReceiptPDF()},

  /* الوحدة 4 — Ingenico */
  'ing-key':function(id){
    var s=ingState();
    if(id==='CANCEL'){s.screen='home';s.buf='';render();return}
    if(id==='CLR'){s.buf='';render();return}
    if(id==='DEL'||id==='⌫'){s.buf=s.buf.slice(0,-1);render();return}
    if(id==='F1'||id==='F2'){toast('وظيفة إضافية في المحاكاة','bad');return}
    if(id==='ENTER'){ingEnter();return}
    if(/^\d$/.test(id)){
      if(s.screen==='home'||s.screen==='receipt'||s.screen==='settle-close'){
        if(id==='4')ingMenu(4);else if(id==='5')ingMenu(5);else if(id==='6')ingMenu(6);
        else if(id==='1')ingMenu(1);else toast('هذه الوظيفة غير متاحة في المحاكاة','bad');
        return;
      }
      s.buf=(s.buf+id).slice(0,s.screen==='pass'?4:10);
      render();
    }
  },
  'ing-menu':function(id){ingMenu(Number(id))},
  'ing-home':function(){var s=ingState();s.screen='home';s.buf='';render()},
  'ts-print-receipt':function(){ingReceiptPDF()}
});
function ingMenu(n){
  var s=ingState();s.buf='';
  if(n===4){s.mode='PREAUTH';s.screen='amt';s.amount='';s.appr='';s.receipt=null}
  else if(n===1){s.mode='SALE';s.screen='amt';s.amount='';s.appr='';s.receipt=null}
  else if(n===5){
    if(!s.appr){toast('نفّذ PREAUTH أولاً للحصول على كود الموافقة','bad');return}
    s.mode='PREAUTH COMPLETE';s.screen='pass';
  }
  else if(n===6){s.screen='settle';s.buf=''}
  render();
}
function ingEnter(){
  var s=ingState();
  if(s.screen==='amt'){
    var amt=Number(s.buf);
    if(!(amt>0)){toast('أدخل مبلغاً صحيحاً','bad');return}
    s.amount=amt;s.buf='';
    if(s.mode==='PREAUTH COMPLETE'){s.screen='code';render();return}
    s.screen='send';render();
    tsLater(function(){
      if(currentId()!=='terminals'||TS.tab!=='m4'||ingState().screen!=='send')return;
      var st=ingState();
      st.appr=String(Math.floor(Math.random()*9e5+1e5));
      st.receipt=ingReceiptData(st.mode,st.amount,st.appr);
      st.screen='receipt';render();
      toast('تمت الموافقة — APPR CODE '+st.appr);
    },1700);
    return;
  }
  if(s.screen==='pass'){
    if(s.buf.length!==4){toast('كلمة المرور 4 أرقام','bad');return}
    s.buf='';s.screen='amt';render();return;
  }
  if(s.screen==='code'){
    if(!s.buf){toast('أدخل كود الموافقة','bad');return}
    s.appr=s.buf;s.receipt=ingReceiptData('PREAUTH COMPLETE',s.amount,s.appr);
    s.buf='';s.screen='receipt';render();
    toast('PREAUTH COMPLETE — تمت الموافقة');
    return;
  }
  if(s.screen==='settle'){
    s.receipt={kind:'SETTLEMENT CLOSE',amount:4218.5,appr:'------',auth:'BATCH',time:tsNow(),
      ref:String(Math.floor(Math.random()*9e5+1e5)),batch:pad2(Math.floor(Math.random()*90+10))+pad2(Math.floor(Math.random()*90+10))};
    s.screen='settle-close';render();toast('SETTLEMENT CLOSE — تمت التسوية');
    return;
  }
  if(s.screen==='amt'||s.screen==='home')return;
}
Object.assign(FORMS,{
  vgsEmail:function(f){
    var s=vgsState();
    var v=(f.elements.email.value||'').trim();
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+/.test(v.split(',')[0].trim())){toast('أدخل بريداً إلكترونياً صحيحاً','bad');return}
    s.email=v;s.step=2;s.validating=false;render();
  },
  vgsTransfer:function(f){
    var s=vgsState();
    s.receiver=(f.elements.receiver.value||'').trim();
    s.sender=(f.elements.sender.value||'').trim();
    s.network=f.elements.network.value;
    s.currency=f.elements.currency.value;
    s.amount=(f.elements.amount.value||'').trim();
    if(!(Number(s.amount)>0)){toast('أدخل مبلغاً صحيحاً','bad');return}
    if(!s.receiver||!s.sender){toast('أدخل عنواني المستلم والمرسل','bad');return}
    vgsNewTxn();
    s.step=4;s.running=false;render();
  },
  vdpLogin:function(f){
    var s=vdpState();
    s.login=(f.elements.login.value||'').trim();
    s.pass=f.elements.pass.value||'';
    if(!s.login||!s.pass){toast('أدخل بيانات الدخول','bad');return}
    s.step=2;render();toast('مرحباً '+s.login+' — تم تسجيل الدخول');
  },
  vdpForm:function(f){
    var s=vdpState();
    s.holder=(f.elements.holder.value||'').trim();
    s.number=(f.elements.number.value||'').replace(/\s/g,'');
    s.exp=(f.elements.exp.value||'').trim();
    s.approval=(f.elements.approval.value||'').trim();
    s.amount=(f.elements.amount.value||'').trim();
    s.currency=f.elements.currency.value;
    s.protocol=f.elements.protocol.value;
    if(!/^\d{13,19}$/.test(s.number)){toast('رقم البطاقة غير صالح','bad');return}
    if(!/^(0[1-9]|1[0-2])\/\d{2}$/.test(s.exp)){toast('التاريخ يجب أن يكون MM/YY','bad');return}
    if(!(Number(s.amount)>0)){toast('أدخل المبلغ','bad');return}
    s.step=3;s.pct=0;s.busy=false;s.done=false;render();
  }
});

/* ================= 9. التشغيل ================= */

/* ================= 9. التشغيل ================= */
function showApp(){
  buildNav();
  render();
  window.addEventListener('hashchange',render);
  var h=document.getElementById('hamburger');
  if(h)h.addEventListener('click',function(){document.getElementById('sidebar').classList.toggle('open')});
}
(async function boot(){
  try{
    await loadData();
    showApp();
  }catch(e){
    if(e&&e.message==='unauthorized')return;
    document.body.innerHTML='<div style="padding:40px;text-align:center;font-family:Tahoma">'+
      'تعذر تحميل البيانات. <a href="/login" style="color:#22d3ee">إعادة تسجيل الدخول</a></div>';
  }
})();
