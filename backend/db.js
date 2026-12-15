import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
const localEnvFile = path.resolve(process.cwd(), '.env');
if (fs.existsSync(localEnvFile) && typeof process.loadEnvFile === 'function') process.loadEnvFile(localEnvFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
export const DB_FILE = path.join(DATA_DIR, 'db.json');
export const isPostgresEnabled = Boolean(process.env.DATABASE_URL);
export const defaultDb = {
  admin_users: [], projects: [], experience: [], skills: [], gallery: [],
  achievements: [], about: {}, settings: {}, messages: []
};

let pool;
let schemaReady;
export function getPool() {
  if (!isPostgresEnabled) throw new Error('DATABASE_URL is not configured.');
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: false },
      max: Number(process.env.PG_POOL_MAX) || 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    });
    pool.on('error', (error) => console.error('[postgres pool]', error.message));
  }
  return pool;
}
async function ensurePostgresSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      const client = await getPool().connect();
      try {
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
        await client.query(
          'INSERT INTO portfolio_state (id, data) VALUES (1, $1::jsonb) ON CONFLICT (id) DO NOTHING',
          [JSON.stringify(defaultDb)]
        );
      } finally {
        client.release();
      }
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  await schemaReady;
}

function normalizeDb(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Database has an invalid structure.');
  }
  return {
    ...structuredClone(defaultDb), ...parsed,
    admin_users: Array.isArray(parsed.admin_users) ? parsed.admin_users : [],
    projects: Array.isArray(parsed.projects) ? parsed.projects : [],
    experience: Array.isArray(parsed.experience) ? parsed.experience : [],
    skills: Array.isArray(parsed.skills) ? parsed.skills : [],
    gallery: Array.isArray(parsed.gallery) ? parsed.gallery : [],
    achievements: Array.isArray(parsed.achievements) ? parsed.achievements : [],
    messages: Array.isArray(parsed.messages) ? parsed.messages : [],
    about: parsed.about && typeof parsed.about === 'object' ? parsed.about : {},
    settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {}
  };
}

// DATABASE_URL enables durable PostgreSQL JSONB storage. Without it, local
// development keeps the existing atomic JSON-file behavior.
export function readDb() {
  if (isPostgresEnabled) {
    return (async () => {
      await ensurePostgresSchema();
      const { rows } = await getPool().query('SELECT data FROM portfolio_state WHERE id = 1');
      return normalizeDb(rows[0]?.data || defaultDb);
    })();
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    writeDb(structuredClone(defaultDb));
    return structuredClone(defaultDb);
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch (error) {
    throw new Error(`Database file is invalid (${DB_FILE}). Restore a backup before continuing. ${error.message}`);
  }
  return normalizeDb(parsed);
}

export function writeDb(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('writeDb expects a database object');
  if (isPostgresEnabled) {
    return (async () => {
      await ensurePostgresSchema();
      await getPool().query(
        'INSERT INTO portfolio_state (id, data, updated_at) VALUES (1, $1::jsonb, NOW()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()',
        [JSON.stringify(data)]
      );
      return true;
    })();
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const temporaryFile = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temporaryFile, `${JSON.stringify(data, null, 2)}\\n`, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(temporaryFile, DB_FILE);
    return true;
  } catch (error) {
    fs.rmSync(temporaryFile, { force: true });
    throw new Error(`Unable to safely write database: ${error.message}`);
  }
}

export function generateId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
