# RescueLoop

Turning Food Surplus into Social Impact.

A full-stack prototype for reducing surplus-food waste by connecting food donors (caterers) with NGOs and community kitchens. The application helps donors list available food, ranks eligible receivers, routes offers, tracks collection and delivery, and records impact.

> **Project status:** Academic / hackathon prototype using synthetic demo personas and local SQLite data. It is not a production food-safety, identity-verification, or logistics service.

## Highlights

- Caterer and receiver demo workflows.
- Donation lifecycle tracking: posted, offered, claimed, collected, delivered, expired, cancelled, and unplaced.
- Receiver ranking using a transparent weighted score:
  - Distance: 30%
  - Pickup timing: 25%
  - Quantity fit: 25%
  - Receiver urgency: 20%
- Great-circle distance calculation using the Haversine formula.
- Offer expiry, decline handling, and escalation to the next eligible receiver.
- Status history, notifications, and audit records.
- Impact dashboard for delivered food and estimated meals saved.
- Automated tests for matching, claims, workflow, sessions, and impact calculations.

## Tech stack

- **Framework:** Next.js 16 (App Router)
- **Language:** TypeScript
- **UI:** React 19, Tailwind CSS 4
- **Database:** SQLite for local development
- **ORM:** Prisma 6
- **Tests:** Vitest

## Requirements

- Node.js 20.9 or newer (Node.js 22 LTS recommended)
- npm
- Git

## Run locally

1. Clone the repository and enter the project directory:

   ```bash
git clone https://github.com/piyush4569132a-png/rescueloop.git
cd rescueloop
   ```

2. Install dependencies:

   ```bash
   npm ci
   ```

3. Create your local environment file:

   ```bash
   cp .env.example .env
   ```

   On Windows PowerShell, use:

   ```powershell
   Copy-Item .env.example .env
   ```

4. Set `SESSION_SECRET` in `.env` to a random value of at least 32 characters. For example, generate one with:

   ```bash
   openssl rand -base64 48
   ```

   Keep `.env` private. Never commit it or paste its values into issues or chat.

5. Generate the Prisma client and create the local database:

   ```bash
   npm run db:generate
   npm run db:push
   ```

6. Seed synthetic demo data:

   ```bash
   npm run db:seed
   ```

   **Warning:** The seed script deletes and recreates all rows in the configured local SQLite database. It refuses non-local database URLs and production mode. Do not point it at real or shared data.

7. Start the development server:

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

## Useful commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the local development server |
| `npm run build` | Create a production build |
| `npm run start` | Start the production build locally |
| `npm run lint` | Run ESLint |
| `npm test` | Run the Vitest test suite |
| `npm run db:generate` | Generate the Prisma client |
| `npm run db:push` | Apply the Prisma schema to the configured SQLite database |
| `npm run db:seed` | Reset and seed the local demo database |

## How matching works

The matching engine first excludes receivers that are inactive, have invalid need data, or cannot reach the donation before its pickup deadline (including the configured pickup buffer). Eligible receivers are then scored on four weighted dimensions: distance (30), timing (25), quantity fit (25), and urgency (20). Results are ranked by total score, with distance and receiver ID used as deterministic tie-breakers.

The default scoring parameters are in `src/lib/matching/config.ts`; the calculation is in `src/lib/matching/scoring.ts`.

## Main project structure

```text
prisma/
  schema.prisma          # Data model
scripts/
  seed-demo.ts           # Local synthetic demo data (destructive reset)
src/
  app/                   # Next.js pages and server actions
  components/            # Shared UI components
  lib/
    matching/            # Matching configuration and scoring
    auth.ts              # Signed demo session cookie
    claims.ts             # Claim, collection, and delivery lifecycle
    workflow.ts           # Donation workflow and escalation
    impact.ts             # Impact calculations
    *.test.ts             # Automated tests
```

## Important demo and security notes

- The current sign-in screen intentionally allows selecting a seeded caterer or receiver persona **without a password**. This is convenient for a local demonstration, but anyone who can access a publicly deployed demo can impersonate those demo personas.
- Do not use this demo sign-in approach for real users or real donations. A production release needs proper identity/authentication, role provisioning, account recovery, rate limiting, and operational monitoring.
- The application displays a notice that it does not certify food safety. A real-world service would need food-handling rules, traceability, partner verification, and clear operational responsibility.
- SQLite is configured for local development. A hosted multi-user deployment needs a suitable persistent database and deployment-specific Prisma configuration.
- `SESSION_SECRET` must be unique and private for each environment.
- `.env`, database files, build output, dependency folders, caches, and local logs are intentionally excluded from the repository.

## Current limitations / next steps

- Replace demo persona sign-in with real authentication before public production use.
- Add role-aware onboarding and admin approval for caterers and receiver organisations.
- Move from local SQLite to a managed persistent database for hosted multi-user use.
- Add automated deployment checks and environment-specific database migrations.
- Add end-to-end browser tests and accessibility checks.
- Add verified operational procedures for food safety, pickup, handover, and incident handling.

## Disclaimer

This repository is a learning and demonstration project. Matching scores are decision-support estimates, not guarantees of delivery or food safety. Meal counts on the impact dashboard are estimates.
