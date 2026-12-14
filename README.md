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

## KYC review

Tenant accounts submit an identity document from the Tenant workspace. Platform admins can review, approve, or reject KYC requests directly in the Admin Dashboard; a separate KYC admin account is not needed. Sign in with the administrator account and open `/admin` to review submitted documents. Uploaded files are stored under `server/private-uploads/` and are excluded from Git.

## Validation

The server integration tests expect the demo marketplace listing. To run them, use a disposable database only: `npm run db:seed` clears existing Rentify records before adding the demo data.

```powershell
npm run db:seed
npm test -w server
npm run build
```

## Security

Never commit `server/.env`, database credentials, or local cookie files. Rotate credentials if they have been pasted into chat or source-control history.
