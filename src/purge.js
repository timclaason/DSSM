// Enforces SystemSettings.UserStatementTTLDays. Purged statements take their posts,
// shares and reactions with them (ON DELETE CASCADE). Replies to a purged
// statement stay, with their thread links cleared (ON DELETE SET NULL).

const { getSettings } = require('./policy')

async function purgeExpiredStatements (knex) {
  const settings = await getSettings(knex)
  if (!settings || !settings.UserStatementTTLDays) return 0
  return knex('UserStatement')
    .where('created_at', '<', knex.raw("datetime('now', ?)", [`-${settings.UserStatementTTLDays} days`]))
    .del()
}

/** Purge now, then hourly. Returns a function that stops the timer. */
function schedulePurge (knex, log = console) {
  const run = () => purgeExpiredStatements(knex)
    .then(n => { if (n) log.info(`Purged ${n} expired statement(s).`) })
    .catch(error => log.error('Purge failed:', error))
  run()
  const timer = setInterval(run, 60 * 60 * 1000)
  timer.unref()
  return () => clearInterval(timer)
}

module.exports = { purgeExpiredStatements, schedulePurge }
