const { Forbidden, NotAuthenticated, TooManyRequests } = require('@feathersjs/errors')
const { USER_STATUS, CONNECTION_NATURE } = require('./lookups')

async function getSettings (knex) {
  const row = await knex('SystemSettings').first()
  if (!row) return null
  return { ...row, RequireVerification: Boolean(row.RequireVerification) }
}

/**
 * Lapse an expired Limited or Suspended status back to Active, then refuse
 * sign-in to suspended and banned accounts. Returns the (possibly updated) user.
 */
async function checkAccountStatus (knex, user) {
  const lapsable = [USER_STATUS.Limited, USER_STATUS.Suspended]
  if (user.StatusGoodUntil && lapsable.includes(user.UserStatusId) &&
      new Date(user.StatusGoodUntil) <= new Date()) {
    await knex('SystemUser').where({ SystemUserId: user.SystemUserId })
      .update({ UserStatusId: USER_STATUS.Active, StatusGoodUntil: null, updated_at: knex.fn.now() })
    user = { ...user, UserStatusId: USER_STATUS.Active, StatusGoodUntil: null }
  }
  if (user.UserStatusId === USER_STATUS.Banned) {
    throw new NotAuthenticated('This account has been banned.')
  }
  if (user.UserStatusId === USER_STATUS.Suspended) {
    const until = user.StatusGoodUntil ? ` until ${user.StatusGoodUntil}` : ''
    throw new NotAuthenticated(`This account is suspended${until}.`)
  }
  return user
}

/** Posting, replying, sharing, reacting and befriending need an Active account. */
function assertCanParticipate (user) {
  switch (user.UserStatusId) {
    case USER_STATUS.Active: return
    case USER_STATUS.Unverified:
      throw new Forbidden('Your account is waiting for an administrator to verify it.')
    case USER_STATUS.Limited:
      throw new Forbidden('Your account is limited to reading for now.')
    default:
      throw new Forbidden('Your account cannot do that.')
  }
}

function assertAdmin (user) {
  if (!user || !user.IsAdmin) throw new Forbidden('Administrators only.')
}

/** Rolling 24-hour limit. A max of 0 means no limit. */
async function assertDailyLimit (knex, query, max, what) {
  if (!max) return
  const [{ n }] = await query
    .where('created_at', '>=', knex.raw("datetime('now', '-1 day')"))
    .count({ n: '*' })
  if (n >= max) {
    throw new TooManyRequests(`You have reached the limit of ${max} ${what} per day.`)
  }
}

/** Has `ownerId` blocked `otherId`? */
async function hasBlocked (knex, ownerId, otherId) {
  const row = await knex('Connection').where({
    SystemUserId1: ownerId, SystemUserId2: otherId, ConnectionNatureId: CONNECTION_NATURE.Block
  }).first()
  return Boolean(row)
}

/** True when either user has blocked the other. */
async function eitherBlocked (knex, a, b) {
  return (await hasBlocked(knex, a, b)) || (await hasBlocked(knex, b, a))
}

/** Ids the viewer should not see: people they muted or blocked, people who blocked them, banned users. */
function hiddenUserIds (knex, viewerId) {
  return knex.select('SystemUserId2 as id').from('Connection')
    .where('SystemUserId1', viewerId)
    .whereIn('ConnectionNatureId', [CONNECTION_NATURE.Mute, CONNECTION_NATURE.Block])
    .union(function () {
      this.select('SystemUserId1 as id').from('Connection')
        .where('SystemUserId2', viewerId)
        .where('ConnectionNatureId', CONNECTION_NATURE.Block)
    })
    .union(function () {
      this.select('SystemUserId as id').from('SystemUser')
        .where('UserStatusId', USER_STATUS.Banned)
    })
}

module.exports = {
  getSettings,
  checkAccountStatus,
  assertCanParticipate,
  assertAdmin,
  assertDailyLimit,
  hasBlocked,
  eitherBlocked,
  hiddenUserIds
}
