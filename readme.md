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

To start over with a fresh site, stop the server and delete the database file.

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
| `GET /users?q=text`, `GET /users/:id`, `PATCH /users/:id` | Search, view a profile, edit your own |
| `GET /connections[?direction=incoming]`, `POST /connections`, `DELETE /connections/:id` | `{ SystemUserId, Nature }`, where Nature is Friend, Acquaintance, Mute or Block |
| `POST /statements`, `GET /statements/:id`, `DELETE /statements/:id` | Post or reply (`{ Statement, ReplyToStatementId? }`), view a thread, delete |
| `POST /shares`, `DELETE /shares/:UserPostId` | Share or un-share `{ UserStatementId }` |
| `POST /reactions`, `DELETE /reactions/:UserStatementId` | `{ UserStatementId, Reaction }` |
| `GET /feed?scope=connections\|everyone\|user&SystemUserId=&before=&limit=` | Newest first; page with `before=nextBefore` |
| `POST /admin-actions` | Admins: `{ SystemUserId, Action, Days? }`, where Action is verify, activate, limit, suspend, ban, promote or demote |

## Layout

```
index.js            starts the server
knexfile.js         database configuration (SQLite)
migrations/         schema
src/app.js          wires the Feathers app together
src/services/       one file per area of the API
src/policy.js       account status, limits, blocking rules
src/hydrate.js      builds the statement and post objects the API returns
public/             the browser app (plain HTML, CSS and JavaScript)
test/               end-to-end tests
```

## Planned

See https://github.com/timclaason/DSSM/issues. Still to come: polls and direct messages
(#7, #8), alerts and invites (#6), search by post text and privacy settings (#12), and
groups (#13).
