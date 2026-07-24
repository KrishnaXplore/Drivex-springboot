const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DB_URL || 'postgres://admin:secret@localhost:5433/metadata_db'
});

module.exports = {
  query: (text, params) => pool.query(text, params),
  pool,
};
