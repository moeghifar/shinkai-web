<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/signin-dark.png">
  <img src="docs/signin-light.png" alt="The sign-in page: email and password on the left, the Shinkai logo large on the right">
</picture>

# Shinkai UI

The pages for [Shinkai](https://github.com/moeghifar/shinkai), the login engine: sign in, your account, and a desk for the people who run it. One program with the engine inside, and PostgreSQL. Use it as it is, or as an example for your own pages.

> **Not ready for real users yet**, for the same reason as the engine: there is no refresh and no sign-out. A login ends by itself after an hour.

## Start it

You need Docker.

```sh
export SHINKAI_MASTER_KEY=$(openssl rand -base64 32)   # keep it: the database is useless without it
export OPERATORS=budi@example.com                      # who may use the desk
docker compose up -d --build

# The first person. At least 15 characters.
echo 'kopi hitam tanpa gula' | docker compose run --rm -T ui add budi@example.com
```

Open <http://localhost:8080> (not `127.0.0.1`), in Firefox or Chrome. The first login shows a QR code for an authenticator app and then your recovery codes.

`docker compose down -v` removes everything again.

## What is in it

| Address | For |
|---|---|
| `/` | sign in, step by step, and then who you are and until when |
| `/desk` | operators: find a person by email, add one, unlock, remove an authenticator or PIN |
| `/design` | the colours and type, light and dark side by side |
| `/v1/...` | the engine, for your own apps |

**The sign-in page has no fixed order.** It shows what the server asks for next: password, PIN, code by email or message, authenticator app, recovery code, or adding one of them. Change the config and the page follows.

**Who may use the desk:** people named in `OPERATORS` by a proven email, and only when signed in with a second step. The server checks this on every call. Every change is logged with the ids of the operator and the person, never with an address.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `DB_DSN` | needed | PostgreSQL. Another machine needs `sslmode=verify-full` |
| `SHINKAI_MASTER_KEY` | needed | 32 random bytes as base64. If you lose it, all logins are lost |
| `SHINKAI_CONFIG` | [config/default.json](config/default.json) | the engine's JSON file, see its [configuration](https://github.com/moeghifar/shinkai/tree/feat/login-initialization/.docs/architecture/configuration.md) |
| `OPERATORS` | nobody | emails, separated by commas |
| `ADDR` | `127.0.0.1:8080` | where it listens |
| `SHINKAI_DB_INSECURE` | | `true` allows a database without a checked certificate, only for a private Docker network |

[config/password-pin.json](config/password-pin.json) is a second example: password and PIN.

On a server, put a proxy with `https` in front, add its address to `trusted_proxies` and set `public_origin` in the JSON file.

## Make it yours

- **Colours and type:** [web/theme.css](web/theme.css) holds all of them, at the top. The rules are in the [design system](https://github.com/moeghifar/shinkai/tree/feat/login-initialization/.docs/design.md).
- **Words and layout:** plain HTML in [web/](web), no build step, no framework.
- **Your own app:** copy [web/shinkai.js](web/shinkai.js) and follow [web/app.js](web/app.js).

Nothing is loaded from other servers, and the security header forbids it. Fonts and the QR code come from this program.

## What it can't do yet

| Missing | Waits for the engine |
|---|---|
| sign out, stay signed in for days | refresh and logout |
| forgotten password, change password | account control |
| suspend or close an account | account control |
| your own devices, adding a second authenticator | self-service |
| operators with different rights | not planned: a person is an operator or not |

The desk reads the state of a person straight from the engine's tables, because the engine has no function for that yet. It writes only through the engine.

If phone codes are on, the page uses the first channel of your config.

## Test it

```sh
go test ./...
PLAYWRIGHT=/path/to/playwright-core CHROME=/path/to/chrome test/run.sh
```

The second one starts a throwaway database and mail server, and goes through every page in Chromium: first login, wrong password, recovery code, PIN, code by email, the desk, and somebody who may not use it.

## Licence

[Apache License 2.0](LICENSE). Parts from others are named in [NOTICE](NOTICE).
