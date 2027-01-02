<h1 align="center">DSSM</h1>

<p align="center">
  <strong>Damn Small Social Media</strong>: your own small social network, running in one command.
</p>

<p align="center">
  <a href="https://github.com/timclaason/DSSM/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/timclaason/DSSM/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache%202.0-blue"></a>
  <img alt="Node 20+" src="https://img.shields.io/badge/node-20%2B-brightgreen">
  <a href="CONTRIBUTING.md"><img alt="Contributions welcome" src="https://img.shields.io/badge/contributions-welcome-orange"></a>
</p>

<p align="center">
  <img src="docs/images/feed.png" alt="The home feed of a DSSM site called Maple Street Makers, with posts, reactions and a share" width="720">
</p>

DSSM is a self-hosted social network for a club, a neighborhood, a classroom, a team, or a
group of friends: people who want a place of their own, without ads, algorithms or
someone else's rules. You start it, name your site, set the house rules, and make
yourself its administrator, all from the browser. Then people sign up, post, reply,
react, share and connect.

It is deliberately small. One Node.js process, one SQLite file, no build step, and a
frontend in plain JavaScript you can read in an afternoon.

## Try it

You need [Node.js](https://nodejs.org) 20 or later.

```sh
git clone https://github.com/timclaason/DSSM.git && cd DSSM
npm install
npm run demo
```

Open http://localhost:3030 and sign in as `rosa@example.com` with the password
`demo-password`. The demo is a small fictional community with posts, replies, reactions
and alerts, and it has its own database, so you can click around freely.

To start your own site instead, run `npm start` and open http://localhost:3030. The
first visit shows the setup screen. For a real, public site, see
[Running it for real](#running-it-for-real); it's one `docker compose up` behind
automatic HTTPS.

## What you get

- **Your site, your rules.** Name and tagline; daily limits on posts, replies, shares and
  new connections; a character limit; optional approval of new members; and automatic
  deletion of old posts if you want it.
- **The social basics.** Posts, replies in threads, shares, reactions (👍 ❤️ 👎 😠), and
  profiles.
- **Connections on your terms.** Friends and acquaintances fill your feed. Mute hides
  someone; block also stops them from interacting with you. Nobody gets an alert when
  they're muted or blocked.
- **A feed without an algorithm.** Your connections' posts, newest first, plus an
  "Everyone" view.
- **Alerts** for replies, reactions and new connections, with an unread count in the header.
- **Moderation.** Verify, limit to reading, suspend (for a set number of days if you like),
  ban, reinstate, reset passwords, and appoint other admins.
- **Sensible security.** Sign-in rate limits, sessions that end when a password changes,
  security headers, and no internal details in error messages.
- **Easy to run.** Docker Compose with Caddy for automatic HTTPS, or a systemd unit, plus
  a health check, clean shutdowns and safe live backups.
- **Light and dark**, following your system setting.

<table>
  <tr>
    <td width="50%"><img src="docs/images/setup.png" alt="The setup screen, where the site gets its name, house rules and first administrator"><br><sub>Setting up a new site</sub></td>
    <td width="50%"><img src="docs/images/thread.png" alt="A thread with the original post and a reply"><br><sub>A thread</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/alerts.png" alt="The alerts page listing reactions, replies and new friends"><br><sub>Alerts</sub></td>
    <td width="50%"><img src="docs/images/feed-dark.png" alt="The home feed in dark mode"><br><sub>Dark mode</sub></td>
  </tr>
</table>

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
- Update: `git pull && docker compose pull && docker compose up -d`. This uses the
  published image, `ghcr.io/timclaason/dssm`. To stay on one release, add
  `DSSM_VERSION=0.1.0` to `.env`. To run your own changes, replace the `image:` line in
  `docker-compose.yml` with `build: .` and use `docker compose up -d --build`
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

## Configuration

Everything is set through environment variables; none are required.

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

## Roadmap

What's planned, roughly in order: image uploads, privacy settings and search, direct
messages, polls, invites, groups, and instant alerts over websockets. Each one is (or will
be) an issue; see the [open issues](https://github.com/timclaason/DSSM/issues).

## Contributing

Contributions are welcome, from typo fixes to whole features. Start with
[CONTRIBUTING.md](CONTRIBUTING.md): it covers setting up, running the tests, how the code
is laid out, and how to pick something to work on. Issues labeled
[good first issue](https://github.com/timclaason/DSSM/labels/good%20first%20issue) are a
good place to begin, and questions are welcome in
[Discussions](https://github.com/timclaason/DSSM/discussions).

Please read the [Code of Conduct](CODE_OF_CONDUCT.md) before taking part, and report
security problems privately as described in [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE).
