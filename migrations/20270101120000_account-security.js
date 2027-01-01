/**
 * Account security.
 *
 * TokenVersion is copied into every sign-in token. Raising it ends every
 * session issued before, e.g. after a password change or an admin reset.
 *
 * MustChangePassword is set by an admin password reset: until the person
 * picks a new password, they can do nothing else.
 *
 * @param { import("knex").Knex } knex
 */
exports.up = async function (knex) {
  await knex.schema.alterTable('SystemUser', tbl => {
    tbl.integer('TokenVersion').notNullable().defaultTo(0)
    tbl.boolean('MustChangePassword').notNullable().defaultTo(false)
  })
};

/**
 * @param { import("knex").Knex } knex
 */
exports.down = async function (knex) {
  await knex.schema.alterTable('SystemUser', tbl => {
    tbl.dropColumn('TokenVersion')
    tbl.dropColumn('MustChangePassword')
  })
};
