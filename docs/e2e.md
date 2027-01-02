# End-to-end test

Every feature used once in a real browser, as a person would, against a real engine, database and mail server. Each run is filmed: the videos have an id, and every result below names the video that shows it.

**Result: 65 of 65 checks passed** in 11 videos, with the engine at `main`, commit `fb13f0b`, on 2 January 2027. Browser: Chromium. Not covered: Firefox, Safari, real phones, screen readers.

Run it again: `TOUR=/some/folder PLAYWRIGHT=… CHROME=… test/run.sh`, then `node test/tour-doc.mjs /some/folder/results.json > docs/e2e.md`. The script is [test/tour.mjs](../test/tour.mjs). The videos are not kept in the repository: the run writes them into the folder, as `V01-first-sign-in.mp4` and so on.

## Videos

| Id | Shows | Result |
|---|---|---|
| V01 | First sign-in: password, authenticator, recovery codes | passed |
| V02 | Later sign-ins: authenticator code, then a recovery code | passed |
| V03 | What the server refuses: wrong password, skipped step, old ticket, too many tries | passed |
| V04 | PIN as second step: choose one, easy PIN refused, wrong PIN | passed |
| V05 | Code by email: sent by a real mail server, wrong code, unknown address | passed |
| V06 | Console: who gets in, find a person, add a person | passed |
| V07 | Console: a blocked person, unlock, lost phone | passed |
| V08 | Console: change the config, review, save; what is refused | passed |
| V09 | Every page of the sign-in and the design, light and dark, desk and phone | passed |
| V10 | Wrong authenticator codes: three tries, ten seconds, three rounds, then the login ends | passed |
| V11 | Console: the dashboard, with numbers from the tables and the activity of people and operators | passed |

## The login API

### `GET /v1/login/options`

All 2 checks passed.

- The page asks the server which first step it may show, and draws only that. (V01)
- With two ways in the config the page offers both: the password form and "Get a code by email instead". (V04)

### `POST /v1/login`

All 10 checks passed.

- A right password does not sign in: the server answers with a ticket and asks for the next step (Step 2). (V01)
- With an authenticator on the account the server asks for its code after the password, no set-up. (V02)
- A wrong password answers 401 LOGIN-INVALID with the text "Email or password is wrong": the same for an address that does not exist. (V03)
- After a few tries in a minute for one address the server answers 429 with the seconds to wait; the button counts them down and is off until then. (V03)
- An address without an account gets the same answer and text as a wrong password, so nobody can find out who has an account. (V03)
- Starting with email_otp sends a code and opens the code step; sending again is off for a while, with a countdown. (V05)
- An address without an account gets the same code step, and no mail: nobody can find out who has an account. (V05)
- Operators always sign in with password and authenticator, whatever the config file says. (V06)
- A new login with the right password and the right code works at once: the ended login blocks nobody. (V10)
- A right password uses up no limit: six right passwords in a row for one address, none is refused with 429. (V10)

### `POST /v1/login/setup`

All 3 checks passed.

- The server makes the key of a new authenticator; the page shows it as a QR code and as text. (V01)
- A PIN that is easy to guess (123456) is refused by the server: PIN-VALIDATION. (V04)
- A good PIN is stored and ends the sign-in: password, then PIN. (V04)

### `POST /v1/login/step`

All 12 checks passed.

- The code from the authenticator ends the sign-in and the server hands out 10 recovery codes, once. (V01)
- A wrong authenticator code is refused (401 MFA-INVALID) and the sign-in stays open. (V02)
- The right code signs in: password, then authenticator app. (V02)
- A recovery code replaces the authenticator for one sign-in and is then used up (10 left becomes 9). (V02)
- A ticket works once: sending the last step again answers 401 LOGIN-EXPIRED. (V03)
- A wrong PIN answers 401 PIN-INVALID. (V04)
- The right PIN signs in. With a PIN and no authenticator the session is level 1. (V04)
- A wrong code is refused: "wrong or too old". (V05)
- The mailed code signs in: code by email. (V05)
- The third wrong authenticator code answers 401 MFA-INVALID with a wait of 10 seconds; the button counts them down and is off until then. (V10)
- Wrong code 6 starts the second wait of 10 seconds. (V10)
- Wrong code 9 answers 401 MFA-LOCKED: the login is over, its ticket is dead, and the page starts again at the password. (V10)

## The session

### `GET /v1/session`

All 3 checks passed.

- The session says who is signed in, by which steps (password, then authenticator app), at level 2 and until when; no script can read a cookie. (V01)
- After a reload the session is still there: it lives in a cookie that scripts can't read, not in the page. (V02)
- The ticket of an unfinished sign-in is not a session: asking for the session with it answers 401 SESSION-INVALID. (V03)

## Messages

### Messages

All 2 checks passed.

- The engine delivered the mail with a 6-digit code through a real SMTP server with STARTTLS. (V05)
- The engine also mails a notice when something about the account changes: a PIN was set, a new device signed in. (V05)

## The sign-in page

### Sign-in page

All 6 checks passed.

- Leaving the page while unsaved recovery codes are shown asks first; staying keeps the codes. (V01)
- Continue without the tick "I have saved these codes" is refused. (V01)
- Nothing secret is shown in the list of calls: passwords, tickets, keys and codes are dots. (V03)
- Choosing the code removes the password field; the button says "Send me a code". (V05)
- Every state the engine can ask for is drawn by the real page code, in light and dark: 17 states, 34 drawings. (V09)
- On a phone the page is not wider than the screen. (V09)

## The console

### `GET /api/me`

All 2 checks passed.

- Without a sign-in the console shows nothing but the way to the sign-in page. (V06)
- Somebody who is signed in but no operator sees no console, and every console call answers 403. (V06)

### `GET /api/admin/dashboard`

All 4 checks passed.

- The first page of the console counts accounts, people signed in today and now, and blocks. (V11)
- New accounts are drawn for each of the last 30 days and last sign-ins for 14; a bar says its day and number under the pointer and with the keyboard. (V11)
- Accounts by state, what protects them, sessions, codes and mails, and who is slowed down now are shown as shares. (V11)
- Without an operator's session the numbers and the activity are closed (401). (V11)

### Activity

All 2 checks passed.

- Every step of a sign-in on this server is listed with time, way and result: the operator's own sign-in stands on top. (V11)
- What operators did is in the same list: the unlock, the removed authenticator and the config changes of the videos before, with the operator's id and never an address. (V11)

### `GET /api/admin/overview`

Passed.

- The head of the console counts accounts, blocks, people signed in and messages. (V06)

### `POST /api/admin/people/find`

All 2 checks passed.

- Finding works by the full address only, because addresses are stored encrypted; an unknown address says so. (V06)
- After 10 wrong passwords the account is blocked; the console shows until when and why, and the count on top follows. (V07)

### `POST /api/admin/people`

All 2 checks passed.

- An operator adds a person with a password; the account can sign in at once. (V06)
- The same address a second time is refused. (V06)

### `POST /api/admin/people/:id/unlock`

All 2 checks passed.

- Unlock ends the block at once and clears the wrong tries. (V07)
- Without a block the same call clears the counted wrong tries. (V07)

### `POST /api/admin/people/:id/reset-mfa`

Passed.

- Removing the authenticator also ends every session of the person; the next sign-in sets up a new one. (V07)

### `GET /api/admin/config`

Passed.

- The console reads the config file of the engine and shows the common settings as a form. (V08)

### `POST /api/admin/config`

All 4 checks passed.

- Before saving, the engine checks the change and the console shows the old and new value. (V08)
- Save writes the file; the version before stays beside it. (V08)
- A value the engine refuses (shortest password 4) can't be saved; its own words stand at the field. (V08)
- The mail server can't be changed from a browser, whatever is sent: a stolen operator login can't redirect everybody's codes. (V08)

### Console

All 2 checks passed.

- A dangerous action asks first, names the person, and the focus starts on Cancel. (V07)
- A change that makes signing in weaker (second step off) is said in red, and the button says "Save the weaker login". (V08)

## The showcase

### `GET /api/app`

Passed.

- The showcase follows a saved config within seconds, without a restart. (V08)

### `GET /api/showcase`

Passed.

- The start page says what the showcase is set to, from the running config. (V09)

### `POST /api/showcase/person`

Passed.

- The showcase makes an example person with a random password in its own database. (V01)

### Design

Passed.

- The design sheet measures the contrast of every colour pair in the browser: none is below its limit. (V09)

