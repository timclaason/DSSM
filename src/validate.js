const { Ajv } = require('@feathersjs/schema')
const { Type } = require('@feathersjs/typebox')
const { BadRequest } = require('@feathersjs/errors')

const ajv = new Ajv({ allErrors: true, coerceTypes: false, strict: false })
const cache = new WeakMap()

/** Validate data against a TypeBox schema, throwing a 400 that lists each problem. */
function validate (schema, data) {
  let check = cache.get(schema)
  if (!check) {
    check = ajv.compile(schema)
    cache.set(schema, check)
  }
  if (!check(data)) {
    const messages = check.errors.map(e => {
      const field = e.instancePath.replace(/^\//, '') ||
        (e.params && (e.params.missingProperty || e.params.additionalProperty)) || 'request'
      return `${field}: ${e.message}`
    })
    throw new BadRequest(`Invalid data. ${messages.join('; ')}`, { errors: check.errors })
  }
  return data
}

const Id = Type.Integer({ minimum: 1 })
const Limit = Type.Integer({ minimum: 0, maximum: 1000000 })

module.exports = { validate, Type, Id, Limit }
