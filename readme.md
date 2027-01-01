<h3 align="center">
	DSSM
</h3>

DSSM lets you stand up your own small social media site on the fly. Start it, name your
site, set its house rules, and create the first administrator account, all from the
browser. People can then sign up, post, reply, share, react, and connect with each other.

## Running it

Requires Node.js 20 or later.

```sh
npm install
npm start          # or: npm run dev, to restart on file changes
```

Open http://localhost:3030. On the first visit you get the setup screen. After setup,
visitors see your site's sign-in page.

Migrations run automatically at startup. `npm run init` still runs them on their own.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3030` | Port to listen on |
| `NODE_ENV` | `development` | Which `knexfile.js` environment to use |
| `DSSM_DB` | `db/dev.db3` (`db/prod.db3` in production) | SQLite database file |
| `DSSM_SECRET` | generated into `db/secret.key` | Secret used to sign sign-in tokens |
| `DSSM_TRUST_PROXY` | off | Set to `1` only behind a reverse proxy (see below) |

To start over with a fresh site, stop the server and delete the database file
(and its `-wal` and `-shm` files, if present).

## Running it for real

DSSM is meant to run as one site per install, as a single Node process.

**Put it behind HTTPS.** Sign-in tokens and passwords travel with every request, so
never expose plain HTTP to the internet. The simplest setup is a reverse proxy such as
[Caddy](https://caddyserver.com), which gets certificates automatically:

```
social.example.com {
    reverse_proxy localhost:3030
}
```

Then start DSSM with the proxy trusted, so it sees visitors' real IP addresses (for the
sign-in limits) and knows requests arrived over HTTPS:

```sh
NODE_ENV=production DSSM_TRUST_PROXY=1 npm start
```

Don't set `DSSM_TRUST_PROXY` if DSSM is reachable directly, or anyone could fake their IP
address to get around the sign-in limits. Keep DSSM listening only on the proxy's machine
(or firewall the port).

**Keep it running** with whatever your server uses: a systemd service, `pm2`, or a
container with a restart policy. Migrations run at startup, so updating is: pull the new
code, `npm ci`, restart.

**Back it up.** Everything lives in one SQLite file, plus the signing secret.

```sh
NODE_ENV=production npm run backup              # writes to backups/
NODE_ENV=production npm run backup -- /some/dir
```

The backup is safe to take while the site is running. Don't copy the `.db3` file directly
while the site is up; you can catch it mid-write. Also keep `db/secret.key` (or your
`DSSM_SECRET`) somewhere safe. Without it, a restored site works but everyone has to sign
in again. To restore, stop DSSM, put the backup file at the `DSSM_DB` path, and start it.

**Built-in protections:**

- Sign-in is locked for 15 minutes after 5 wrong passwords for one account, or 30 failed
  attempts from one IP address. Each IP address can create 10 accounts an hour. These
  counters are kept in memory and reset when DSSM restarts.
- Signing in with an unknown email gets the same answer, in about the same time, as a
  wrong password, so the sign-in form doesn't reveal who has an account.
- Changing your password needs your current one, and signs you out on every other device.
- A forgotten password is reset by an administrator (Admin page: Reset password). That
  gives a one-time temporary password to pass on privately. The person must choose a new
  password when they sign in with it. (Email-based resets may come later.)
- Bans, suspensions and password resets take effect on the person's very next request.
- Security headers (Content-Security-Policy, X-Frame-Options, and HSTS over HTTPS), a
  512 KB limit on request bodies, and no internal error details in responses.

## Tests

```sh
npm test
```

The tests start a real server against an in-memory database and exercise the API over HTTP.

## What's in it

- **Setup and settings:** site name and tagline, daily limits on posts, replies, shares and
  new connections, a character limit, an optional rule that new members wait for
  verification, and automatic deletion of posts after a set number of days.
- **Accounts:** sign up, sign in (email and password, JWT), profile editing.
- **Statements:** posts, replies (threads are flat: every reply points at the thread's root
  and remembers whom it answers), shares, reactions (Like, Love, Dislike, Angry) and soft deletion.
- **Connections:** Friend and Acquaintance put someone's posts in your feed, Mute hides
  them, and Block also stops them from replying to, reacting to or sharing your posts.
- **Feed:** your posts plus your connections', newest first; an "Everyone" view; and
  per-person profile feeds.
- **Alerts:** when someone replies to you (or in a thread you started), reacts to your
  statement, or adds you as a friend or acquaintance. The header shows how many are
  unread. Nobody is alerted about people they've muted or blocked, changing a reaction
  doesn't send a second alert, and taking a reaction back or unfriending quietly removes
  it. Read alerts are deleted after 90 days.
- **Administration:** verify, limit to reading, suspend (optionally for some days), ban,
  reinstate, and grant or remove admin rights. Bans and suspensions take effect on the
  person's next request.

## API

REST, built with [Feathers](https://feathersjs.com) on Koa. Send the token from
`POST /authentication` as `Authorization: Bearer <token>`.

| Method and path | What it does |
| --- | --- |
| `GET /setup` | `{ IsSetup, settings }` |
| `POST /setup` | First run only: site settings plus `Admin: { Username, FirstName, LastName, Email, Password }` |
| `GET /settings`, `PATCH /settings` | Read settings; admins change them |
| `POST /authentication` | `{ strategy: "local", Email, Password }` returns `{ accessToken, user }` |
| `POST /users` | Sign up |
| `GET /users?q=text`, `GET /users/:id`, `PATCH /users/:id` | Search, view a profile, edit your own (a new `Password` needs `CurrentPassword`) |
| `GET /connections[?direction=incoming]`, `POST /connections`, `DELETE /connections/:id` | `{ SystemUserId, Nature }`, where Nature is Friend, Acquaintance, Mute or Block |
| `POST /statements`, `GET /statements/:id`, `DELETE /statements/:id` | Post or reply (`{ Statement, ReplyToStatementId? }`), view a thread, delete |
| `POST /shares`, `DELETE /shares/:UserPostId` | Share or un-share `{ UserStatementId }` |
| `POST /reactions`, `DELETE /reactions/:UserStatementId` | `{ UserStatementId, Reaction }` |
| `GET /feed?scope=connections\|everyone\|user&SystemUserId=&before=&limit=` | Newest first; page with `before=nextBefore` |
| `GET /alerts[?unread=true&before=&limit=]` | Your alerts, newest first, with `unreadCount` (`limit=0` returns only the count) |
| `PATCH /alerts/:id`, `PATCH /alerts` | `{ IsRead }` for one alert, or for all of yours |
| `POST /admin-actions` | Admins: `{ SystemUserId, Action, Days? }`, where Action is verify, activate, limit, suspend, ban, promote, demote or reset-password (which returns `TemporaryPassword`) |

## Layout

```
index.js            starts the server
knexfile.js         database configuration (SQLite)
migrations/         schema
src/app.js          wires the Feathers app together
src/services/       one file per area of the API
src/policy.js       account status, limits, blocking rules
src/security.js     headers, error hiding, the shared sign-in check
src/ratelimit.js    sign-in and sign-up limits
src/alerts.js       when alerts are created and removed
scripts/backup.js   npm run backup
src/hydrate.js      builds the statement and post objects the API returns
public/             the browser app (plain HTML, CSS and JavaScript)
test/               end-to-end tests
```

## Planned

See https://github.com/timclaason/DSSM/issues. Still to come: polls and direct messages
(#7, #8), invites (#6), search by post text and privacy settings (#12), and groups (#13).
Alerts arrive by checking every 30 seconds; pushing them instantly over a websocket could
come later.
