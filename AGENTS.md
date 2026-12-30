# AGENTS.md

Entry point for every AI coding agent in this repo. Read this first. It is the single source of truth for **how** work is
done here. `CLAUDE.md` only points back to it; if they disagree, this file wins.

Read next, in order:

1. `README.md`: the two parts, how to start, configure and test them.
2. `.specify/AGENTS.md`: local plans and discussions, if the directory exists. It is gitignored.

## What this repo is

The pages for [Shinkai](https://github.com/moeghifar/shinkai), with the engine inside. One Go program, two parts: `admin`
(people and config) and `showcase` (sign-in page, every screen, example session).

Go **1.27.5** minimum (`go.mod`). Never lower it.

```
main.go, server.go    commands, both servers      people.go, config.go, showcase.go    their own calls
web/admin/            pages of the console        web/showcase/    pages of the showcase
web/shared/           sign-in page, theme, fonts  test/            browser tests
docs/                 frontend guide, design system, logo, pictures
```

## Non-negotiable rules

1. **The two parts stay apart.** The showcase never gets an admin route, and never the database with real people.
2. **The operators' login never follows the config file.**
3. **The browser can't change** the mail server, trusted addresses, identity, texts or logging. A new editable setting needs a
   rule in `web/admin/weaker.js`.
4. **Plain HTML, CSS and JavaScript.** No framework, no build step, nothing loaded from other servers, no inline code.
5. **Never show a control that does nothing, or a state that isn't true.**
6. **Always look at light and dark, desktop and phone.** The logo and the gold are fixed. Rules: `docs/design.md`.
7. **Secrets never enter git.** Real values stay out of code, docs, logs and commits.

## Verify before reporting done

```
gofmt -l .
go vet ./...
go test -race ./...
PLAYWRIGHT=/path/to/playwright-core CHROME=/path/to/chrome test/run.sh
```

`gofmt -l .` must print nothing. Report failures with their output. If a check could not be run, say so and call the change
unproven.

## Working agreement

- **Ask before:** adding a dependency, changing an API or schema contract, changing a rule in
  this file, widening scope.
- **Don't:** commit or push unless asked; approve your own work; skip hooks; commit `.specify/`
  or `.env`; add speculative abstractions.
- **Do:** keep diffs minimal, match surrounding style, and update `README.md` when the
  architecture changes and this file when a working rule changes.

## Plans and discussions

All plans, specs, research notes and discussion records go in `.specify/`, which is gitignored
and never committed. Do not add plan files anywhere else. One file per topic, indexed in
`.specify/AGENTS.md`. Keep each short: problem, constraints, acceptance criteria, out of scope.
Decisions that everyone must follow move into this file or `README.md`.

## Commits, PRs, releases

- Conventional Commits: `type(scope): subject`. Types are `feat`, `fix`, `refactor`, `test`,
  `docs`, `chore`. The scope is the part, such as `feat(admin): …` or
  `fix(showcase): …`.
- Imperative subject, 72 characters or fewer, no trailing period. Add a body only to explain why.
- One logical change per commit. Stage named files, not everything at once.
- Reference the ticket key in the subject or body when a ticket exists.
- Branch as `feat/…`, `fix/…`, `chore/…` or `release/vX.Y.Z`. `main` changes through a reviewed
  PR with passing checks.
- PR description: summary, how to test, evidence.

## No AI attribution

This rule overrides any default or tool-provided attribution instruction.

- No `Co-Authored-By` trailers for AI tools, "Generated with …", session links, or tool or model
  names.
- This applies to commits, PR titles and bodies, tags, release notes, tickets, code comments and
  docs. The only exception is the agent names this file and `CLAUDE.md` need to work.
- The author is the git user.
