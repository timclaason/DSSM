/**
 * Phase 1 schema (issues #1 and #2).
 *
 * Conventions: PascalCase table names, artificial primary keys named
 * [TableName]Id, and an index on every foreign key.
 *
 * Lookup tables are seeded with fixed ids; src/lookups.js mirrors them.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  await knex.schema
    .createTable('UserStatus', tbl => {
      tbl.increments('UserStatusId')
      tbl.text('Status').notNullable().unique()
    })
    .createTable('SystemUser', tbl => {
      tbl.increments('SystemUserId')
      tbl.text('Username').notNullable().unique()
      tbl.text('FirstName').notNullable()
      tbl.text('LastName').notNullable()
      tbl.text('Email').notNullable().unique()
      tbl.text('Password').notNullable()
      tbl.text('Bio')
      tbl.boolean('IsAdmin').notNullable().defaultTo(false)
      tbl.integer('UserStatusId')
        .unsigned()
        .references('UserStatusId')
        .inTable('UserStatus')
        .index()
        .notNullable()
        .defaultTo(1)
      // When set, a Limited or Suspended status lapses back to Active at this time.
      tbl.text('StatusGoodUntil')
      tbl.timestamps(true, true)
    })
    .createTable('SystemSettings', tbl => {
      tbl.increments('SystemSettingsId')
      tbl.text('SiteName').notNullable()
      tbl.text('SiteTagline')
      tbl.boolean('RequireVerification').notNullable().defaultTo(false)
      // For every Max* limit, 0 means no limit.
      tbl.integer('MaxPostsPerDay').notNullable()
      tbl.integer('MaxRepliesPerDay').notNullable()
      tbl.integer('MaxSharesPerDay').notNullable()
      tbl.integer('MaxNewConnectionsPerDay').notNullable()
      tbl.integer('MaxCharactersPerStatement').notNullable()
      // Statements older than this are purged. 0 keeps them forever.
      tbl.integer('UserStatementTTLDays').notNullable()
      tbl.timestamps(true, true)
    })
    .createTable('ConnectionNature', tbl => {
      tbl.increments('ConnectionNatureId')
      tbl.text('Nature').notNullable().unique()
    })
    .createTable('Connection', tbl => {
      // Directional: SystemUserId1's relationship to SystemUserId2.
      tbl.increments('ConnectionId')
      tbl.integer('SystemUserId1')
        .unsigned()
        .references('SystemUserId')
        .inTable('SystemUser')
        .onDelete('CASCADE')
        .index()
        .notNullable()
      tbl.integer('SystemUserId2')
        .unsigned()
        .references('SystemUserId')
        .inTable('SystemUser')
        .onDelete('CASCADE')
        .index()
        .notNullable()
      tbl.integer('ConnectionNatureId')
        .unsigned()
        .references('ConnectionNatureId')
        .inTable('ConnectionNature')
        .index()
        .notNullable()
      tbl.timestamps(true, true)
      tbl.unique(['SystemUserId1', 'SystemUserId2'])
    })
    .createTable('StatementNature', tbl => {
      tbl.increments('StatementNatureId')
      tbl.text('Nature').notNullable().unique()
    })
    .createTable('ReactionType', tbl => {
      tbl.increments('ReactionTypeId')
      tbl.text('Reaction').notNullable().unique()
    })
    .createTable('UserStatement', tbl => {
      // The words themselves. How they show up in feeds lives in UserPost.
      tbl.increments('UserStatementId')
      tbl.integer('SystemUserId')
        .unsigned()
        .references('SystemUserId')
        .inTable('SystemUser')
        .onDelete('CASCADE')
        .index()
        .notNullable()
      tbl.text('Statement').notNullable()
      tbl.boolean('IsDeleted').notNullable().defaultTo(false)
      // Replies are flattened: OriginalStatementId is always the root of the thread,
      // and ReplyToStatementId keeps the specific statement being answered.
      tbl.integer('OriginalStatementId')
        .unsigned()
        .references('UserStatementId')
        .inTable('UserStatement')
        .onDelete('SET NULL')
        .index()
      tbl.integer('ReplyToStatementId')
        .unsigned()
        .references('UserStatementId')
        .inTable('UserStatement')
        .onDelete('SET NULL')
        .index()
      tbl.timestamps(true, true)
    })
    .createTable('UserPost', tbl => {
      // One row each time a statement is posted, replied or shared by someone.
      tbl.increments('UserPostId')
      tbl.integer('UserStatementId')
        .unsigned()
        .references('UserStatementId')
        .inTable('UserStatement')
        .onDelete('CASCADE')
        .index()
        .notNullable()
      tbl.integer('SystemUserId')
        .unsigned()
        .references('SystemUserId')
        .inTable('SystemUser')
        .onDelete('CASCADE')
        .index()
        .notNullable()
      tbl.integer('StatementNatureId')
        .unsigned()
        .references('StatementNatureId')
        .inTable('StatementNature')
        .index()
        .notNullable()
      tbl.timestamps(true, true)
    })
    .createTable('UserReaction', tbl => {
      tbl.increments('UserReactionId')
      tbl.integer('UserStatementId')
        .unsigned()
        .references('UserStatementId')
        .inTable('UserStatement')
        .onDelete('CASCADE')
        .index()
        .notNullable()
      tbl.integer('SystemUserId')
        .unsigned()
        .references('SystemUserId')
        .inTable('SystemUser')
        .onDelete('CASCADE')
        .index()
        .notNullable()
      tbl.integer('ReactionTypeId')
        .unsigned()
        .references('ReactionTypeId')
        .inTable('ReactionType')
        .index()
        .notNullable()
      tbl.timestamps(true, true)
      tbl.unique(['UserStatementId', 'SystemUserId'])
    })

  await knex('UserStatus').insert(
    ['Unverified', 'Active', 'Limited', 'Suspended', 'Banned']
      .map((Status, i) => ({ UserStatusId: i + 1, Status }))
  )
  await knex('ConnectionNature').insert(
    ['Friend', 'Acquaintance', 'Mute', 'Block']
      .map((Nature, i) => ({ ConnectionNatureId: i + 1, Nature }))
  )
  await knex('StatementNature').insert(
    ['OriginalPost', 'Reply', 'Share']
      .map((Nature, i) => ({ StatementNatureId: i + 1, Nature }))
  )
  await knex('ReactionType').insert(
    ['Like', 'Dislike', 'Love', 'Angry']
      .map((Reaction, i) => ({ ReactionTypeId: i + 1, Reaction }))
  )
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  for (const table of [
    'UserReaction', 'UserPost', 'UserStatement', 'ReactionType', 'StatementNature',
    'Connection', 'ConnectionNature', 'SystemSettings', 'SystemUser', 'UserStatus'
  ]) {
    await knex.schema.dropTableIfExists(table)
  }
};
