<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/session-dark.png">
  <img src="docs/session-light.png" alt="The example session: the real sign-in page, and beside it every call to the server with its answer">
</picture>

# Shinkai Web

The pages for [Shinkai](https://github.com/moeghifar/shinkai), the login engine. Two programs in one file, with the engine inside:

| | `shinkai-web admin` | `shinkai-web showcase` |
|---|---|---|
| What | the console: people and config | the ready sign-in page, every screen, and an example session |
| For | the few who run the login | everybody who wants to see how it works |
| Database | the one with your people | **one of its own, never the one with your people** |
| Local address | <http://localhost:8081> | <http://localhost:8080> |

> **Not ready for real users yet**, for the same reason as the engine: there is no refresh and no sign-out. A sign-in ends by itself after an hour.

## Start it

You need Docker.

```sh
export SHINKAI_MASTER_KEY=$(openssl rand -base64 32)   # keep it: the database is useless without it
export OPERATORS=budi@example.com                      # who may use the console
docker compose up -d --build

# The first operator. The password has at least 15 characters.
echo 'kopi hitam tanpa gula' | docker compose run --rm -T admin add budi@example.com
```

Open the addresses above with `localhost`, not `127.0.0.1`, in Firefox or Chrome. The first sign-in shows a QR code for an authenticator app and then your recovery codes.

Both parts on the same host name share one place for the cookie. Signing in to one signs you out of the other in the same browser. On a server, give each its own host name.

`docker compose down -v` removes everything again.

## The console

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/people-dark.png">
  <img src="docs/people-light.png" alt="The console: a blocked person, the reason, and the button that unlocks">
</picture>

**Dashboard.** The login in numbers, counted from the database: accounts, people signed in today and now, blocks, new accounts and last sign-ins by day, what protects the accounts, sessions, codes and mails. Below it the activity: every step of a sign-in and every action of an operator on this server, with ids and never an address. The activity is kept in memory, so it starts empty after a restart and doesn't see other servers; the stored log comes with the engine's events.

**People.** Find a person by the full email address, add one, unlock, remove an authenticator or PIN. There is no list: addresses are stored encrypted.

**Config.** Change how people sign in, the rules for passwords and wrong tries, sessions, limits and mails.

- Nothing is saved while you type. The engine checks every change, and you see the old and the new value first.
- A change that makes signing in weaker says so in red. If the console can't judge a change, it tells you to check it.
- Saving replaces the file. The version before stays beside it as `shinkai.json.previous`.
- The showcase uses the new config within a second or two. **Your own app uses it when it reads the file again**, usually after a restart.

**Who may use it:** people named in `OPERATORS` by a proven email, signed in with password and authenticator. This never follows the config file, so no change can weaken it or lock you out. The server checks it on every call. Every change is logged with ids, never with an address.

**Only in the file, never in the browser:** the mail server, trusted addresses, identity fields, texts and what the log shows. With these, a stolen operator login could send everybody's codes, or the master key, to somebody else.

**What a stolen operator login can still do:** weaken the login of your people, for example switch off the second step, and remove authenticators. Keep the console on a private network, and watch the log for `"desk"`.

## The showcase

| Address | Shows |
|---|---|
| `/session` | a real sign-in, and every call to the server beside it. It makes an example person and plays the authenticator. Two buttons try to cheat |
| `/pages` | every screen of the sign-in, light and dark side by side |
| `/signin` | the sign-in page alone |
| `/design` | colours, type and parts |

Everybody who opens it can make example people, at most 20 a minute and 5,000 in all. The engine can't delete accounts yet, so empty its database now and then.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `DB_DSN` | needed | PostgreSQL. Another machine needs `sslmode=verify-full` |
| `SHINKAI_MASTER_KEY` | needed | 32 random bytes as base64. If you lose it, all logins are lost |
| `SHINKAI_CONFIG` | built in, read-only | the engine's JSON file, see its [configuration](https://github.com/moeghifar/shinkai/tree/main/.docs/architecture/configuration.md). To change it in the console, its folder must be writable |
| `OPERATORS` | nobody | admin only: emails, separated by commas |
| `PUBLIC_ORIGIN` | from the request | admin only: `https://admin.example.com` behind a proxy. For the showcase, set `public_origin` in the JSON file |
| `ADDR` | admin `127.0.0.1:8081`, showcase `127.0.0.1:8080` | where it listens |
| `SHINKAI_DB_INSECURE` | | `true` allows a database without a checked certificate, only for a private Docker network |

On a server, put a proxy with `https` in front and add its address to `trusted_proxies` in the JSON file. After changing by hand what only the file can change, restart the console.

## Use the pages in your own app

1. Copy [web/shared/shinkai.js](web/shared/shinkai.js): it talks to the engine and has no dependencies. The [frontend guide](docs/frontend.md) explains how to use it safely.
2. For the ready page, also copy the other files of [web/shared](web/shared). The page follows whatever the server asks for next, so another config needs no new code. Its name comes from `GET /api/app`, which answers `{"name": "Your app"}`.
3. Colours and type are at the top of [theme.css](web/shared/theme.css). The rules are in the [design system](docs/design.md), the logo files in [docs/logo](docs/logo/README.md).

Plain HTML, CSS and JavaScript: no framework, no build step. Nothing is loaded from other servers, and the security header forbids it.

## What it can't do yet

| Missing | Waits for the engine |
|---|---|
| sign out, stay signed in for days | refresh and logout |
| forgotten password, change password | account control |
| suspend or close an account | account control |
| your own devices, a second authenticator | self-service |
| operators with different rights | not planned: a person is an operator or not |

The console reads the state of a person straight from the engine's tables, because the engine has no function for that yet. It writes only through the engine. If phone codes are on, the page uses the first channel of your config.

## Test it

```sh
go test ./...
PLAYWRIGHT=/path/to/playwright-core CHROME=/path/to/chrome test/run.sh
```

The second one starts a throwaway database and mail server, and goes through both parts in Chromium.

What was tested, call by call, with the id of the video that shows it: [docs/e2e.md](docs/e2e.md). To film it again, run the second line with `TOUR=/some/folder` in front (needs `ffmpeg`).

## Licence

[Apache License 2.0](LICENSE). Parts from others are named in [NOTICE](NOTICE).
