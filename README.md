# GST Invoice Manager (Cloud Synced)

A responsive GST invoicing, tax calculation, reporting, and accounting web application backed by **Supabase Authentication** and a **PostgreSQL database** with strict per-user Row-Level Security (RLS).

## Project Files

- [index.html](index.html) — Auth screens (Login, Sign Up, Forgot/Reset Password), Business Setup, Dashboard, Invoices, Customers, HSN/SAC Library, Credit/Debit Notes, Design Gallery, Reports, and Business Settings.
- [styles.css](styles.css) — Cashify teal/navy responsive theme, mobile navigation drawer, auth card styles, and 10 distinct invoice layout variants.
- [config.js](config.js) — Public Supabase project URL and publishable API key.
- [db.js](db.js) — Supabase Auth and PostgreSQL data access layer (`businesses`, `customers`, `hsn_codes`, `invoices`, `invoice_items`, `invoice_payments`, `credit_debit_notes`, plus atomic `save_invoice_with_items` RPC and legacy localStorage/JSON backup import).
- [app.js](app.js) — Application logic, GST calculations (CGST/SGST/IGST/Cess), invoice preview & A4 print, GSTR-1 working export, and drilldown analytics.
- [server.ps1](server.ps1) — Built-in Windows PowerShell local static server (`http://localhost:8080`).

## Run Locally (Windows)

Open PowerShell in this folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\server.ps1
```

Then open **http://localhost:8080** in your browser.

## Supabase Auth Redirect URL Tip

If email confirmation or password reset links are used during local testing, make sure `http://localhost:8080/**` is added under **Authentication → URL Configuration → Redirect URLs** in your Supabase Dashboard.
