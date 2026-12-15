# Neon persistence migration

This change keeps the existing local JSON database for development and uses Neon PostgreSQL when `DATABASE_URL` is set.

## Before switching production

1. Add `DATABASE_URL` to the Render backend service environment variables. Use Neon's pooled connection string and keep the value secret.
2. Do not deploy the new code until the database has been populated.
3. Put a copy of the existing JSON export at `backend/data/db.json` in a local checkout, or set `MIGRATION_FILE` to its path.
4. From the repository root, run `npm install`, then `npm run data:migrate`. The migration refuses to overwrite non-empty Neon portfolio data and leaves the source JSON untouched.
5. Verify the migration counts and test public API and admin CRUD before switching the live service.

## Storage behavior

- Portfolio records are stored as one JSONB document in the Neon `portfolio_state` table. This minimizes schema changes and preserves the current CMS data shape.
- Admin image uploads are stored in the Neon `portfolio_uploads` table as BYTEA and served from `/api/uploads/:id`.
- Local development without `DATABASE_URL` continues to use `backend/data/db.json`.
- The image upload limit remains 5 MB per file. Keep images optimized because database storage is limited by the Neon plan.

## Important deployment note

Render Free has an ephemeral filesystem. Do not rely on local files for production data or uploads. Keep the existing production deployment unchanged until the Neon connection string is configured and the migration has been verified. Never commit `.env`, database connection strings, passwords, or exported production data.
