const path = require('path');

// SQLite only for now (see issue #2). Each connection turns on foreign keys (off by
// default in SQLite), write-ahead logging (readers don't wait on writers, and
// backups can run while the site is up), and a short wait instead of failing
// immediately when the database is busy.
const PRAGMAS = ['foreign_keys = ON', 'journal_mode = WAL', 'busy_timeout = 5000'];

const base = {
  client: 'sqlite3',
  useNullAsDefault: true,
  migrations: { directory: path.join(__dirname, 'migrations') },
  pool: {
    afterCreate: (conn, done) => {
      const next = i => i === PRAGMAS.length
        ? done(null, conn)
        : conn.run(`PRAGMA ${PRAGMAS[i]}`, err => err ? done(err, conn) : next(i + 1));
      next(0);
    }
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
