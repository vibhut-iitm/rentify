# Rentify

Unified multi-tenant rental and automated escrow platform built with React, Vite, Tailwind CSS, Express, Prisma, and PostgreSQL.

## Prerequisites

- Node.js 20+
- PostgreSQL (local or hosted)

## Local setup

Open PowerShell in the extracted `rentify` folder, then install the dependencies:

```powershell
npm install
```

Copy the example environment file, then replace the database URL and JWT secret placeholders with your own values:

```powershell
Copy-Item server\.env.example server\.env
```

Edit `server/.env` so `DATABASE_URL` and `DIRECT_URL` connect to your PostgreSQL database and both JWT secrets are unique. Update the admin username and email if needed, and set a unique `ADMIN_PASSWORD` of at least 12 characters.

Apply the schema migrations and create the administrator:

```powershell
npm run db:migrate
npm run admin:create -w server
```

The environment template leaves `ADMIN_PASSWORD` empty so account creation fails until you set your own password.

Start the API and React app:

```powershell
npm run dev
```

- Frontend: http://127.0.0.1:1122
- API: http://localhost:5000
- Health: http://localhost:5000/api/health

## Optional demo data

Only run this against a disposable database: the seed script deletes all existing Rentify users, listings, and related records before creating demo data. Do not run it against a database containing data you want to keep.

```powershell
npm run db:seed
```

For non-destructive sample accounts, use the separate opt-in command below. It creates five demo tenant accounts and three demo landlord accounts with sample listings and flats; existing records are not deleted. The configured password is shared by those accounts, so use this only with a development database and never use `admin@123` in production.

```powershell
$env:DEMO_ACCOUNT_PASSWORD = "admin@123"
npm run demo:seed -w server
Remove-Item Env:\DEMO_ACCOUNT_PASSWORD
```

Tenant logins are `demo.tenant01@rentify.test` through `demo.tenant05@rentify.test`. Landlord logins are `demo.landlord01@rentify.test` through `demo.landlord03@rentify.test`.

## KYC review

Tenant accounts submit an identity document from the Tenant workspace. Platform admins can review, approve, or reject KYC requests directly in the Admin Dashboard; a separate KYC admin account is not needed. Sign in with the administrator account and open `/admin` to review submitted documents. Uploaded files are stored under `server/private-uploads/` and are excluded from Git.

## Admin landlord inventory

Platform admins can open **Landlord Properties** from the marketplace or **Landlord Accounts** from the Admin Dashboard to review and sort landlord, property, and flat details, then print the inventory. The detail reports opened from Admin Dashboard cards also have a **Print report** action; tenant reports include linked landlord, property, and flat information. Deleting a flat requires confirmation; associated room-member, meter-reading, and payment-ledger records are removed, while user accounts and escrow transaction records are retained.

Flat creation prevents repeated form submissions and enforces a normalized unique flat name per floor and property in the API and database, including concurrent submissions.

Platform, landlord, and property member totals count distinct user IDs; if one account is associated with multiple flats, it appears once in aggregate member counts and under each relevant flat in details.

## Monthly invoices and item rentals

Landlords can record rent revisions with an effective date and note; new invoices use the rent effective for that billing month without changing completed bills. Each flat can have one monthly invoice. Its previous meter value comes from the last landlord-verified cycle, current readings cannot be lower, and electricity is calculated at ₹8 per unit. Members submit a simulated payment for the month; it remains awaiting verification until the landlord confirms receipt, and the meter baseline advances only after the month's bills are all verified. The invoice PDF includes member, property, charge, due-date, rent, and meter details; the verified receipt is separate.

Members and landlords can list non-flat items with 1–5 JPG, PNG, or WebP photos (maximum 2 MB per photo), a location, owner terms, and a per-day, per-week, or per-month price. Photos are stored in PostgreSQL; listing responses contain image URLs rather than photo bytes. Rental requests reserve non-overlapping dates and record a simulated payment submission before owner approval. No real payment is processed, and rejected requests do not move funds. Owners and renters can review and print their histories; admins can print all item and request records from **Rental Reports**.

Before deploying a release that includes schema changes, apply committed migrations to the intended PostgreSQL database:

```powershell
npm run db:deploy
```

Configure this command as a pre-deploy/release step or run it once before the new application version starts. Do not use `db:push` against production.

## Validation

The server integration tests expect the demo marketplace listing. To run them, use a disposable database only: `npm run db:seed` clears existing Rentify records before adding the demo data.

```powershell
npm run db:seed
npm test -w server
npm run build
```

## Security

Never commit `server/.env`, database credentials, or local cookie files. Rotate credentials if they have been pasted into chat or source-control history.
