// Creating and clearing alerts. The services for statements, reactions and
// connections call these after they change something; src/services/alerts.js
// is how people read them.
//
// Nobody is alerted about their own actions, or about someone they have
// muted or blocked. Reading alerts also hides anyone who is muted, blocked,
// blocking or banned by then, so a later mute takes effect too.

const { ALERT_TYPE, CONNECTION_NATURE } = require('./lookups')

const SOCIAL = [CONNECTION_NATURE.Friend, CONNECTION_NATURE.Acquaintance]

/** Should `recipientId` hear about something `actorId` did? */
async function wantsAlert (db, recipientId, actorId) {
  if (!recipientId || recipientId === actorId) return false
  const silenced = await db('Connection')
    .where({ SystemUserId1: recipientId, SystemUserId2: actorId })
    .whereIn('ConnectionNatureId', [CONNECTION_NATURE.Mute, CONNECTION_NATURE.Block])
    .first()
  return !silenced
}

/**
 * Someone replied. The author of the statement being answered hears about it,
 * and so does the thread's starter if that's a different person.
 */
async function alertReply (db, { actorId, replyId, recipientIds }) {
  for (const recipientId of new Set(recipientIds)) {
    if (await wantsAlert(db, recipientId, actorId)) {
      await db('Alert').insert({
        RecipientUserId: recipientId, ActorUserId: actorId, AlertTypeId: ALERT_TYPE.Reply, UserStatementId: replyId
      })
    }
  }
}

/** Someone reacted. Changing a reaction updates their existing alert instead of adding one. */
async function alertReaction (db, { actorId, statementId, authorId, reactionTypeId }) {
  if (!(await wantsAlert(db, authorId, actorId))) return
  const key = {
    RecipientUserId: authorId, ActorUserId: actorId, AlertTypeId: ALERT_TYPE.Reaction, UserStatementId: statementId
  }
  const existing = await db('Alert').where(key).first('AlertId')
  if (existing) {
    await db('Alert').where('AlertId', existing.AlertId)
      .update({ ReactionTypeId: reactionTypeId, updated_at: db.fn.now() })
  } else {
    await db('Alert').insert({ ...key, ReactionTypeId: reactionTypeId })
  }
}

/** Someone took their reaction back, so the alert about it goes too. */
async function clearReaction (db, { actorId, statementId }) {
  await db('Alert')
    .where({ ActorUserId: actorId, AlertTypeId: ALERT_TYPE.Reaction, UserStatementId: statementId })
    .del()
}

/**
 * A connection was made or changed. Becoming a Friend or Acquaintance alerts the
 * other person; switching between those two just updates the alert. Anything
 * else (mute, block, removal) quietly withdraws the alert, and never says why.
 */
async function alertConnection (db, { actorId, targetId, natureId, previousNatureId }) {
  const key = { RecipientUserId: targetId, ActorUserId: actorId, AlertTypeId: ALERT_TYPE.Connection }
  if (!SOCIAL.includes(natureId)) {
    await db('Alert').where(key).del()
    return
  }
  const existing = await db('Alert').where(key).first('AlertId')
  if (existing && SOCIAL.includes(previousNatureId)) {
    await db('Alert').where('AlertId', existing.AlertId)
      .update({ ConnectionNatureId: natureId, updated_at: db.fn.now() })
    return
  }
  if (existing) await db('Alert').where('AlertId', existing.AlertId).del()
  if (await wantsAlert(db, targetId, actorId)) {
    await db('Alert').insert({ ...key, ConnectionNatureId: natureId })
  }
}

async function clearConnection (db, { actorId, targetId }) {
  await db('Alert')
    .where({ RecipientUserId: targetId, ActorUserId: actorId, AlertTypeId: ALERT_TYPE.Connection })
    .del()
}

/** Read alerts are kept this long, then purged. Unread ones are kept. */
const READ_ALERT_TTL_DAYS = 90

async function purgeOldAlerts (knex) {
  return knex('Alert')
    .where('IsRead', true)
    .where('updated_at', '<', knex.raw("datetime('now', ?)", [`-${READ_ALERT_TTL_DAYS} days`]))
    .del()
}

module.exports = {
  alertReply, alertReaction, clearReaction, alertConnection, clearConnection, purgeOldAlerts, READ_ALERT_TTL_DAYS
}
