# Security Policy

## Supported Versions

Latticine is before its first release (version 0.0.0). Security fixes land on the `main`
branch. Once releases begin, only the latest release will receive them.

| Version | Supported |
|---|---|
| The `main` branch | Yes |
| Anything older | No |

## Reporting a Vulnerability

**Please do not open a public issue for a security report.** Use private vulnerability
reporting: on this repository, open the **Security** tab and choose **Report a
vulnerability**.

We aim to acknowledge a report within **7 days** and to ship a fix or a mitigation within
**30 days** of confirming it. If you have not heard back, please follow up through the
maintainer contact form at <https://adamburgess.me/contact>.

Please include:

- a clear description of the issue and its impact;
- steps to reproduce (a request, a bar file or a settings file that shows it, if one applies);
- the commit the report applies to;
- any proof-of-concept code or screenshots.

## How Latticine Is Meant to Run

Latticine is a local tool. Its server listens on 127.0.0.1 only and answers only requests
addressed to `127.0.0.1:<port>` or `localhost:<port>`. Any request that changes something
must be JSON, and one that carries an `Origin` must come from the address the app is served
on. A request to `/api/` that a browser marks as coming from another site, or from another
port of the same machine (`Sec-Fetch-Site`), is refused. Every answer carries a content
policy that loads scripts, styles and data from the server itself only and lets no page
frame the app, with `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
`Cross-Origin-Resource-Policy: same-origin` and `Referrer-Policy: no-referrer`. Under
`npm run dev` the policy is looser, for what the development server adds to the page: scripts
and styles written into it, images held in it, and that server's socket on this machine. There
are no accounts and no sign-in: anyone who can reach the port on your machine can
use it. It is not built to be put on a network, or behind a proxy for other people to use,
and a server run that way is outside this policy.

## In Scope

- The local server (`packages/server`): the host and origin checks, the routes, and how it
  reads files under the data folders and the settings folder.
- The importer and the parsers, given a hostile bar file, exchange, instrument, profile or
  settings file.
- The expression language (`packages/research`), given a hostile expression.
- The interface (`packages/ui`): script injection through a file name, a symbol, an indicator
  descriptor or saved browser state.
- The vendoring scripts in `scripts/`.

## Out of Scope

- A server that has been exposed beyond 127.0.0.1.
- Vulnerabilities inside the vendored libraries (`vendor/`). Please report those upstream, and
  tell us if Latticine makes one reachable.
- Vulnerabilities in dependencies that are only used to build or test; `npm audit`, which runs
  in CI, tracks those.
- Anything that already needs access to your user account or your files.

## Disclosure

We prefer coordinated disclosure. Once a fix is released we publish a security advisory that
credits the reporter, unless they ask to stay anonymous.
