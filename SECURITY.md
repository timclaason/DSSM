# Security policy

DSSM holds people's accounts and conversations, so security problems matter. Thank you for
reporting them responsibly.

## Reporting a vulnerability

**Please don't open a public issue.** Instead, report it privately through GitHub:
go to the repository's **Security** tab and choose **Report a vulnerability**. Only the
maintainer can see the report.

Please include:

- what the problem is and what an attacker could do with it
- steps to reproduce it, ideally against `npm run demo`
- the commit or release you tested, and how you were running DSSM (Docker, systemd, or
  `npm start`)

You'll get a reply as soon as the maintainer can manage. Once a fix is ready, it will be
released and the problem described publicly, with credit to you unless you'd rather not
be named.

## Supported versions

Fixes go into `main` and the latest release. Please update before reporting, in case it's
already fixed.

## What's in scope

Anything that lets someone read, change or delete what they shouldn't, get around the
sign-in limits, moderation or blocking, or take over an account. That includes finding
out that someone has muted or blocked you.

Problems that only exist in a setup the readme warns against are out of scope, for example
setting `DSSM_TRUST_PROXY=1` on a server that is reachable without the proxy, or serving
DSSM over plain HTTP.
