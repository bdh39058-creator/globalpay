/* وحدات نقدية صحيحة (سنتات) لتجنّب أخطاء الفاصلة العائمة،
   وقواعد التحقق من عناوين الاستلام. كل المبالغ تُخزَّن كأعداد صحيحة = 1/100. */

export const CURRENCIES = {
  USD: { label: 'دولار أمريكي / US Dollar', symbol: '$', decimals: 2 },
  ILS: { label: 'شيكل / Israeli Shekel', symbol: '₪', decimals: 2 },
  EUR: { label: 'يورو / Euro', symbol: '€', decimals: 2 },
  USDT: { label: 'USDT (Tether)', symbol: '₮', decimals: 2 }
};

/* الشبكات المدعومة لسحب USDT — العملة واحدة فلا يوجد تحويل عملات مخفي */
export const NETWORKS = {
  USDT_TRC20: { label: 'USDT — TRC20 (Tron)', currency: 'USDT', re: /^T[1-9A-HJ-NP-Za-km-z]{33}$/, hint: 'عنوان Tron يبدأ بحرف T وطوله 34 حرفاً' },
  USDT_ERC20: { label: 'USDT — ERC20 (Ethereum)', currency: 'USDT', re: /^0x[a-fA-F0-9]{40}$/, hint: 'عنوان Ethereum يبدأ بـ 0x وطوله 42 حرفاً' },
  USDT_BEP20: { label: 'USDT — BEP20 (BNB Chain)', currency: 'USDT', re: /^0x[a-fA-F0-9]{40}$/, hint: 'عنوان BNB Chain يبدأ بـ 0x وطوله 42 حرفاً' }
};

export const DEPOSIT_METHODS = {
  binance_pay: 'Binance Pay',
  bybit: 'Bybit',
  trust_wallet: 'Trust Wallet',
  bank_transfer: 'حوالة بنكية / Bank transfer',
  card: 'بطاقة / Card',
  other: 'أخرى / Other'
};

export const MIN_WITHDRAW_CENTS = (function () {
  const n = Number(process.env.WITHDRAW_MIN_CENTS);
  return Number.isInteger(n) && n > 0 ? n : 1000; // 10.00 افتراضياً
})();

export const FEE_PERCENT = (function () {
  const n = Number(process.env.WITHDRAW_FEE_PERCENT);
  return Number.isFinite(n) && n >= 0 && n <= 10 ? n : 1; // 1% افتراضياً
})();

export function isCurrency(code) {
  return Object.prototype.hasOwnProperty.call(CURRENCIES, String(code || '').toUpperCase());
}

/* "125.50" -> 12550 ؛ يعيد null لأي مدخل غير صالح (سالب، كسور أكثر من منزلتين، حروف) */
export function parseMinor(input) {
  const s = String(input == null ? '' : input).trim();
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) return null;
  const parts = s.split('.');
  const frac = (parts[1] || '').padEnd(2, '0');
  const cents = Number(parts[0]) * 100 + Number(frac);
  if (!Number.isSafeInteger(cents) || cents <= 0) return null;
  return cents;
}

export function formatMinor(cents) {
  return (Number(cents || 0) / 100).toFixed(2);
}

/* عمولة السحب، مع ضمان أن الصافي يبقى أكبر من صفر */
export function feeFor(cents, pct) {
  if (cents <= 0) return 0;
  const f = Math.round((cents * pct) / 100);
  return Math.min(f, Math.max(0, cents - 1));
}
