# RP-BANK

**Current release: 1.0.0**

Discord economy and banking bot. This repository contains only the active application, runtime knowledge data, and maintained automated tests. Historical changelogs, old deployment notes, one-off patch scripts, and obsolete patch archives are intentionally excluded.

## Requirements

- Node.js 20 or newer
- Discord application bot token and required environment variables
- Existing database bindings/configuration used by the deployment

## Run

```bash
npm ci
npm start
```

Run tests:

```bash
npm test
```

## Project layout

```text
RP-BANK/
├── index.js              # Application entry point
├── package.json          # Runtime scripts and dependencies
├── package-lock.json     # Locked dependencies
├── src/
│   ├── core/             # Shared utilities, database, logging and Discord REST guard
│   ├── discord/          # Commands, permissions, routing and server integrations
│   ├── economy/          # Currency, treasury, trade, fiscal and union systems
│   ├── ai/               # Ani, agent, analysis and training systems
│   └── features/         # Events, feeds, regional and supporting features
├── data/
│   └── knowledge/        # Active Ani knowledge base
└── tests/                # Automated tests
```

## Deployment

Keep the repository root as the Render Root Directory. Use:

- Build Command: `npm ci`
- Start Command: `npm start`
- Node version: 20 or newer

Set secrets and environment variables in Render's Environment settings; do not commit `.env` files. Run a single application instance unless distributed coordination is implemented for scheduled jobs and Discord events.

## Versioning

This cleaned project starts a new version line at **1.0.0**. There are no historical changelog files in this repository. Update the version in `package.json` when publishing a future release.
