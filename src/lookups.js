// Mirrors the ids seeded by the migrations.

const USER_STATUS = { Unverified: 1, Active: 2, Limited: 3, Suspended: 4, Banned: 5 }
const CONNECTION_NATURE = { Friend: 1, Acquaintance: 2, Mute: 3, Block: 4 }
const STATEMENT_NATURE = { OriginalPost: 1, Reply: 2, Share: 3 }
const REACTION_TYPE = { Like: 1, Dislike: 2, Love: 3, Angry: 4 }
const ALERT_TYPE = { Reply: 1, Reaction: 2, Connection: 3 }

const invert = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => [v, k]))

module.exports = {
  USER_STATUS,
  CONNECTION_NATURE,
  STATEMENT_NATURE,
  REACTION_TYPE,
  ALERT_TYPE,
  USER_STATUS_NAME: invert(USER_STATUS),
  CONNECTION_NATURE_NAME: invert(CONNECTION_NATURE),
  STATEMENT_NATURE_NAME: invert(STATEMENT_NATURE),
  REACTION_TYPE_NAME: invert(REACTION_TYPE),
  ALERT_TYPE_NAME: invert(ALERT_TYPE)
}
