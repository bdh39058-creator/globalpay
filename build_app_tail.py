# ---------------------------------------------------------------
# المرحلة الثانية من بناء الواجهة: تُلحق بما قبلها في build_app.py
# ---------------------------------------------------------------
import re, json, pathlib

root = pathlib.Path(__file__).resolve().parent
src = (root / 'files/GlobalPay.html').read_text(encoding='utf-8')

css = src.split('<style>', 1)[1].split('</style>', 1)[0].strip()

helpers = re.search(r"var FX = \{.*?\nfunction badge\(st\)\{[^\n]*\n", src, re.S).group(0)
sections = re.search(r"var SECTIONS=\[.*?\n\];\n", src, re.S).group(0)
nav_and_tools = re.search(r"var FILTERS=\{.*?\n/\* ================= 6\. الصفحات", src, re.S).group(0)
nav_and_tools = nav_and_tools.rsplit('/*', 1)[0]
views = re.search(r"/\* ---- 6\.1 الرئيسية ---- \*/.*?\n/\* ================= 7\. ماكينة الدفع", src, re.S).group(0)
views = 'var VIEWS={},AFTER={};\n' + views.rsplit('/*', 1)[0]
pos = re.search(r"var POS=\{.*?\n/\* ================= 8\. الأحداث ================= \*/", src, re.S).group(0)
pos = pos.replace('/* ================= 8. الأحداث ================= */', '')
events = re.search(r"document\.addEventListener\('click',function\(e\)\{.*?\n/\* ================= 8\.5", src, re.S).group(0)
events = events.rsplit('/*', 1)[0]
terminals = src.split('/* ================= 8.5', 1)[1]
terminals = ('/* ================= 8.5' + terminals).split('</script>', 1)[0].replace("load();\ninitGate();\n", "")

tail = r"""

asyncy_MARKER
"""

prologue = (root / 'build/part_prologue.js').read_text(encoding='utf-8')
settings_view = (root / 'build/part_settings_view.js').read_text(encoding='utf-8')
actions = (root / 'build/part_actions.js').read_text(encoding='utf-8')
epilogue = (root / 'build/part_epilogue.js').read_text(encoding='utf-8')

idx = views.find('/* ---- 6.9 الإعدادات ---- */')
assert idx > 0, 'settings marker missing'
views = views[:idx] + settings_view

views = views.replace('كل مزود يُربط بمفتاح API الخاص بحسابك الرسمي. المفاتيح تُخزَّن مشفّرة على جهازك فقط.',
  'كل مزود يُربط بحسابك الرسمي ومفاتيحه تُحفظ على السيرفر كأسرار. لا يتم أي اتصال قبل إضافة المفاتيح.')
terminals = terminals.replace("'[AUTH] Real provider mode is enabled and waiting for a valid live credential set.'", "'[SIM] Sandbox simulation — no live provider credentials configured.'")
terminals = terminals.replace('<b>اتصال حقيقي</b>', '<b>وضع المحاكاة</b>')
terminals = terminals.replace('<p>جاهز للدفع الحقيقي</p>', '<p>تدريب فقط — لا يتحرك أي مال</p>')
terminals = terminals.replace('<p dir="ltr">Real provider mode is enabled and waiting for a valid live credential set.</p>', '<p dir="ltr">Simulation mode: no live provider connection.</p>')

app_js = "\n".join([prologue, helpers.strip(), sections.strip(), nav_and_tools.strip(), views.strip(), pos.strip(), actions.strip(), events.strip(), terminals.strip(), epilogue])
(root / 'worker/public/app.js').write_text(app_js, encoding='utf-8')
print('styles bytes:', len(css))
print('app.js bytes:', len(app_js))
