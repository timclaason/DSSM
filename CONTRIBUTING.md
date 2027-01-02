# Contributing to DSSM

Thanks for being here. DSSM (Damn Small Social Media) is meant to stay small enough that
one person can understand all of it, and that makes it a good project to contribute to:
you can read the whole thing before changing any of it.

All kinds of help are welcome:

- **Use it and tell us what breaks.** Run `npm run demo`, click around, and
  [open an issue](https://github.com/timclaason/DSSM/issues/new/choose) for anything that's
  wrong or confusing.
- **Improve the docs.** If something here or in the readme tripped you up, fix it.
- **Write code.** Pick up an issue labeled
  [good first issue](https://github.com/timclaason/DSSM/labels/good%20first%20issue) or
  [help wanted](https://github.com/timclaason/DSSM/labels/help%20wanted), or propose
  something new.
- **Review.** Trying out someone else's pull request and saying what you found is
  genuinely useful.

Questions and half-formed ideas belong in
[Discussions](https://github.com/timclaason/DSSM/discussions).

## Before you start on something big

For anything larger than a small fix, comment on the issue (or open one) first and say
how you plan to do it. That avoids two people building the same thing, and avoids
finding out after the work is done that it doesn't fit. Small, obvious fixes can go
straight to a pull request.

## Setting up

You need [Node.js](https://nodejs.org) 20 or later and git.

```sh
git clone https://github.com/<you>/DSSM.git   # your fork
cd DSSM
npm install
```

| Command | What it does |
| --- | --- |
| `npm run demo` | Starts a populated demo site (its own database, `db/demo.db3`). Sign in as `rosa@example.com` / `demo-password`, who is the administrator. |
| `npm run dev` | Starts your dev site (`db/dev.db3`) and restarts it when files change. |
| `npm start` | Starts without restarting on changes. |
| `npm test` | Runs every test. |
| `npm run backup` | Writes a safe copy of the database to `backups/`. |

All of them serve the app at http://localhost:3030. Delete `db/demo.db3*` or
`db/dev.db3*` to start that site over.

## How the code is laid out

```
index.js              starts the server and handles shutdown signals
knexfile.js           database configuration (SQLite)
migrations/           the schema, one file per change
src/server.js         start and clean stop
src/app.js            wires the Feathers app together
src/services/         one file per area of the API (users, statements, feed, alerts, ...)
src/policy.js         account status, daily limits, who can see whom
src/hydrate.js        builds the statement and post objects the API returns
src/alerts.js         when alerts are created and removed
src/security.js       headers, error hiding, the shared sign-in check
src/ratelimit.js      sign-in and sign-up limits
src/validate.js       request validation (TypeBox schemas)
src/lookups.js        ids of the seeded lookup rows
public/               the browser app: plain HTML, CSS and JavaScript, no build step
scripts/              demo and backup
test/                 end-to-end tests
deploy/, Dockerfile, docker-compose.yml   ready-made deployments
```

The server is [Feathers 5](https://feathersjs.com) on Koa, with
[Knex](https://knexjs.org) and SQLite. A request goes through Koa middleware (headers,
static files, body parsing), then to a Feathers service in `src/services/`, whose hooks
check sign-in (`requireAuth`) before the service method runs. Services validate input,
apply the rules in `src/policy.js`, talk to the database through Knex, and return objects
built by `src/hydrate.js`.

## Conventions

**Database**

- Table names are PascalCase, and every primary key is an artificial key named
  `[TableName]Id`. Index every foreign key.
- Lookup tables (statuses, natures, types) are seeded with fixed ids in their migration,
  and `src/lookups.js` mirrors those ids. Add to both.
- **Never edit a migration that is already on `main`.** Sites already ran it. Add a new
  migration instead, with a working `down`, and try both directions.
- SQLite only, for now. That's deliberate.

**API**

- Validate every input with a TypeBox schema and `validate()` from `src/validate.js`, with
  `additionalProperties: false`.
- Protect services with `requireAuth` from `src/security.js`, not `authenticate('jwt')`
  directly, so forced password changes are enforced everywhere.
- Never return `Password` or `TokenVersion`, or another person's `Email`.
- Throw errors from `@feathersjs/errors`, with messages written for the person using the
  site: "You can only edit your own profile.", not "EPERM".
- Anything that lists other people's content must leave out people the viewer has muted
  or blocked, people who blocked the viewer, and banned people. Use `hiddenUserIds()`
  from `src/policy.js`. Never reveal that someone muted or blocked you.

**Frontend**

- Plain JavaScript, no framework and no build step. Keep it that way unless there's an
  issue agreeing otherwise.
- Build elements with the `h()` helper, and never use `innerHTML`: user text must always
  stay text. The Content-Security-Policy blocks inline scripts, so don't add any.
- Write interface text in plain, friendly sentences.

**Style**

- CommonJS (`require`), two-space indentation, and match the style of the file you're in.
- Keep functions small and name them for what they do. A short comment explaining *why*
  beats a long one explaining *what*.

## Tests

Every change that affects behavior comes with tests. They live in `test/*.test.js` and use
Node's built-in test runner. Most start a real server on an in-memory database and call the
API over HTTP; `test/helpers.js` does the setup:

```js
const { startTestServer, person } = require('./helpers')

const site = await startTestServer()
const res = await site.request('POST', '/setup', { SiteName: 'Test', Admin: person('admin') })
```

Run everything with `npm test`. To run one file:
`NODE_ENV=test node --test test/alerts.test.js`.

For frontend changes, also try them in a browser, including with a signed-out user and a
non-admin account, in light and dark mode.

## Pull requests

1. Fork the repository and create a branch from `main` (`feature/image-uploads`,
   `fix/feed-paging`, and so on).
2. Keep the pull request focused on one thing. Several small ones are easier to review
   than one large one.
3. Make sure `npm test` passes. CI runs the tests on Node 20, 22 and 24 and checks that the
   Docker image builds, starts and stops cleanly.
4. Fill in the pull request template: what changed, why, and how you tested it. Add
   screenshots for anything visible.
5. Request a review from the maintainer, **timclaason**.

Commit messages start with a short summary in the imperative ("Add image uploads", not
"Added image uploads"), optionally followed by a blank line and more detail.

## Reporting bugs and asking for features

Use the [issue forms](https://github.com/timclaason/DSSM/issues/new/choose). For bugs,
say what you did, what you expected, and what happened instead. Steps that reproduce it on
`npm run demo` are ideal.

**Security problems are different:** please don't open a public issue. See
[SECURITY.md](SECURITY.md).

## Code of Conduct

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Releases

Maintainers release by bumping the version and pushing a matching tag:

```sh
npm version 0.2.0 --no-git-tag-version   # updates package.json and package-lock.json
# commit that through a pull request, then on main:
git tag v0.2.0 && git push origin v0.2.0
```

The Release workflow checks that the tag matches `package.json`, checks that the image
starts healthy, then publishes `ghcr.io/timclaason/dssm` for amd64 and arm64, tagged
`0.2.0`, `0.2` and `latest`. Write the release notes on GitHub from the merged pull requests.

## License

DSSM is licensed under the [Apache License 2.0](LICENSE). By contributing, you agree that
your contributions are licensed under it too.
