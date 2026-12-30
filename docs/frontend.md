# Frontend guide: safe and easy

For whoever builds the login page or the app. Which call comes when is in [Using the API](https://github.com/moeghifar/shinkai/tree/feat/login-initialization/.docs/usage.md); this page is about putting it into a real frontend.

- [Web in 4 steps](#web-in-4-steps)
- [Rules that keep it safe](#rules-that-keep-it-safe)
- [Good forms](#good-forms)
- [Calling your own API](#calling-your-own-api)
- [Frontend and API on different addresses](#frontend-and-api-on-different-addresses)
- [Mobile apps](#mobile-apps)
- [When it doesn't work](#when-it-doesnt-work)
- [Checklist before going live](#checklist-before-going-live)

## Web in 4 steps

### 1. Put the API on the same address as your page

```text
https://app.example.com/        your frontend
https://app.example.com/v1/     Shinkai
```

This is the easiest and the safest way: no CORS, and the cookies just work. Your proxy sends `/v1/` to Shinkai. With nginx:

```nginx
location /v1/ {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

Put the address of the proxy into `trusted_proxies`. Without that, Shinkai doesn't believe these headers, and refuses the login with `ORIGIN-FORBIDDEN`.

### 2. Copy one file

Copy [shinkai.js](../web/shared/shinkai.js) into your project. It has no dependencies and works with React, Vue, Svelte or plain JavaScript. It makes the key of the browser, signs every call and keeps the ticket. **Don't write the signing yourself.**

### 3. Log in

```js
import { Login, ShinkaiError } from './shinkai.js';

const login = new Login();   // one for the whole login, not a new one for each step

// the first form
let state = await login.start('identifier_password', { identifier: email, password });

// after each answer
if (state.done) {
  location.replace('/');     // signed in
} else {
  showForm(state);           // state.action and state.methods say which form
}

// every next form
state = await login.step(method, typed);
```

What `showForm` has to do:

| `state` | Do |
|---|---|
| `methods` has `pin`, `mfa_authenticator` or `recovery_code` | show one input |
| `methods` has `email_otp` or `phone_otp`, and `sent` is `undefined` | `await login.sendCode(method)`, then show one input. For `phone_otp`: `sendCode(method, 'sms')` or `'whatsapp'` |
| the same, and `sent` is set | the code is on its way, show one input |
| `action` is `setup`, with `pin` | "Choose a PIN" |
| `action` is `setup`, with `mfa_authenticator` | `const { otpauth_url, secret } = await login.setup(method)`, show the QR code and the secret, then one input |
| `done`, with `recoveryCodes` | show them before you go on: they never come again |

Handle errors in one place:

```js
try {
  state = await login.step(method, typed);
} catch (e) {
  if (!(e instanceof ShinkaiError)) return show('No connection. Please try again.');
  if (e.code === 'LOGIN-EXPIRED' || e.code === 'PIN-LOCKED') return startAgain();
  show(e.retryAfter ? `${e.message}. Wait ${e.retryAfter} seconds.` : e.message);
}
```

After a wrong code or PIN the same login goes on: let the person type again and call `step` again.

### 4. Ask who is signed in

```js
const session = await login.session();   // null: nobody
```

Call it when the app starts. Scripts can't read the cookies, and that is on purpose. A session lasts 1 hour by default, and it can end earlier, for example when the person logs in with another browser. So be ready for a 401 from your API at any time: show the login page.

> Refresh and logout aren't built yet. Until then, people log in again after an hour. Don't fake a logout by hiding the page: the session would still be open.

## Rules that keep it safe

| Do | Why |
|---|---|
| **Never put tokens, tickets, passwords or codes into `localStorage`, `sessionStorage`, an address or a log** | every script on the page, browser extensions and log tools could read them. `shinkai.js` keeps the ticket in memory only |
| **Only 200 means signed in**, and only the server says so | 202 is also a success for `fetch` (`res.ok`). `state.done` does this for you |
| **What the frontend hides isn't protected.** Check the session in your backend for every request | anybody can change the page in their own browser |
| **Never send `type: "mobile"` from a website** to get the tokens into your script | the server refuses it. The cookies are the safe place |
| **Make the QR code in the browser**, with a library in your bundle | `otpauth_url` holds the secret. An online QR service would get it |
| **Show texts from the server as text** (`textContent`, `{value}` in React), never as HTML | otherwise a text could become a script |
| **After the login, go only to your own pages.** Accept `?next=` only if `new URL(next, location.origin).origin === location.origin` | otherwise a link can send people from your real login page to a fake one |
| **No scripts of others on the login page**: ads, chat, session recording, tag managers | they can read what is typed |
| **Don't explain a failed login better than the server does** | "this email doesn't exist" tells strangers who has an account |

Send this header with the login page. It stops most injected scripts and stops others from framing your page:

```text
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

**What the key of the browser can and can't do.** It can't be copied out of the browser, so a stolen ticket is useless elsewhere. But a bad script on your page can still use it while the page is open. That's why the rules about scripts matter most.

## Good forms

| Input | Attributes |
|---|---|
| Email | `type="email" autocomplete="username"` |
| Password | `type="password" autocomplete="current-password"` |
| Code by message or from the app | `inputmode="numeric" autocomplete="one-time-code"` |
| PIN | `type="password" inputmode="numeric" autocomplete="off"` |

- Allow pasting everywhere. Password managers need it, and they make people safer.
- Keep codes and PINs as text: `012345` as a number loses its zero.
- Turn the button off while a call runs. A double click would use up a try.
- Empty the password, PIN and code fields after each call.
- Count down before "send again": `resendAfter` after `start`, `resend_after` after `sendCode`.
- An answer can take half a second on purpose, so that nobody can measure whether an account exists. Show that something is happening.
- Put errors into an element with `role="alert"`, so that screen readers say them.

## Calling your own API

The browser sends the cookie by itself:

```js
const res = await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
if (res.status === 401) showLogin();
```

| Your backend | How it checks |
|---|---|
| Go with Fiber | `sk.RequireSession()` in front of the route. It also refuses requests from other websites |
| anything else | forward the token to `GET /v1/session`: 200 has the `account_id`, 401 is nobody, anything else is an error and **never** signed in |

With "anything else" there are two things to do yourself:
- **For every request that changes something, compare the `Origin` header with your own address** and refuse others. `GET /v1/session` can't see where the original request came from.
- Take the `account_id` only from this answer, never from the request.

403 `MFA-REQUIRED` means that this page needs a login with MFA that isn't too old. For now, a new login is the way to do it.

## Frontend and API on different addresses

Only if you can't avoid it.

| Page and API | Works? |
|---|---|
| `app.example.com` and `api.example.com` | yes: the same site |
| `myapp.com` and `api.other.com` | **no**: browsers don't send the cookies there. Use a proxy on your own address |

For the first case:

1. Add the page to `trusted_origins`: `["https://app.example.com"]`. The standalone service then sends the CORS headers. In your own Go app you add CORS yourself, with credentials allowed.
2. `new Login('https://api.example.com')`.
3. Use `credentials: 'include'` in your own `fetch` calls to that address, too.
4. Allow that address in `connect-src` of the header above.

Every address in `trusted_origins` can act for people who are signed in. List only your own, never one where others can put pages. Read the waiting time from `retryAfter`: the `Retry-After` header isn't visible across addresses.

## Mobile apps

The calls are the same, with these differences:

| Topic | Mobile |
|---|---|
| `device.type` | `mobile` |
| Tokens | `access_token` and `refresh_token` in the 200, then `Authorization: Bearer <access_token>` |
| Where to keep them | iOS Keychain (`WhenUnlockedThisDeviceOnly`), Android: encrypted with a key from the Keystore. Never in plain preferences or files, and not in backups |
| Device key | P-256 in the Secure Enclave or Android Keystore, so that it never leaves the phone |
| Headers | no `Origin`. Call from native code: a request from a WebView is refused |

**Two traps with the key:**

- **The signature** must be 64 bytes (`r` and `s`, 32 bytes each). Android and `SecKeyCreateSignature` on iOS give DER, about 70 bytes: convert it. In CryptoKit use `rawRepresentation`.
- **The public key** must be 65 bytes and start with `0x04`. In CryptoKit that is `x963Representation`. Android gives X.509: take the point out of it.

Both are sent as base64url without `=`: 86 and 87 characters. [examples/client](https://github.com/moeghifar/shinkai/tree/feat/login-initialization/examples/client) does all calls in Go and is good to compare with.

## When it doesn't work

| You see | Usual reason |
|---|---|
| `ORIGIN-FORBIDDEN` | the proxy doesn't pass `Host` or `X-Forwarded-Proto`, or isn't in `trusted_proxies`. Or the page isn't in `trusted_origins` |
| 200, but `session()` is `null` | the cookies weren't kept: no `https`, or a different site. Locally use `http://localhost`, not `127.0.0.1`, and Firefox or Chrome: Safari needs `https` |
| `crypto.subtle` is undefined | the page isn't on `https` or `localhost` |
| `LOGIN-VALIDATION` with `meta.server_time` | the clock of the device is more than 5 minutes wrong |
| `LOGIN-VALIDATION` otherwise | an unknown or repeated field, or the body was changed after signing |
| `LOGIN-EXPIRED` right after a correct step | an old ticket: use one `Login` object, and don't send a step twice |
| works alone, but not with the development server | its proxy changes the `Host` header. In Vite, use the long form of `server.proxy` with `changeOrigin: false` |

## Checklist before going live

- [ ] `https` everywhere, page and API on the same address
- [ ] the proxy is in `trusted_proxies`, and `trusted_origins` holds only your own addresses, or nothing
- [ ] `public_origin` is the address people type, such as `https://id.example.com`
- [ ] no token, ticket, password or code in storage, addresses, logs or error reports
- [ ] the CSP header is on, and no scripts of others on the login page
- [ ] your backend checks the session for every request, and the `Origin` for every change
- [ ] a 401 at any time leads to the login page
- [ ] tried: wrong password, wrong code 5 times, "send again", reload in the middle, two tabs, back button
- [ ] a password manager can fill the form, and pasting a code works
