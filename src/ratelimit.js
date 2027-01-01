// In-memory counters for sign-in failures and sign-ups. One DSSM install runs as
// one process, so memory is enough; counts reset when the server restarts.

const { TooManyRequests } = require('@feathersjs/errors')

const DEFAULT_LIMITS = {
  // Failed sign-ins for one email address.
  loginFailuresPerEmail: { max: 5, windowMs: 15 * 60 * 1000 },
  // Failed sign-ins from one IP address, across all emails.
  loginFailuresPerIp: { max: 30, windowMs: 15 * 60 * 1000 },
  // Accounts created from one IP address.
  signupsPerIp: { max: 10, windowMs: 60 * 60 * 1000 }
}

class Counter {
  constructor ({ max, windowMs }, message) {
    this.max = max
    this.windowMs = windowMs
    this.message = message
    this.entries = new Map()
  }

  _entry (key) {
    const now = Date.now()
    let entry = this.entries.get(key)
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.windowMs }
      this.entries.set(key, entry)
    }
    if (this.entries.size > 10000) this._prune(now)
    return entry
  }

  _prune (now) {
    for (const [key, entry] of this.entries) if (entry.resetAt <= now) this.entries.delete(key)
  }

  /** Throw 429 if `key` is already at the limit. */
  check (key) {
    const entry = this._entry(key)
    if (entry.count >= this.max) {
      const minutes = Math.max(1, Math.ceil((entry.resetAt - Date.now()) / 60000))
      throw new TooManyRequests(`${this.message} Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
        { retryAfterSeconds: Math.ceil((entry.resetAt - Date.now()) / 1000) })
    }
  }

  hit (key) { this._entry(key).count++ }

  clear (key) { this.entries.delete(key) }
}

function createLimiters (overrides = {}) {
  const limits = { ...DEFAULT_LIMITS, ...overrides }
  return {
    loginEmail: new Counter(limits.loginFailuresPerEmail, 'Too many failed sign-ins for this account.'),
    loginIp: new Counter(limits.loginFailuresPerIp, 'Too many failed sign-ins from your network.'),
    signupIp: new Counter(limits.signupsPerIp, 'Too many new accounts from your network.')
  }
}

module.exports = { createLimiters, DEFAULT_LIMITS }
