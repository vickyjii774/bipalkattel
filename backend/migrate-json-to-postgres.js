import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool, readDb, writeDb, isPostgresEnabled } from './db.js';

if (!isPostgresEnabled) {
  console.error('Set DATABASE_URL before running the migration.');
  process.exit(1);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(process.env.MIGRATION_FILE || path.join(here, 'data', 'db.json'));
if (!fs.existsSync(source)) {
  console.error(`JSON source file not found: ${source}`);
  process.exit(1);
}
const parsed = JSON.parse(fs.readFileSync(source, 'utf8'));
if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
  throw new Error('Source JSON has an invalid structure.');
}
const client = await getPool().connect();
try {
  await client.query('BEGIN');
  await client.query(`
    CREATE TABLE IF NOT EXISTS portfolio_state (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS portfolio_uploads (
      id TEXT PRIMARY KEY,
      content_type TEXT NOT NULL,
      original_name TEXT NOT NULL,
      data BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  const existing = await client.query('SELECT data FROM portfolio_state WHERE id = 1 FOR UPDATE');
  if (existing.rows.length && Object.keys(existing.rows[0].data || {}).some((key) => {
    const value = existing.rows[0].data[key];
    return Array.isArray(value) ? value.length > 0 : value && typeof value === 'object' ? Object.keys(value).length > 0 : false;
  })) {
    throw new Error('Neon already contains portfolio data. Migration stopped without overwriting it.');
  }
  await client.query(
    'INSERT INTO portfolio_state (id, data, updated_at) VALUES (1, $1::jsonb, NOW()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()',
    [JSON.stringify(parsed)]
  );
  await client.query('COMMIT');
  console.log('Migration completed. Existing JSON data was copied to Neon; source file was not changed.');
  console.log(JSON.stringify(Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, Array.isArray(value) ? value.length : value && typeof value === 'object' ? 'object' : typeof value])), null, 2));
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
}
await getPool().end();
