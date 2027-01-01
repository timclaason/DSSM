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
| `HOST` | `0.0.0.0` | Address to listen on (`127.0.0.1` to accept only local connections) |
| `DSSM_SECRET` | generated into `secret.key` next to the database | Secret used to sign sign-in tokens |
| `DSSM_TRUST_PROXY` | off | Set to `1` only behind a reverse proxy (see below) |

To start over with a fresh site, stop the server and delete the database file
(and its `-wal` and `-shm` files, if present).

## Running it for real

DSSM runs as one site per install, as a single Node process behind HTTPS. There are two
ready-made ways to do that. Either way, everything worth keeping is one folder: the SQLite
database and `secret.key` next to it.

### Option 1: Docker Compose (simplest)

You need a server with Docker, a domain name pointing at it, and ports 80 and 443 open.

```sh
git clone https://github.com/timclaason/DSSM.git && cd DSSM
echo "DSSM_DOMAIN=social.example.com" > .env
docker compose up -d
```

Then visit `https://social.example.com` and set up your site. [Caddy](https://caddyserver.com)
gets and renews the HTTPS certificate automatically and is the only thing exposed to the
internet. DSSM keeps its data in the `dssm-data` volume.

- Logs: `docker compose logs -f dssm`
- Update: `git pull && docker compose up -d --build`
- Back up: `docker compose exec dssm npm run backup -- /data/backups`, then copy the
  backup out of the volume along with `secret.key`, e.g. with
  `docker compose cp dssm:/data ./dssm-data-copy`

### Option 2: systemd, without Docker

Install Node.js 20 or later and Caddy on the server, then follow the steps at the top of
[`deploy/dssm.service`](deploy/dssm.service). DSSM listens only on `127.0.0.1:3030` and
keeps its data in `/var/lib/dssm`. Point Caddy at it in `/etc/caddy/Caddyfile`:

```
social.example.com {
    reverse_proxy localhost:3030
}
```

- Logs: `journalctl -u dssm -f`
- Update: pull the new code into `/opt/dssm`, run `npm ci --omit=dev`, then
  `sudo systemctl restart dssm`
- Back up: `cd /opt/dssm && sudo -u dssm NODE_ENV=production DSSM_DB=/var/lib/dssm/dssm.db3 npm run backup -- /var/lib/dssm/backups`

### Things that apply either way

**Proxy trust.** Both setups set `DSSM_TRUST_PROXY=1`, so DSSM sees visitors' real IP
addresses (for the sign-in limits) and knows requests arrived over HTTPS. That's safe only
because DSSM can't be reached except through the proxy. Never set it on a DSSM that is
reachable directly, or anyone could fake their IP address.

**Health.** `GET /health` answers `{"status":"ok"}` when DSSM can reach its database and
503 otherwise. Docker uses it, and it suits any uptime monitor.

**Stopping and updating.** On SIGTERM (`docker stop`, `systemctl stop`, Ctrl+C), DSSM
finishes requests in flight, closes the database cleanly and exits. Migrations run at
startup, so an update is just new code and a restart.

**Backups.** `npm run backup` is safe while the site is running. Don't copy the `.db3`
file directly while the site is up; recent changes may still be in its `-wal` file. Keep
`secret.key` (or your `DSSM_SECRET`) with your backups. Without it, a restored site works
but everyone has to sign in again. To restore, stop DSSM, put the backup file at the
`DSSM_DB` path (Docker: `/data/dssm.db3`), and start it.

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
index.js            starts the server and handles shutdown signals
src/server.js       start and clean stop
src/health.js       GET /health
Dockerfile, docker-compose.yml, deploy/   ready-made deployments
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
