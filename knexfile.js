const path = require('path');

// SQLite only for now (see issue #2). Foreign keys are off by default in SQLite,
// so every pooled connection turns them on.
const base = {
  client: 'sqlite3',
  useNullAsDefault: true,
  migrations: { directory: path.join(__dirname, 'migrations') },
  pool: {
    afterCreate: (conn, done) => conn.run('PRAGMA foreign_keys = ON', done)
  }
};

/**
 * @type { Object.<string, import("knex").Knex.Config> }
 */
module.exports = {
  development: {
    ...base,
    connection: {
      filename: process.env.DSSM_DB || path.join(__dirname, 'db', 'dev.db3')
    }
  },

  production: {
    ...base,
    connection: {
      filename: process.env.DSSM_DB || path.join(__dirname, 'db', 'prod.db3')
    }
  },

  test: {
    ...base,
    connection: { filename: ':memory:' },
    pool: { ...base.pool, min: 1, max: 1 }
  }
};
