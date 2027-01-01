/**
 * Alerts (issue #6): tell people when someone replies to them, reacts to
 * their statement, or adds them as a Friend or Acquaintance.
 *
 * @param { import("knex").Knex } knex
 */
exports.up = async function (knex) {
  await knex.schema
    .createTable('AlertType', tbl => {
      tbl.increments('AlertTypeId')
      tbl.text('AlertType').notNullable().unique()
    })
    .createTable('Alert', tbl => {
      tbl.increments('AlertId')
      tbl.integer('RecipientUserId')
        .unsigned()
        .references('SystemUserId')
        .inTable('SystemUser')
        .onDelete('CASCADE')
        .notNullable()
      tbl.integer('ActorUserId')
        .unsigned()
        .references('SystemUserId')
        .inTable('SystemUser')
        .onDelete('CASCADE')
        .index()
        .notNullable()
      tbl.integer('AlertTypeId')
        .unsigned()
        .references('AlertTypeId')
        .inTable('AlertType')
        .index()
        .notNullable()
      // Reply: the reply itself. Reaction: the statement reacted to. Connection: null.
      tbl.integer('UserStatementId')
        .unsigned()
        .references('UserStatementId')
        .inTable('UserStatement')
        .onDelete('CASCADE')
        .index()
      tbl.integer('ReactionTypeId')
        .unsigned()
        .references('ReactionTypeId')
        .inTable('ReactionType')
        .index()
      tbl.integer('ConnectionNatureId')
        .unsigned()
        .references('ConnectionNatureId')
        .inTable('ConnectionNature')
        .index()
      tbl.boolean('IsRead').notNullable().defaultTo(false)
      tbl.timestamps(true, true)
      // Listing someone's alerts, newest first, is the common query.
      tbl.index(['RecipientUserId', 'AlertId'])
    })

  await knex('AlertType').insert(
    ['Reply', 'Reaction', 'Connection'].map((AlertType, i) => ({ AlertTypeId: i + 1, AlertType }))
  )
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async function (knex) {
  await knex.schema.dropTableIfExists('Alert')
  await knex.schema.dropTableIfExists('AlertType')
};
