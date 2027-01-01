// Turns UserStatement / UserPost rows into the shapes the API returns.

const { STATEMENT_NATURE, STATEMENT_NATURE_NAME, REACTION_TYPE_NAME } = require('./lookups')

/** SQLite CURRENT_TIMESTAMP ("YYYY-MM-DD HH:MM:SS", UTC) to ISO 8601. */
const toIso = value => (typeof value === 'string' && value.length === 19)
  ? `${value.replace(' ', 'T')}Z`
  : value

const publicUser = row => row && {
  SystemUserId: row.SystemUserId,
  Username: row.Username,
  FirstName: row.FirstName,
  LastName: row.LastName
}

const countsBy = rows => new Map(rows.map(r => [r.id, Number(r.n)]))

/** Map of UserStatementId to the statement as the viewer sees it. */
async function hydrateStatements (knex, ids, viewerId) {
  ids = [...new Set(ids)]
  const out = new Map()
  if (!ids.length) return out

  const [rows, replies, shares, reactions, mine, myShares] = await Promise.all([
    knex('UserStatement as s')
      .join('SystemUser as u', 'u.SystemUserId', 's.SystemUserId')
      .leftJoin('UserStatement as r', 'r.UserStatementId', 's.ReplyToStatementId')
      .leftJoin('SystemUser as ru', 'ru.SystemUserId', 'r.SystemUserId')
      .whereIn('s.UserStatementId', ids)
      .select('s.*', 'u.Username', 'u.FirstName', 'u.LastName', 'ru.Username as ReplyToUsername'),
    knex('UserStatement').whereIn('OriginalStatementId', ids).where('IsDeleted', false)
      .groupBy('OriginalStatementId').select('OriginalStatementId as id').count({ n: '*' }),
    knex('UserPost').whereIn('UserStatementId', ids)
      .where('StatementNatureId', STATEMENT_NATURE.Share)
      .groupBy('UserStatementId').select('UserStatementId as id').count({ n: '*' }),
    knex('UserReaction').whereIn('UserStatementId', ids)
      .groupBy('UserStatementId', 'ReactionTypeId')
      .select('UserStatementId as id', 'ReactionTypeId').count({ n: '*' }),
    knex('UserReaction').whereIn('UserStatementId', ids).where('SystemUserId', viewerId)
      .select('UserStatementId as id', 'ReactionTypeId'),
    knex('UserPost').whereIn('UserStatementId', ids).where('SystemUserId', viewerId)
      .where('StatementNatureId', STATEMENT_NATURE.Share)
      .select('UserStatementId as id', 'UserPostId')
  ])

  const replyCounts = countsBy(replies)
  const shareCounts = countsBy(shares)
  const myReaction = new Map(mine.map(r => [r.id, REACTION_TYPE_NAME[r.ReactionTypeId]]))
  const myShare = new Map(myShares.map(r => [r.id, r.UserPostId]))
  const reactionCounts = new Map()
  for (const r of reactions) {
    const counts = reactionCounts.get(r.id) || {}
    counts[REACTION_TYPE_NAME[r.ReactionTypeId]] = Number(r.n)
    reactionCounts.set(r.id, counts)
  }

  for (const s of rows) {
    const deleted = Boolean(s.IsDeleted)
    out.set(s.UserStatementId, {
      UserStatementId: s.UserStatementId,
      Statement: deleted ? null : s.Statement,
      IsDeleted: deleted,
      author: publicUser(s),
      OriginalStatementId: s.OriginalStatementId,
      ReplyToStatementId: s.ReplyToStatementId,
      ReplyToUsername: s.ReplyToUsername || null,
      ReplyCount: replyCounts.get(s.UserStatementId) || 0,
      ShareCount: shareCounts.get(s.UserStatementId) || 0,
      Reactions: reactionCounts.get(s.UserStatementId) || {},
      MyReaction: myReaction.get(s.UserStatementId) || null,
      MyShareId: myShare.get(s.UserStatementId) || null,
      created_at: toIso(s.created_at)
    })
  }
  return out
}

async function hydrateStatement (knex, id, viewerId) {
  return (await hydrateStatements(knex, [id], viewerId)).get(id)
}

/** UserPost rows to feed items: who posted it, how, and the statement itself. */
async function hydratePosts (knex, posts, viewerId) {
  if (!posts.length) return []
  const [statements, posters] = await Promise.all([
    hydrateStatements(knex, posts.map(p => p.UserStatementId), viewerId),
    knex('SystemUser').whereIn('SystemUserId', [...new Set(posts.map(p => p.SystemUserId))])
      .select('SystemUserId', 'Username', 'FirstName', 'LastName')
  ])
  const posterById = new Map(posters.map(u => [u.SystemUserId, publicUser(u)]))
  return posts.map(p => ({
    UserPostId: p.UserPostId,
    Nature: STATEMENT_NATURE_NAME[p.StatementNatureId],
    poster: posterById.get(p.SystemUserId),
    statement: statements.get(p.UserStatementId),
    created_at: toIso(p.created_at)
  }))
}

module.exports = { toIso, publicUser, hydrateStatements, hydrateStatement, hydratePosts }
