# GlobalPay

Payments dashboard system: Cloudflare Worker API + static dashboard UI (customers, terminals, transactions, invoices, wallet, providers).

> المستودع الآن كامل: كل ملفات الكود والصور وملفات PDF موجودة داخله. ملف `IMPORT-REPORT.md` يحتوي بصمات SHA-256 لكل ملف تم استيراده.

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

## import-assets workflow

`.github/workflows/import-assets.yml` ينزّل الأرشيف الكامل (`globalpay-project.zip`) ثم يستورد كل ملف فيه إلى المستودع (كود + صور + PDF)، ويولّد `IMPORT-REPORT.md` بعدد الملفات وبصمات SHA-256. يمكن تشغيله يدوياً من تبويب Actions عند تحديث الأرشيف.
