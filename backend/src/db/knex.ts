import knex from 'knex';
import dotenv from 'dotenv';

dotenv.config();

const databaseUrl = process.env.DATABASE_URL ?? '';
const databaseHost = (() => {
  try {
    return new URL(databaseUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
})();
const isLocalDatabase = ['localhost', '127.0.0.1', '::1'].includes(databaseHost);

const db = knex({
  client: 'pg',
  connection: {
    connectionString: process.env.DATABASE_URL,
    // Verify remote database certificates. Providers with a private CA can
    // supply the PEM bundle via DATABASE_CA_CERT.
    ssl: isLocalDatabase
      ? false
      : {
          rejectUnauthorized: true,
          ...(process.env.DATABASE_CA_CERT ? { ca: process.env.DATABASE_CA_CERT } : {}),
        },
  },
  pool: { min: 2, max: 10 }
});

export default db;
