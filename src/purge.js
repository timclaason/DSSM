// Enforces SystemSettings.UserStatementTTLDays. Purged statements take their posts,
// shares and reactions with them (ON DELETE CASCADE). Replies to a purged
// statement stay, with their thread links cleared (ON DELETE SET NULL).

const { getSettings } = require('./policy')
const { purgeOldAlerts } = require('./alerts')

async function purgeExpiredStatements (knex) {
  const settings = await getSettings(knex)
  if (!settings || !settings.UserStatementTTLDays) return 0
  return knex('UserStatement')
    .where('created_at', '<', knex.raw("datetime('now', ?)", [`-${settings.UserStatementTTLDays} days`]))
    .del()
}

/**
 * Purge now, then hourly. Returns an async function that stops the timer and
 * waits for a purge in progress, so the database can then be closed safely.
 */
function schedulePurge (knex, log = console) {
  let current = Promise.resolve()
  const run = () => {
    current = Promise.all([purgeExpiredStatements(knex), purgeOldAlerts(knex)])
      .then(([statements, alerts]) => {
        if (statements) log.info(`Purged ${statements} expired statement(s).`)
        if (alerts) log.info(`Purged ${alerts} old read alert(s).`)
      })
      .catch(error => log.error('Purge failed:', error))
    return current
  }
  run()
  const timer = setInterval(run, 60 * 60 * 1000)
  timer.unref()
  return () => {
    clearInterval(timer)
    return current
  }
}

module.exports = { purgeExpiredStatements, schedulePurge }
