# Contributing to Latticine

Thanks for your interest in Latticine, an open-source collection of analysis tools for people
who study financial markets. It is before its first release, so expect things to change.

The [README](README.md) says what it does today, and the [roadmap](ROADMAP.md) says what it
is for and what is planned. It is an analysis tool, not a trading tool: it gives no advice
and sells no signals, and contributions keep to that.

## Ground Rules

- Be civil. Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
- Security issues go to private vulnerability reporting, never a public issue. See
  [SECURITY.md](SECURITY.md).
- Everything else goes in the issues: bug reports, feature requests and questions alike.
- For anything substantial, open an issue first so the scope is agreed before you write code.
  The roadmap lists the planned work in steps; say which step a change belongs to.
- No commercial product is named in code, tests or docs, and no feature is modelled on one.
- Everything is MIT licensed. A dependency is added only when a task cannot be done well
  without it, and only under a licence that fits. The technical analysis and charting
  libraries are vendored, not installed (see the README).

## Development Setup

Fork the repository, clone your fork, then:

```bash
npm ci             # Node 22 or later
npm run dev        # http://127.0.0.1:4810/, the interface reloading as you edit
```

The app runs on any Node from 22. The test tools ask for a recent one: 22.22.2 or later in
the 22 line, 24.15 or later in the 24 line, or 26 on.

## Checks Before Opening a Pull Request

```bash
npm run typecheck
npm run lint
npm test
npm run faults
npm run build
npm audit
```

CI runs the same six on every push to `main` and on every pull request. Its audit fails on an
advisory that is moderate or higher, where the plain command also fails on a low one.

`npm run lint` checks the two rules of React hooks, names that are declared and never used,
and comments that switch a rule off where nothing would be reported. It is not a formatter and
holds no rule of style. A comment that switches a rule off says why on the line above it.

`npm run faults` makes each wrong change listed in `scripts/planted-faults/` in turn and
requires a test to fail for it. A fault names a piece of the code by its text, so a change that
moves that text needs the set changed with it; the run says which fault no longer applies.
The whole run takes over an hour, so CI gives it a job of its own in three parts side by side,
and `npm run faults -- <set>` runs only the sets named. `npm run faults -- --part 1/3` runs
one part of three: the faults are dealt into the parts in turn, so the parts together are
every fault once.

A test that renders a part of the interface is a `.test.tsx` file in `packages/ui/test`. Its
first line is `// @vitest-environment jsdom`, which gives it a page, and it takes `render`,
`screen` and `userEvent` from `./page.ts`. The other tests run without a page. The page tools
are development dependencies and are in nothing the interface ships.

## What a Change Needs

The roadmap sets out the [rules every task keeps](ROADMAP.md#rules-every-task-keeps). In
short:

- No look-ahead: a value is known when its bar closes and not before, and a new column goes
  through the look-ahead check.
- A figure is judged against chance, and says so when it does not pass.
- Results can be reproduced: random draws are seeded.
- Limits are stated where the data cannot settle something.
- Tests on hand-built cases or published examples, and the page in `docs/`, land with the
  change.
- Names, labels, buttons, column headers and headings are in Title Case.

## Commit Style

One logical change per commit, with a subject that says what changed in a plain sentence, for
example `A bar opens its path only while Path is on`.

## Pull Request Process

1. Fork the repository and branch off `main`.
2. Make your change, with its tests and docs.
3. Run the checks above.
4. Open the pull request and link the issue it addresses (`Closes #123`).
5. Expect at least one round of review.

## Where Things Live

The [README](README.md#layout) sets out the layout of the repository. A fuller contributor
guide and an overview of the architecture are on the roadmap (step 16.4).
