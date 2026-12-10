<div align="center">

<img src="assets/snowfall-hero.svg" alt="Rentify - Rent Everything. Anytime." width="100%" />

<br />

**Rent Everything. Anytime.**

A modern full-stack product rental platform where owners list products and customers rent them by day, week, or month.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://reactjs.org/)
[![MongoDB](https://img.shields.io/badge/MongoDB-6-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)

[Features](#features) · [Tech Stack](#tech-stack) · [Getting Started](#getting-started) · [API](#api-endpoints) · [Security](#security) · [Contributing](#contributing)

<br />

<img src="assets/snowfall.svg" alt="snowfall" width="100%" />

</div>

---

## Table of Contents

- [About the Project](#about-the-project)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Project Structure](#project-structure)
- [API Endpoints](#api-endpoints)
- [Security](#security)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)
- [Contact](#contact)

---

## About the Project

**Rentify** is a product rental marketplace built on one simple idea: **rent everything**.

From cameras, bikes, tools, and furniture to event equipment, electronics, and appliances, Rentify is intended to let product owners list items and customers rent them on a daily, weekly, or monthly basis. Renting should be as easy as buying, and Rentify aims to make it simple, secure, and affordable.

> **Project status:** This repository currently contains the initial project scaffold and configuration. The application entry points, API routes, and marketplace features described below are planned and are not implemented yet.

### Why Rentify

| Benefit | Description |
|---------|-------------|
| **Rent everything** | List and rent products, from tools to furniture to event gear |
| **Save money** | Rent instead of buying rarely-used items |
| **Eco-friendly** | Share resources and reduce waste |
| **Secure** | Build toward verified users, secure payments, and rental agreements |
| **Convenient** | Manage rentals from anywhere |

---

## Features

The following capabilities are planned:

### For Customers

- Search and filter products by category, location, price, and availability
- Availability calendar
- Secure online payments (Stripe / Razorpay)
- Ratings and reviews
- Booking history and rental tracking
- Pickup and delivery options

### For Product Owners

- Create product listings with images, descriptions, and pricing
- Manage availability and bookings
- Earnings dashboard and rental analytics
- Verification and trust badges

### For Admins

- User and product moderation
- Platform analytics
- Category and pricing management

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| **Frontend** | Next.js, React, Tailwind CSS |
| **Backend** | Node.js, Express.js |
| **Database** | MongoDB with Mongoose |
| **Authentication** | JWT |
| **Payments** | Stripe (planned) |
| **File Storage** | Cloudinary (planned) |
| **Deployment** | Vercel / Render / Docker (options) |

---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) (v18 or higher)
- [npm](https://www.npmjs.com/)
- [MongoDB](https://www.mongodb.com/) (local or MongoDB Atlas, when running the API)
- [Git](https://git-scm.com/)

### Installation

1. **Clone the repository**

   ```bash
   git clone https://github.com/vibhut-iitm/rentify.git
   cd rentify
   ```

2. **Install backend dependencies**

   ```bash
   cd backend
   npm install
   cp .env.example .env
   ```

3. **Install frontend dependencies** (in a separate terminal, from the repository root)

   ```bash
   cd frontend
   npm install
   cp .env.example .env.local
   ```

4. **Run the application**

   The scaffold does not yet include `backend/src/server.js`, so the backend start scripts will work after that entry point is implemented. Start the frontend development server with:

   ```bash
   cd frontend
   npm run dev
   ```

   Then open [http://localhost:3000](http://localhost:3000).

---

## Environment Variables

### Backend (`backend/.env`)

| Variable | Description | Example |
|----------|-------------|---------|
| `PORT` | Server port | `5000` |
| `NODE_ENV` | Environment | `development` |
| `MONGO_URI` | MongoDB connection string | `mongodb://localhost:27017/rentify` |
| `JWT_SECRET` | Secret for signing JWTs | `replace_with_a_long_random_string` |
| `JWT_EXPIRES_IN` | JWT expiry duration | `7d` |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name | `your_cloud_name` |
| `CLOUDINARY_API_KEY` | Cloudinary API key | `your_api_key` |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret | `your_api_secret` |
| `STRIPE_SECRET_KEY` | Stripe secret key | `sk_test_your_key` |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook secret | `whsec_your_secret` |

### Frontend (`frontend/.env.local`)

| Variable | Description | Example |
|----------|-------------|---------|
| `NEXT_PUBLIC_API_URL` | Backend API base URL | `http://localhost:5000/api` |
| `NEXT_PUBLIC_STRIPE_PUBLIC_KEY` | Stripe publishable key | `pk_test_your_key` |

> **Note:** Never commit `.env` files. They are excluded via `.gitignore`.

---

## Project Structure

```text
rentify/
├── assets/
│   ├── snowfall.svg
│   └── snowfall-hero.svg
├── backend/
│   ├── src/
│   │   ├── config/
│   │   ├── controllers/
│   │   ├── middleware/
│   │   ├── models/
│   │   ├── routes/
│   │   ├── utils/
│   │   └── server.js
│   ├── .env.example
│   └── package.json
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── hooks/
│   │   ├── services/
│   │   ├── store/
│   │   └── styles/
│   ├── .env.example
│   └── package.json
├── .gitignore
├── CONTRIBUTING.md
├── LICENSE
└── README.md
```

---

## API Endpoints

The following endpoints are planned; they are not available in the current scaffold.

### Authentication

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/auth/register` | Register a new user |
| `POST` | `/api/auth/login` | Authenticate a user |
| `GET` | `/api/auth/me` | Get the current user profile |

### Products

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/products` | List rentable products |
| `GET` | `/api/products/:id` | Get a product by ID |
| `POST` | `/api/products` | Create a product listing (owner only) |
| `PUT` | `/api/products/:id` | Update a product (owner only) |
| `DELETE` | `/api/products/:id` | Remove a product (owner only) |

### Rentals

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/rentals` | Create a rental booking |
| `GET` | `/api/rentals` | List the current user's rentals |
| `PATCH` | `/api/rentals/:id/cancel` | Cancel a rental |

---

## Security

### Password Hashing

- Use **bcrypt** (cost factor 12) or **argon2id** for password hashing.
- Never store passwords in plaintext.
- Never use MD5, SHA-1, or raw SHA-256 for passwords.

```javascript
const bcrypt = require('bcrypt');

const hash = await bcrypt.hash(plainPassword, 12);
const isMatch = await bcrypt.compare(plainPassword, hash);
```

### Tokens and API Keys

```javascript
const crypto = require('crypto');

const token = crypto.randomBytes(32).toString('hex');
const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
```

### JWT and Hashing Guidelines

- Sign JWTs with a secure algorithm and strong, environment-based secrets.
- Set appropriate expiry times and support refresh tokens when needed.
- Store password-reset and API tokens as hashes in the database.

| Purpose | Recommended Approach |
|---------|----------------------|
| User passwords | bcrypt or argon2id |
| JWT signing | HMAC-SHA256 with a strong secret |
| Password-reset and API tokens | SHA-256 (store the hash, not the token) |
| File and image integrity | SHA-256 |
| Deprecated and unsafe | MD5, SHA-1 |

### General Best Practices

- Always use HTTPS in production.
- Validate and sanitize user input.
- Rate-limit authentication and payment endpoints.
- Keep dependencies updated and run `npm audit` regularly.

---

## Roadmap

- [ ] User authentication
- [ ] Product listing and search
- [ ] Booking and availability calendar
- [ ] Payment integration
- [ ] Email and SMS notifications
- [ ] In-app chat between owner and renter
- [ ] Mobile application (React Native)
- [ ] AI-based recommendations

---

## Contributing

1. Fork the project.
2. Create a feature branch (`git checkout -b feature/amazing-feature`).
3. Commit your changes (`git commit -m "feat: add amazing feature"`).
4. Push to the branch (`git push origin feature/amazing-feature`).
5. Open a Pull Request.

Please read [CONTRIBUTING.md](CONTRIBUTING.md) for details.

---

## License

Distributed under the **MIT License**. See [LICENSE](LICENSE) for more information.

---

## Contact

**Vibhanshu Tiwari**

- GitHub: [@vibhut-iitm](https://github.com/vibhut-iitm)

Project Link: [https://github.com/vibhut-iitm/rentify](https://github.com/vibhut-iitm/rentify)

---

<div align="center">

<img src="assets/snowfall.svg" alt="snowfall" width="100%" />

**Rentify - Rent Everything. Anytime.**

If you find this project useful, please consider giving it a star.

</div>
