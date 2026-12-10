<div align="center">

<img src="https://imgs.search.brave.com/G0XEmeR5yNbN-R9qX71ueN4hQ85y8sURwQq9aPNi8l0/rs:fit:860:0:0:0/g:ce/aHR0cHM6Ly90My5m/dGNkbi5uZXQvanBn/LzA2LzU4LzM4LzY2/LzM2MF9GXzY1ODM4/NjYxNV9yOTVFRU9V/dnNwcDRvbmtqMndY/aVNOMHNETHNCQmZj/di5qcGc" alt="Rentify - Rent Everything. Anytime." width="100%" />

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
  - [Prerequisites](#prerequisites)
  - [Installation](#installation)
  - [Running the Application](#running-the-application)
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

**Rentify** is a full-stack rental marketplace built on one simple idea: **rent everything**.

From cameras, bikes, tools, and furniture to event equipment, electronics, and appliances, Rentify
lets product owners list anything they own and lets customers rent it on a daily, weekly, or
monthly basis. Renting should be as easy as buying, and Rentify makes it simple, secure, and
affordable.

### Why Rentify

| Benefit | Description |
|---------|-------------|
| **Rent everything** | List and rent any product, from tools to furniture to event gear |
| **Save money** | Rent instead of buying rarely-used items |
| **Eco-friendly** | Share resources and reduce waste |
| **Secure** | Verified users, secure payments, and rental agreements |
| **Convenient** | Book and manage rentals from anywhere |

---

## Features

### For Customers

- Search and filter **any product** by category, location, price, and availability
- Real-time availability calendar
- Secure online payments (Stripe / Razorpay)
- Ratings and reviews
- Booking history and rental tracking
- Pickup and delivery options

### For Product Owners

- List **anything you own** with images, description, and pricing
- Manage availability and bookings
- Earnings dashboard
- Rental analytics
- Verification and trust badges

### For Admins

- User and product moderation
- Platform analytics
- Category and pricing management

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| **Frontend** | React / Next.js, Tailwind CSS |
| **Backend** | Node.js, Express.js |
| **Database** | MongoDB / PostgreSQL |
| **Authentication** | JWT / OAuth 2.0 |
| **Payments** | Stripe / Razorpay |
| **File Storage** | Cloudinary / AWS S3 |
| **Deployment** | Vercel / Render / Docker |

---

## Getting Started

### Prerequisites

Ensure the following are installed on your machine:

- [Node.js](https://nodejs.org/) (v18 or higher)
- [npm](https://www.npmjs.com/) or [yarn](https://yarnpkg.com/)
- [MongoDB](https://www.mongodb.com/) (local instance or MongoDB Atlas)
- [Git](https://git-scm.com/)

### Installation

1. **Clone the repository**

   ```bash
   git clone https://github.com/your-username/rentify.git
   cd rentify
   ```

2. **Install backend dependencies**

   ```bash
   cd backend
   npm install
   ```

3. **Install frontend dependencies**

   ```bash
   cd ../frontend
   npm install
   ```

4. **Configure environment variables**

   ```bash
   cp backend/.env.example backend/.env
   cp frontend/.env.example frontend/.env.local
   ```

   See [Environment Variables](#environment-variables) for details.

### Running the Application

Start the backend server:

```bash
cd backend
npm run dev
```

In a separate terminal, start the frontend:

```bash
cd frontend
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and start renting everything.

---

## Environment Variables

### Backend (`backend/.env`)

| Variable | Description | Example |
|----------|-------------|---------|
| `PORT` | Server port | `5000` |
| `NODE_ENV` | Environment | `development` |
| `MONGO_URI` | MongoDB connection string | `mongodb://localhost:27017/rentify` |
| `JWT_SECRET` | Secret for signing JWTs | `a_long_random_string` |
| `JWT_EXPIRES_IN` | JWT expiry duration | `7d` |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name | `your_cloud_name` |
| `CLOUDINARY_API_KEY` | Cloudinary API key | `your_api_key` |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret | `your_api_secret` |
| `STRIPE_SECRET_KEY` | Stripe secret key | `sk_test_...` |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook secret | `whsec_...` |

### Frontend (`frontend/.env.local`)

| Variable | Description | Example |
|----------|-------------|---------|
| `NEXT_PUBLIC_API_URL` | Backend API base URL | `http://localhost:5000/api` |
| `NEXT_PUBLIC_STRIPE_PUBLIC_KEY` | Stripe publishable key | `pk_test_...` |

> **Note:** Never commit `.env` files. They are excluded via `.gitignore`.

---

## Project Structure

```
rentify/
├── assets/                  # Banner and animated SVG assets
│   ├── banner.svg
│   └── snowfall.svg
├── backend/
│   ├── src/
│   │   ├── config/          # Database, Cloudinary, environment config
│   │   ├── controllers/     # Route handlers
│   │   ├── middleware/      # Authentication and error handling
│   │   ├── models/          # Mongoose models
│   │   ├── routes/          # API routes
│   │   ├── utils/           # Helper functions
│   │   └── server.js        # Application entry point
│   ├── .env.example
│   └── package.json
│
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── components/      # Reusable UI components
│   │   ├── pages/           # Application pages
│   │   ├── hooks/           # Custom React hooks
│   │   ├── services/        # API client functions
│   │   ├── store/           # State management
│   │   └── styles/          # Global styles
│   ├── .env.example
│   └── package.json
│
├── docs/                    # Documentation and API specifications
├── .gitignore
├── LICENSE
└── README.md
```

---

## API Endpoints

### Authentication

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/auth/register` | Register a new user |
| `POST` | `/api/auth/login` | Authenticate a user |
| `GET` | `/api/auth/me` | Get the current user profile |

### Products

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/products` | List all rentable products |
| `GET` | `/api/products/:id` | Get a product by ID |
| `POST` | `/api/products` | List a new product for rent (owner only) |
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

Rentify follows standard security practices. Contributors must adhere to these
guidelines when handling sensitive data.

### Password Hashing

- Use **bcrypt** (cost factor 12) or **argon2id** for password hashing.
- Never store passwords in plaintext.
- Never use MD5, SHA-1, or raw SHA-256 for passwords.

```javascript
const bcrypt = require('bcrypt');

// Hash a password
const hash = await bcrypt.hash(plainPassword, 12);

// Verify a password
const isMatch = await bcrypt.compare(plainPassword, hash);
```

### Tokens and API Keys

- Generate secrets with a cryptographically secure random generator.
- Hash stored tokens with **SHA-256** before saving to the database.

```javascript
const crypto = require('crypto');

// Generate a secure token
const token = crypto.randomBytes(32).toString('hex');

// Hash the token before storing
const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
```

### JWT

- Sign JWTs with **HMAC-SHA256** (the default in `jsonwebtoken`).
- Use strong, environment-based secrets.
- Set short expiry times and support refresh tokens.

### Hashing Guidelines

| Purpose | Recommended Algorithm |
|---------|-----------------------|
| User passwords | bcrypt or argon2id |
| JWT signing | HMAC-SHA256 |
| Password-reset and API tokens | SHA-256 (store hash in DB) |
| File and image integrity | SHA-256 |
| Deprecated and unsafe | MD5, SHA-1 |

### General Best Practices

- Always use HTTPS in production.
- Validate and sanitize all user input.
- Rate-limit authentication and payment endpoints.
- Keep dependencies updated and run `npm audit` regularly.

---

## Roadmap

- [x] User authentication (JWT)
- [x] Product listing and search (rent everything)
- [x] Booking and availability calendar
- [ ] Payment integration
- [ ] Email and SMS notifications
- [ ] In-app chat between owner and renter
- [ ] Mobile application (React Native)
- [ ] AI-based recommendations

---

## Contributing

Contributions are welcome and appreciated.

1. Fork the project
2. Create a feature branch

   ```bash
   git checkout -b feature/amazing-feature
   ```

3. Commit your changes

   ```bash
   git commit -m "Add some amazing feature"
   ```

4. Push to the branch

   ```bash
   git push origin feature/amazing-feature
   ```

5. Open a Pull Request

Please read [CONTRIBUTING.md](CONTRIBUTING.md) for details on our code of conduct
and the process for submitting pull requests.

---

## License

Distributed under the **MIT License**. See the [LICENSE](LICENSE) file for more information.

---

## Contact

**Your Name**

- Twitter: [@yourhandle](https://twitter.com/yourhandle)
- Email: [you@example.com](mailto:you@example.com)

Project Link: [https://github.com/your-username/rentify](https://github.com/your-username/rentify)

---

<div align="center">

<img src="assets/snowfall.svg" alt="snowfall" width="100%" />

**Rentify - Rent Everything. Anytime.**

If you find this project useful, please consider giving it a star.

</div>
