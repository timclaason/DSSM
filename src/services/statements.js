// Statements (posts and replies), shares and reactions.

const { requireAuth } = require('../security')
const { BadRequest, Forbidden, NotFound } = require('@feathersjs/errors')
const { validate, Type, Id } = require('../validate')
const {
  getSettings, assertCanParticipate, assertDailyLimit, eitherBlocked, hiddenUserIds
} = require('../policy')
const { hydrateStatement, hydrateStatements, hydratePosts } = require('../hydrate')
const { STATEMENT_NATURE, REACTION_TYPE, USER_STATUS } = require('../lookups')
const { alertReply, alertReaction, clearReaction } = require('../alerts')

const statementSchema = Type.Object({
  Statement: Type.String({ minLength: 1 }),
  ReplyToStatementId: Type.Optional(Id)
}, { additionalProperties: false })

const shareSchema = Type.Object({ UserStatementId: Id }, { additionalProperties: false })

const reactionSchema = Type.Object({
  UserStatementId: Id,
  Reaction: Type.Union(Object.keys(REACTION_TYPE).map(r => Type.Literal(r)))
}, { additionalProperties: false })

/**
 * A statement the viewer may interact with: it exists, is not deleted, its
 * author is not banned, and neither person has blocked the other.
 */
async function loadInteractable (knex, statementId, viewerId) {
  const row = await knex('UserStatement as s')
    .join('SystemUser as u', 'u.SystemUserId', 's.SystemUserId')
    .where('s.UserStatementId', statementId)
    .first('s.*', 'u.UserStatusId')
  if (!row || row.IsDeleted || row.UserStatusId === USER_STATUS.Banned) {
    throw new NotFound('That statement is no longer available.')
  }
  if (await eitherBlocked(knex, row.SystemUserId, viewerId)) {
    throw new Forbidden('You cannot interact with this statement.')
  }
  return row
}

const canAct = params => { if (params.provider) assertCanParticipate(params.user) }

class StatementsService {
  constructor (app) { this.app = app }

  /** Post something new, or reply when ReplyToStatementId is given. */
  async create (data, params) {
    validate(statementSchema, data)
    canAct(params)
    const knex = this.app.get('knex')
    const me = params.user.SystemUserId
    const settings = await getSettings(knex)

    const text = data.Statement.trim()
    if (!text) throw new BadRequest('Say something first.')
    const length = [...text].length
    if (settings.MaxCharactersPerStatement && length > settings.MaxCharactersPerStatement) {
      throw new BadRequest(`Statements are limited to ${settings.MaxCharactersPerStatement} characters (this one has ${length}).`)
    }

    let nature = STATEMENT_NATURE.OriginalPost
    let OriginalStatementId = null
    let ReplyToStatementId = null
    let parent = null
    if (data.ReplyToStatementId) {
      parent = await loadInteractable(knex, data.ReplyToStatementId, me)
      nature = STATEMENT_NATURE.Reply
      // Threads are flat: every reply points at the thread's root.
      OriginalStatementId = parent.OriginalStatementId || parent.UserStatementId
      ReplyToStatementId = parent.UserStatementId
      await assertDailyLimit(knex,
        knex('UserPost').where({ SystemUserId: me, StatementNatureId: STATEMENT_NATURE.Reply }),
        settings.MaxRepliesPerDay, 'replies')
    } else {
      await assertDailyLimit(knex,
        knex('UserPost').where({ SystemUserId: me, StatementNatureId: STATEMENT_NATURE.OriginalPost }),
        settings.MaxPostsPerDay, 'posts')
    }

    const post = await knex.transaction(async trx => {
      const [UserStatementId] = await trx('UserStatement').insert({
        SystemUserId: me, Statement: text, OriginalStatementId, ReplyToStatementId
      })
      const [UserPostId] = await trx('UserPost').insert({
        UserStatementId, SystemUserId: me, StatementNatureId: nature
      })
      if (parent) {
        const recipientIds = [parent.SystemUserId]
        if (OriginalStatementId !== parent.UserStatementId) {
          const root = await trx('UserStatement').where('UserStatementId', OriginalStatementId)
            .first('SystemUserId', 'IsDeleted')
          if (root && !root.IsDeleted) recipientIds.push(root.SystemUserId)
        }
        await alertReply(trx, { actorId: me, replyId: UserStatementId, recipientIds })
      }
      return trx('UserPost').where('UserPostId', UserPostId).first()
    })
    return (await hydratePosts(knex, [post], me))[0]
  }

  /** A statement with its whole thread: the root statement and every visible reply. */
  async get (id, params) {
    const knex = this.app.get('knex')
    const me = params.user.SystemUserId
    const row = await knex('UserStatement').where('UserStatementId', id).first()
    if (!row) throw new NotFound('No such statement.')
    const rootId = row.OriginalStatementId || row.UserStatementId
    const root = await knex('UserStatement').where('UserStatementId', rootId).first('SystemUserId')

    const hidden = new Set((await hiddenUserIds(knex, me)).map(r => r.id))
    if (hidden.has(root.SystemUserId) || hidden.has(row.SystemUserId)) throw new NotFound('No such statement.')

    const replyIds = (await knex('UserStatement')
      .where({ OriginalStatementId: rootId, IsDeleted: false })
      .orderBy('UserStatementId')
      .select('UserStatementId', 'SystemUserId'))
      .filter(r => !hidden.has(r.SystemUserId))
      .map(r => r.UserStatementId)

    const statements = await hydrateStatements(knex, [rootId, ...replyIds], me)
    return {
      statement: statements.get(rootId),
      replies: replyIds.map(rid => statements.get(rid)),
      FocusStatementId: Number(id)
    }
  }

  /** Soft delete. Authors can delete their own; administrators can delete any. */
  async remove (id, params) {
    const knex = this.app.get('knex')
    const row = await knex('UserStatement').where('UserStatementId', id).first()
    if (!row) throw new NotFound('No such statement.')
    const user = params.user
    if (params.provider && row.SystemUserId !== user.SystemUserId && !user.IsAdmin) {
      throw new Forbidden('You can only delete your own statements.')
    }
    await knex('UserStatement').where('UserStatementId', id)
      .update({ IsDeleted: true, updated_at: knex.fn.now() })
    return hydrateStatement(knex, row.UserStatementId, user.SystemUserId)
  }
}

class SharesService {
  constructor (app) { this.app = app }

  async create (data, params) {
    validate(shareSchema, data)
    canAct(params)
    const knex = this.app.get('knex')
    const me = params.user.SystemUserId
    const statement = await loadInteractable(knex, data.UserStatementId, me)
    const already = await knex('UserPost').where({
      UserStatementId: statement.UserStatementId, SystemUserId: me, StatementNatureId: STATEMENT_NATURE.Share
    }).first()
    if (already) throw new BadRequest('You already shared this.')

    const settings = await getSettings(knex)
    await assertDailyLimit(knex,
      knex('UserPost').where({ SystemUserId: me, StatementNatureId: STATEMENT_NATURE.Share }),
      settings.MaxSharesPerDay, 'shares')

    const [UserPostId] = await knex('UserPost').insert({
      UserStatementId: statement.UserStatementId, SystemUserId: me, StatementNatureId: STATEMENT_NATURE.Share
    })
    const post = await knex('UserPost').where('UserPostId', UserPostId).first()
    return (await hydratePosts(knex, [post], me))[0]
  }

  /** Un-share. The id is the share's UserPostId. */
  async remove (id, params) {
    const knex = this.app.get('knex')
    const me = params.user.SystemUserId
    const post = await knex('UserPost')
      .where({ UserPostId: id, SystemUserId: me, StatementNatureId: STATEMENT_NATURE.Share }).first()
    if (!post) throw new NotFound('No such share.')
    await knex('UserPost').where('UserPostId', id).del()
    return hydrateStatement(knex, post.UserStatementId, me)
  }
}

class ReactionsService {
  constructor (app) { this.app = app }

  /** React to a statement, replacing any earlier reaction. Returns the statement. */
  async create (data, params) {
    validate(reactionSchema, data)
    canAct(params)
    const knex = this.app.get('knex')
    const me = params.user.SystemUserId
    const statement = await loadInteractable(knex, data.UserStatementId, me)
    const ReactionTypeId = REACTION_TYPE[data.Reaction]
    const key = { UserStatementId: statement.UserStatementId, SystemUserId: me }
    const existing = await knex('UserReaction').where(key).first()
    if (existing) {
      await knex('UserReaction').where(key).update({ ReactionTypeId, updated_at: knex.fn.now() })
    } else {
      await knex('UserReaction').insert({ ...key, ReactionTypeId })
    }
    await alertReaction(knex, {
      actorId: me, statementId: statement.UserStatementId, authorId: statement.SystemUserId, reactionTypeId: ReactionTypeId
    })
    return hydrateStatement(knex, statement.UserStatementId, me)
  }

  /** Take back your reaction. The id is the UserStatementId. */
  async remove (id, params) {
    const knex = this.app.get('knex')
    const me = params.user.SystemUserId
    await knex('UserReaction').where({ UserStatementId: id, SystemUserId: me }).del()
    await clearReaction(knex, { actorId: me, statementId: Number(id) })
    const statement = await hydrateStatement(knex, Number(id), me)
    if (!statement) throw new NotFound('No such statement.')
    return statement
  }
}

module.exports = app => {
  app.use('statements', new StatementsService(app), { methods: ['create', 'get', 'remove'] })
  app.use('shares', new SharesService(app), { methods: ['create', 'remove'] })
  app.use('reactions', new ReactionsService(app), { methods: ['create', 'remove'] })
  for (const name of ['statements', 'shares', 'reactions']) {
    app.service(name).hooks({ before: { all: requireAuth } })
  }
}
