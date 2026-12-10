# Rentify

Rentify is a product rental platform for listing, discovering, and renting products. This repository contains the initial project scaffold for a React frontend and a Node.js/Express API backed by MongoDB.

## Repository structure

```text
rentify/
├── assets/
│   ├── snowfall.svg
│   └── snowfall-hero.svg
├── backend/
│   ├── .env.example
│   └── package.json
├── frontend/
│   ├── .env.example
│   └── package.json
├── .gitignore
├── CONTRIBUTING.md
├── LICENSE
└── README.md
```

## Prerequisites

- Node.js 20 or newer
- npm
- MongoDB, if you're running the API against a local database

## Setup

Install each app's dependencies separately:

```bash
cd backend && npm install
cp .env.example .env
```

In another terminal:

```bash
cd frontend && npm install
cp .env.example .env
```

Update the environment values as needed. Start the API with `npm run dev` from `backend/`, and start the frontend with `npm run dev` from `frontend/`.

> This is a structure and configuration scaffold. Application entry points and product features are not included yet.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines.
