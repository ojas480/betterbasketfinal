// PostgreSQL connection pool. Credentials come from .env (never hard-coded).
require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT) || 5432,
  database: process.env.PGDATABASE,
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  // Azure Postgres requires SSL; the cert chain is not pinned here.
  ssl: { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30000,
  // Cap any single query so a slow scan can't hang the page. The aggregate query
  // scans a large date slice of the partitioned sales table, so this is generous.
  statement_timeout: 90000,
});

pool.on('error', (err) => console.error('Unexpected pg pool error:', err.message));

module.exports = {
  query: (text, params) => pool.query(text, params),
  pool,
};
