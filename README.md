# Flowering Stories — E-commerce App

A full-stack e-commerce platform for selling flowers, books, and stationery,
built with Next.js and TypeScript.

## Live Demo

[flowering-stories-app-ecommerce-app.vercel.app](https://flowering-stories-app-ecommerce-app.vercel.app)

## Tech Stack

- **Framework:** Next.js (App Router), TypeScript
- **Database:** MongoDB, Mongoose
- **Payments:** Stripe
- **Auth:** Middleware-based route protection
- **Monitoring:** Sentry (client + server + edge)
- **Testing:** Jest
- **Styling:** Tailwind CSS
- **Deployment:** Vercel

## Features

- Product catalogue for flowers, books, and stationery
- Shopping cart with React Context
- Stripe payment integration
- Admin panel for managing products and content
- Route protection via Next.js middleware
- Error monitoring with Sentry
- Unit tests with Jest

## Running Locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Environment Variables

Create a `.env.local` file with:

MONGODB_URI=your_mongodb_connection_string
STRIPE_SECRET_KEY=your_stripe_secret_key
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=your_stripe_publishable_key
SENTRY_DSN=your_sentry_dsn


## Author

Alin-Viorel Ciobanu — [LinkedIn](https://www.linkedin.com/in/alin-viorel-ciobanu-84b06b269/)
| [GitHub](https://github.com/CiobanuAlinViorel)
