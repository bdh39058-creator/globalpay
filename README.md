# GlobalPay

Payments dashboard system: Cloudflare Worker API + static dashboard UI (customers, terminals, transactions, invoices, wallet, providers).

> الكود الكامل للمشروع موجود كأرشيف في `globalpay-project.zip` (80 ملفاً، بدون `node_modules`).

## Project layout

```
worker/            # Cloudflare Worker (API + assets)
  src/index.js     # server / API routes
  public/          # built dashboard (app.html, app.css, app.js)
  package.json     # wrangler + build scripts
  deploy.json      # deployment manifest (entrypoint + assets)
  wrangler.local.jsonc
site/public/       # original single-file UI
files/             # screenshots, sample PDFs and the project archive
```

## Run locally

```bash
cd worker
npm install
npx wrangler dev --config wrangler.local.jsonc
```

## Deploy

Production: https://globalpay-system-5ejd04.freebuff.site

Keep secrets out of the repo: no API keys, merchant credentials or `.dev.vars` files are committed.

## Notes

- Deposits stay `pending` until an admin confirms them; withdrawals are marked `paid` with a reference. No automatic success messages are generated for money that was not actually received.
- Terminal Suite (UBS vPOS / Ingenico) requires a real `TID` and host keys from the bank; without them the section runs in simulation mode only.

## ملفات لم تُرفع بعد / Not pushed yet

هذه الملفات الكبيرة لم تُرفع عبر واجهة GitHub API وتوجد داخل `globalpay-project.zip` فقط:

- `worker/src/index.js` (سيرفر الـ Worker)
- `worker/public/app.js` (واجهة اللوحة المبنية)
- `files/GlobalPay.html` و`site/public/index.html` (تصميم الموقع الأصلي)
- `build_app.py` (سكربت بناء الواجهة)
- `worker/package-lock.json` و`app/package-lock.json` (تُولَّد بـ `npm install`)

الصور ولقطات الشاشة وملفات PDF أيضاً داخل الأرشيف فقط.
