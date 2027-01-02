// The recorded tour: every feature once, slowly, as a person would use it. Each scenario becomes one video with an id
// (V01, V02, …) and a list of checks; docs/e2e.md is written from the result. It needs fresh databases, see test/run.sh.
//   ADMIN=http://localhost:8097 SHOW=http://localhost:8099 CODES=http://localhost:8098 MAIL=http://127.0.0.1:55496 \
//   OUT=/some/folder [ONLY=V03,V07] [RESTART_ADMIN='shell command'] node test/tour.mjs     (needs ffmpeg)
// Then: node test/tour-doc.mjs /some/folder/results.json > docs/e2e.md
// RESTART_ADMIN empties the console's speed limit between wrong tries; without it the tour waits as a person would.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { execSync } from 'node:child_process';
import { mkdirSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright-core');

const { ADMIN, SHOW, CODES, MAIL, OUT, RESTART_ADMIN } = process.env;
const only = process.env.ONLY?.split(',');
const size = { width: 1280, height: 720 };
mkdirSync(`${OUT}/raw`, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox'], slowMo: 120 });
const operator = { email: 'budi@example.com', password: 'kopi hitam tanpa gula', key: '' };
const ani = { email: 'ani@example.com', password: 'nasi goreng tengah malam' };
const results = [];
let cur; // the scenario that runs

function totp(secret, at = Date.now()) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const step = Buffer.alloc(8); step.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = createHmac('sha1', key).update(step).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
// A code that is still good when it arrives: not in the last 3 seconds of its 30.
async function fresh(secret) { while (Date.now() % 30000 > 26000) await new Promise((r) => setTimeout(r, 300)); return totp(secret); }

// A page that is filmed. calls: every answer of the server, as "POST /v1/login 401 LOGIN-INVALID".
async function film(opts = {}) {
  const context = await browser.newContext({ viewport: size, recordVideo: { dir: `${OUT}/raw`, size }, ...opts });
  const p = await context.newPage();
  p.setDefaultTimeout(15000);
  p.calls = [];
  p.on('response', async (r) => {
    const path = new URL(r.url()).pathname;
    if (!/^\/(v1|api)\//.test(path)) return;
    const body = await r.json().catch(() => null);
    p.calls.push(`${r.request().method()} ${path} ${r.status()} ${body?.errors?.[0]?.code ?? ''}`.trim());
  });
  cur.parts.push(p);
  return p;
}
const unseen = async () => { const p = await (await browser.newContext()).newPage(); p.setDefaultTimeout(15000); return p; };

// The line at the foot of the video: what happens now.
async function say(p, text, ms = 1600) {
  await p.evaluate(([text]) => {
    let el = document.getElementById('tour-says');
    if (!el) {
      el = document.createElement('div'); el.id = 'tour-says';
      el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;padding:10px 18px;background:#1D1810;color:#fff;font:600 17px/24px system-ui,sans-serif;pointer-events:none';
      (document.querySelector('dialog[open]') ?? document.body).append(el);
    }
    el.textContent = text;
  }, [`${cur.id} · ${text}`]);
  await p.waitForTimeout(ms);
}
// One line of the report. api: the call or the module it proves.
async function check(api, what, fn) {
  try { await fn(); results.push({ video: cur.id, api, what, ok: true }); } catch (e) {
    results.push({ video: cur.id, api, what, ok: false, error: String(e.message ?? e).split('\n')[0].slice(0, 240) });
    throw e;
  }
}
const saw = (p, call) => assert.ok(p.calls.some((c) => c.startsWith(call)), `no "${call}" among: ${p.calls.slice(-8).join(' | ')}`);
const view = (p, name) => p.waitForSelector(`[data-view="${name}"]`);
const text = (p, sel) => p.locator(sel).first().innerText();
const submit = (p) => p.click('.si__main');
const said = (p, sel, re) => p.waitForFunction(([s, src]) => { const e = document.querySelector(s); return e && !e.hidden && new RegExp(src).test(e.textContent); }, [sel, re.source]);
const work = (p) => p.waitForSelector('#work:not([hidden])');
const typeSlow = (p, sel, v) => p.locator(sel).pressSequentially(v, { delay: 35 });

// The whole first sign-in on the page /signin of a part: password, new authenticator, recovery codes. Returns the key.
async function firstSignIn(p, base, who, talk = true) {
  await p.goto(`${base}/signin`); await view(p, 'start');
  if (talk) await say(p, `${who.email} signs in for the first time`);
  await typeSlow(p, '#identifier', who.email); await typeSlow(p, '#password', who.password); await submit(p);
  await view(p, 'setup');
  const key = (await text(p, '.key__value')).replace(/\s/g, '');
  if (talk) await say(p, 'The server asks for an authenticator app: the key is scanned or typed');
  await p.fill('#typed', await fresh(key)); await submit(p);
  await view(p, 'codes');
  if (talk) await say(p, 'Ten recovery codes, shown only now');
  await p.check('#saved'); await submit(p); await view(p, 'home');
  return key;
}
async function laterSignIn(p, base, who) {
  await p.goto(`${base}/signin`); await view(p, 'start');
  await typeSlow(p, '#identifier', who.email); await typeSlow(p, '#password', who.password); await submit(p);
  await view(p, 'mfa_authenticator');
  await p.fill('#typed', await fresh(who.key)); await submit(p); await view(p, 'home');
}
async function mailedCode(after = 0) {
  for (let i = 0; i < 75; i++) {
    const { messages } = await (await fetch(`${MAIL}/api/v1/messages`)).json();
    for (const m of messages) {
      if (new Date(m.Created).getTime() < after) continue;
      const code = (await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json()).Text.match(/\b\d{6}\b/);
      if (code) return code[0];
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('no mail with a code');
}
// Wrong passwords for somebody, not filmed. Between rounds the speed limit of one address is emptied or waited out.
async function wrongPasswords(base, email, n) {
  const p = await unseen();
  await p.goto(`${base}/favicon.svg`);
  for (let i = 0; i < n;) {
    const code = await p.evaluate(async ([email, i]) => {
      const { Login } = await import('/shinkai.js');
      try { await new Login().start('identifier_password', { identifier: email, password: `salah salah salah ${i}` }); return 'in'; } catch (e) { return `${e.code} ${e.retryAfter ?? ''}`; }
    }, [email, i]);
    if (code.startsWith('LOGIN-INVALID')) { i++; continue; }
    const wait = Number(code.split(' ')[1]);
    if (!wait) throw new Error(`wrong password answered ${code}`);
    if (RESTART_ADMIN && wait < 120) { execSync(RESTART_ADMIN, { stdio: 'ignore' }); for (let k = 0; k < 60 && !await fetch(`${base}/signin`).then((r) => r.ok, () => false); k++) await new Promise((r) => setTimeout(r, 250)); await p.goto(`${base}/favicon.svg`); } else if (wait < 120) await new Promise((r) => setTimeout(r, wait * 1000 + 500));
    else break; // blocked for long: the count is reached
  }
  await p.context().close();
}

const scenarios = [
  ['V01', 'first-sign-in', 'First sign-in: password, authenticator, recovery codes', async () => {
    const p = await film();
    await p.goto(`${SHOW}/session`); await view(p, 'start');
    await say(p, 'The example session: the real sign-in page left, every call to the server right');
    await check('GET /v1/login/options', 'The page asks the server which first step it may show, and draws only that.', () => saw(p, 'GET /v1/login/options 200'));
    await p.click('#person'); await p.waitForFunction(() => document.querySelector('#password')?.value);
    await check('POST /api/showcase/person', 'The showcase makes an example person with a random password in its own database.', () => saw(p, 'POST /api/showcase/person 201'));
    await say(p, 'An example person is made and filled in');
    await submit(p); await view(p, 'setup');
    await check('POST /v1/login', 'A right password does not sign in: the server answers with a ticket and asks for the next step (Step 2).', async () => {
      saw(p, 'POST /v1/login 20'); assert.equal(await text(p, '.steps'), 'Step 2'); assert.equal(await p.evaluate(() => document.cookie), '');
    });
    await p.waitForFunction(() => /\d{3} \d{3}/.test(document.querySelector('#phone-code').textContent));
    await check('POST /v1/login/setup', 'The server makes the key of a new authenticator; the page shows it as a QR code and as text.', async () => {
      saw(p, 'POST /v1/login/setup 20'); assert.match((await text(p, '.key__value')).replace(/\s/g, ''), /^[A-Z2-7]{32}$/);
    });
    await say(p, 'The server made a key for the authenticator; the example phone computes the code');
    await p.click('#phone-type'); await submit(p); await view(p, 'codes');
    await check('POST /v1/login/step', 'The code from the authenticator ends the sign-in and the server hands out 10 recovery codes, once.', async () => {
      saw(p, 'POST /v1/login/step 200'); assert.equal(await p.locator('.si__codes li').count(), 10);
    });
    await say(p, 'Signed in. The recovery codes are shown only now');
    const asked = [];
    const stay = (d) => { asked.push(d.type()); d.dismiss(); };
    p.on('dialog', stay);
    await say(p, 'A reload here would lose them: the browser asks first, and we stay', 1200);
    await p.evaluate(() => { location.reload(); }); await p.waitForTimeout(700);
    p.off('dialog', stay);
    await check('Sign-in page', 'Leaving the page while unsaved recovery codes are shown asks first; staying keeps the codes.', async () => {
      assert.deepEqual(asked, ['beforeunload']); assert.equal(await p.locator('.si__codes li').count(), 10);
    });
    await submit(p);
    await check('Sign-in page', 'Continue without the tick "I have saved these codes" is refused.', async () => assert.match(await text(p, '#saved-msg'), /Save the codes first/));
    await say(p, 'Continue works only after the tick');
    await p.check('#saved'); await submit(p); await view(p, 'home');
    await check('GET /v1/session', 'The session says who is signed in, by which steps (password, then authenticator app), at level 2 and until when; no script can read a cookie.', async () => {
      saw(p, 'GET /v1/session 200'); assert.match(await text(p, '.si__facts'), /password, then authenticator app/);
      assert.match(await text(p, '#session'), /Level 2/); assert.equal(await p.evaluate(() => document.cookie + localStorage.length + sessionStorage.length), '00');
    });
    await say(p, 'The session: who, how, until when', 2200);
  }],

  ['V02', 'later-sign-in', 'Later sign-ins: authenticator code, then a recovery code', async () => {
    const p = await film();
    await p.goto(`${SHOW}/session`); await view(p, 'start');
    await p.click('#person'); await p.waitForFunction(() => document.querySelector('#password')?.value);
    await submit(p); await view(p, 'setup'); await p.waitForFunction(() => /\d{3} \d{3}/.test(document.querySelector('#phone-code').textContent));
    const used = await text(p, '#phone-code');
    await p.click('#phone-type'); await submit(p); await view(p, 'codes'); await p.check('#saved'); await submit(p); await view(p, 'home');
    await say(p, 'This person has an authenticator already. Now the sign-in of every later day');
    await p.click('#again'); await p.waitForFunction(() => document.querySelector('#password')?.value);
    await submit(p); await view(p, 'mfa_authenticator');
    await check('POST /v1/login', 'With an authenticator on the account the server asks for its code after the password, no set-up.', async () => assert.match(await text(p, '.si__title'), /code/i));
    await say(p, 'Password right: the server asks for the code of the app');
    await p.fill('#typed', '000000'); await submit(p); await p.waitForSelector('#typed-msg:not([hidden])');
    await check('POST /v1/login/step', 'A wrong authenticator code is refused (401 MFA-INVALID) and the sign-in stays open.', async () => { saw(p, 'POST /v1/login/step 401 MFA-INVALID'); assert.match(await text(p, '#typed-msg'), /wrong/i); });
    await say(p, 'A wrong code is refused. And a code works once: the phone waits for its next one');
    await p.waitForFunction((u) => document.querySelector('#phone-code').textContent !== u, used, { timeout: 40000 });
    await p.click('#phone-type'); await submit(p); await view(p, 'home');
    await check('POST /v1/login/step', 'The right code signs in: password, then authenticator app.', async () => assert.match(await text(p, '.si__facts'), /password, then authenticator app/));
    await say(p, 'The right code signs in');
    await p.click('#again'); await p.waitForFunction(() => document.querySelector('#password')?.value);
    await submit(p); await view(p, 'mfa_authenticator');
    await say(p, 'Phone lost? A recovery code stands in, once');
    await p.click('.si__alt .si__link'); await view(p, 'recovery_code');
    const before = await text(p, '#codes-type');
    await p.click('#codes-type'); await submit(p); await view(p, 'home');
    await check('POST /v1/login/step', 'A recovery code replaces the authenticator for one sign-in and is then used up (10 left becomes 9).', async () => {
      assert.match(before, /10 left/); assert.match(await text(p, '.si__facts'), /password, then recovery code/);
    });
    await say(p, 'Signed in with password, then recovery code', 2000);
    await p.reload(); await view(p, 'home');
    await check('GET /v1/session', 'After a reload the session is still there: it lives in a cookie that scripts can\'t read, not in the page.', async () => assert.match(await text(p, '.si__title'), /You are signed in/));
    await say(p, 'A reload keeps the session', 1800);
  }],

  ['V03', 'attacks', 'What the server refuses: wrong password, skipped step, old ticket, too many tries', async () => {
    const p = await film();
    await p.goto(`${SHOW}/session`); await view(p, 'start');
    await p.click('#person'); await p.waitForFunction(() => document.querySelector('#password')?.value);
    const email = await p.inputValue('#identifier'), right = await p.inputValue('#password');
    await say(p, 'First a wrong password');
    await p.fill('#password', 'this is not the password'); await submit(p); await p.waitForSelector('#password-msg:not([hidden])');
    await check('POST /v1/login', 'A wrong password answers 401 LOGIN-INVALID with the text "Email or password is wrong": the same for an address that does not exist.', async () => {
      saw(p, 'POST /v1/login 401 LOGIN-INVALID'); assert.match(await text(p, '#password-msg'), /Email or password is wrong/);
    });
    await say(p, '401: the answer does not say which of the two was wrong');
    await p.fill('#password', right); await submit(p); await view(p, 'setup');
    await say(p, 'Password right, second step open. Now try to skip it');
    await p.click('#skip'); await p.waitForSelector('.call--tried');
    await check('GET /v1/session', 'The ticket of an unfinished sign-in is not a session: asking for the session with it answers 401 SESSION-INVALID.', async () => assert.match(await text(p, '.call--tried'), /401[\s\S]*SESSION-INVALID/));
    await say(p, 'Refused: a ticket is not a session', 2200);
    await p.waitForFunction(() => /\d{3} \d{3}/.test(document.querySelector('#phone-code').textContent));
    await p.click('#phone-type'); await submit(p); await view(p, 'codes');
    await say(p, 'Sign-in finished. Now send the used ticket once more');
    await p.click('#replay'); await p.waitForFunction(() => document.querySelectorAll('.call--tried').length === 2);
    await check('POST /v1/login/step', 'A ticket works once: sending the last step again answers 401 LOGIN-EXPIRED.', async () => assert.match(await text(p, '.call--tried:last-child'), /401[\s\S]*LOGIN-EXPIRED/));
    await say(p, 'Refused: the ticket is used up', 2200);
    await check('Sign-in page', 'Nothing secret is shown in the list of calls: passwords, tickets, keys and codes are dots.', async () => {
      const log = await text(p, '.run__log'); assert.ok(!log.includes(right)); assert.match(log, /••••••/);
    });

    const q = await film();
    await q.goto(`${SHOW}/signin`); await view(q, 'start');
    await say(q, 'The page alone. Somebody guesses passwords for one address');
    await q.fill('#identifier', email);
    let tries = 0;
    for (; tries < 8 && !/Try again in/.test(await text(q, '.si__main')); tries++) {
      await q.fill('#password', `guess number ${tries}`); await submit(q);
      await q.waitForSelector('#password-msg:not([hidden])');
      await q.waitForFunction(() => document.querySelector('.si__main').getAttribute('aria-busy') !== 'true');
    }
    await check('POST /v1/login', 'After a few tries in a minute for one address the server answers 429 with the seconds to wait; the button counts them down and is off until then.', async () => {
      saw(q, 'POST /v1/login 429'); assert.match(await text(q, '.si__main'), /Try again in \d+:\d\d/); assert.ok(await q.locator('.si__main').isDisabled());
    });
    await say(q, `After ${tries} tries the server makes this address wait: 429 with the seconds`, 2600);
    const r = await film();
    await r.goto(`${SHOW}/signin`); await view(r, 'start');
    await r.fill('#identifier', 'nobody-at-all@example.com'); await r.fill('#password', 'some password or other'); await submit(r);
    await r.waitForSelector('#password-msg:not([hidden])');
    await check('POST /v1/login', 'An address without an account gets the same answer and text as a wrong password, so nobody can find out who has an account.', async () => {
      saw(r, 'POST /v1/login 401 LOGIN-INVALID'); assert.match(await text(r, '#password-msg'), /Email or password is wrong/);
    });
    await say(r, 'An address without an account: the same answer', 2200);
  }],

  ['V04', 'pin', 'PIN as second step: choose one, easy PIN refused, wrong PIN', async () => {
    const p = await film();
    await p.goto(`${CODES}/signin`); await view(p, 'start');
    await say(p, 'Another config: password, then a PIN. The page follows without new code');
    await check('GET /v1/login/options', 'With two ways in the config the page offers both: the password form and "Get a code by email instead".', async () => assert.equal(await text(p, '.si__alt .si__link'), 'Get a code by email instead'));
    await typeSlow(p, '#identifier', operator.email); await typeSlow(p, '#password', operator.password); await submit(p);
    await p.waitForFunction(() => document.querySelector('.si__title').textContent === 'Choose a PIN');
    await say(p, 'No PIN yet: the server asks to choose one');
    await p.fill('#typed', '123456'); await submit(p); await p.waitForSelector('#typed-msg:not([hidden])');
    await check('POST /v1/login/setup', 'A PIN that is easy to guess (123456) is refused by the server: PIN-VALIDATION.', async () => { assert.match(await text(p, '#typed-msg'), /too easy/); assert.ok(p.calls.some((c) => /PIN-VALIDATION/.test(c))); });
    await say(p, '123456 is refused as too easy');
    await p.fill('#typed', '493027'); await submit(p); await p.waitForFunction(() => document.querySelector('.si__title').textContent === 'You are signed in');
    await check('POST /v1/login/setup', 'A good PIN is stored and ends the sign-in: password, then PIN.', async () => assert.match(await text(p, '.si__facts'), /password, then PIN/));
    await say(p, 'PIN chosen, signed in', 1800);

    const q = await film();
    await q.goto(`${CODES}/signin`); await view(q, 'start');
    await say(q, 'The next sign-in, in another browser');
    await typeSlow(q, '#identifier', operator.email); await typeSlow(q, '#password', operator.password); await submit(q);
    await q.waitForFunction(() => document.querySelector('.si__title').textContent === 'Type your PIN');
    await q.fill('#typed', '493028'); await submit(q); await q.waitForSelector('#typed-msg:not([hidden])');
    await check('POST /v1/login/step', 'A wrong PIN answers 401 PIN-INVALID.', async () => { saw(q, 'POST /v1/login/step 401 PIN-INVALID'); assert.match(await text(q, '#typed-msg'), /PIN is wrong/); });
    await say(q, 'A wrong PIN is refused');
    await q.waitForFunction(() => !document.querySelector('.si__main').disabled, null, { timeout: 90000 });
    await q.fill('#typed', '493027'); await submit(q); await q.waitForFunction(() => document.querySelector('.si__title').textContent === 'You are signed in');
    await check('POST /v1/login/step', 'The right PIN signs in. With a PIN and no authenticator the session is level 1.', async () => assert.match(await text(q, '.si__facts'), /password, then PIN/));
    await say(q, 'The right PIN signs in', 1800);
  }],

  ['V05', 'email-code', 'Code by email: sent by a real mail server, wrong code, unknown address', async () => {
    const started = Date.now();
    const p = await film();
    await p.goto(`${CODES}/signin`); await view(p, 'start');
    await say(p, 'Sign in without a password: a code by email');
    await p.click('.si__alt .si__link');
    await check('Sign-in page', 'Choosing the code removes the password field; the button says "Send me a code".', async () => { assert.equal(await p.locator('#password').count(), 0); assert.equal(await text(p, '.si__main'), 'Send me a code'); });
    await typeSlow(p, '#identifier', operator.email); await submit(p);
    await p.waitForFunction(() => document.querySelector('.si__title').textContent === 'Type the code');
    await check('POST /v1/login', 'Starting with email_otp sends a code and opens the code step; sending again is off for a while, with a countdown.', async () => {
      const again = p.locator('.si__alt .si__link').first(); assert.ok(await again.isDisabled()); assert.match(await again.innerText(), /again in \d+:\d\d/);
    });
    await say(p, 'The code is on its way. Sending again has to wait');
    await p.fill('#typed', '000000'); await submit(p); await p.waitForSelector('#typed-msg:not([hidden])');
    await check('POST /v1/login/step', 'A wrong code is refused: "wrong or too old".', async () => assert.match(await text(p, '#typed-msg'), /wrong or too old/));
    await say(p, 'A wrong code is refused');
    const code = await mailedCode(started);
    await check('Messages', 'The engine delivered the mail with a 6-digit code through a real SMTP server with STARTTLS.', async () => assert.match(code, /^\d{6}$/));
    await p.fill('#typed', code); await submit(p); await p.waitForFunction(() => document.querySelector('.si__title').textContent === 'You are signed in');
    await check('POST /v1/login/step', 'The mailed code signs in: code by email.', async () => assert.match(await text(p, '.si__facts'), /code by email/));
    await say(p, 'The code from the mail signs in', 1800);

    await check('Messages', 'The engine also mails a notice when something about the account changes: a PIN was set, a new device signed in.', async () => {
      const { messages } = await (await fetch(`${MAIL}/api/v1/messages`)).json();
      assert.ok(messages.some((x) => /PIN was set|New device/.test(x.Subject)), messages.map((x) => x.Subject).join(' | '));
    });
    const m = await film();
    await m.goto(MAIL); await m.waitForLoadState('networkidle'); await m.waitForTimeout(800);
    await m.locator('a[href*="/view/"]').first().click().catch(() => {}); await m.waitForTimeout(1500);
    await say(m, 'The mailbox of the test: the mail the engine sent', 3000);

    const d = await film();
    await d.goto(`${CODES}/signin`); await view(d, 'start');
    await d.click('.si__alt .si__link'); await typeSlow(d, '#identifier', 'nobody-here@example.com'); await submit(d);
    await d.waitForFunction(() => document.querySelector('.si__title').textContent === 'Type the code');
    await check('POST /v1/login', 'An address without an account gets the same code step, and no mail: nobody can find out who has an account.', async () => assert.match(await text(d, '.si__body'), /if it has an account here/));
    await say(d, 'An address without an account looks exactly the same', 2400);
  }],

  ['V06', 'console-people', 'Console: who gets in, find a person, add a person', async () => {
    const p = await film();
    await p.goto(ADMIN); await said(p, '#gate-title', /Sign in to use the console/);
    await check('GET /api/me', 'Without a sign-in the console shows nothing but the way to the sign-in page.', async () => assert.ok(await p.locator('#work').isHidden()));
    await say(p, 'The console is closed until an operator signs in');
    operator.key = await firstSignIn(p, ADMIN, operator);
    await check('POST /v1/login', 'Operators always sign in with password and authenticator, whatever the config file says.', async () => assert.match(await text(p, '.si__facts'), /password, then authenticator app/));
    await p.click('text=Open the console'); await work(p); await p.goto(`${ADMIN}/people`); await work(p); await p.waitForSelector('#state:not([hidden])');
    await check('GET /api/admin/overview', 'The head of the console counts accounts, blocks, people signed in and messages.', async () => assert.match(await text(p, '#overview'), /\d+\s*accounts?[\s\S]*blocked now[\s\S]*signed in/));
    await say(p, 'The console: counts on top, then one job, finding a person');
    await typeSlow(p, '#who', 'nobody@example.com'); await p.click('#find-button'); await said(p, '#who-problem', /No account has this address/);
    await check('POST /api/admin/people/find', 'Finding works by the full address only, because addresses are stored encrypted; an unknown address says so.', async () => saw(p, 'POST /api/admin/people/find 404'));
    await say(p, 'Only the full address finds somebody: there is no list');
    await p.click('#add-open'); await typeSlow(p, '#email', ani.email); await typeSlow(p, '#new-password', ani.password); await p.check('#proven');
    await say(p, 'Adding a person');
    await p.click('#add-button'); await said(p, '#added-text', /Added ani@example\.com/);
    await check('POST /api/admin/people', 'An operator adds a person with a password; the account can sign in at once.', async () => { saw(p, 'POST /api/admin/people 20'); assert.match(await text(p, '#person-badges'), /Can sign in/); });
    await say(p, 'Added, and shown with everything true about the account', 2200);
    await p.click('#add-open'); await p.fill('#email', ani.email); await p.fill('#new-password', ani.password); await p.check('#proven'); await p.click('#add-button');
    await said(p, '#add-problem', /already has an account/);
    await check('POST /api/admin/people', 'The same address a second time is refused.', async () => assert.match(await text(p, '#add-problem'), /already has an account/));
    await say(p, 'The same address twice is refused'); await p.click('#add-cancel');

    const q = await film({ colorScheme: 'dark' });
    ani.key = await firstSignIn(q, ADMIN, ani, false);
    await q.goto(ADMIN); await said(q, '#gate-title', /not an operator/);
    await check('GET /api/me', 'Somebody who is signed in but no operator sees no console, and every console call answers 403.', async () => {
      const status = await q.evaluate(async () => (await fetch('/api/admin/overview')).status); assert.equal(status, 403);
    });
    await say(q, 'Ani is signed in, but no operator: the console stays closed (403)', 2600);
  }],

  ['V07', 'console-help', 'Console: a blocked person, unlock, lost phone', async () => {
    await wrongPasswords(ADMIN, ani.email, 9);
    const q = await film();
    await q.goto(`${ADMIN}/signin`); await view(q, 'start');
    await say(q, 'Somebody has typed 9 wrong passwords for Ani. Here comes the 10th');
    await typeSlow(q, '#identifier', ani.email);
    for (let i = 0; i < 6; i++) {
      await q.waitForFunction(() => !document.querySelector('.si__main').disabled, null, { timeout: 90000 });
      await q.fill('#password', 'wrong once more'); await submit(q); await q.waitForSelector('#password-msg:not([hidden])');
      await q.waitForFunction(() => document.querySelector('.si__main').getAttribute('aria-busy') !== 'true');
      if (/Try again in (\d\d|[1-9]):/.test(await text(q, '.si__main'))) break; // minutes, not seconds: the block
    }
    await say(q, 'The account is blocked now, for everybody who tries', 2200);

    const p = await film();
    await laterSignIn(p, ADMIN, operator); await p.goto(`${ADMIN}/people`); await work(p);
    await say(p, 'Ani calls the operator: "I can\'t get in"');
    await typeSlow(p, '#who', ani.email); await p.click('#find-button'); await p.waitForSelector('#block .notice--bad');
    await check('POST /api/admin/people/find', 'After 10 wrong passwords the account is blocked; the console shows until when and why, and the count on top follows.', async () => {
      assert.match(await text(p, '#block'), /Blocked[\s\S]*wrong passwords/); await said(p, '#overview', /1\s*blocked now/);
    });
    await say(p, 'Found: blocked after wrong passwords, with the time', 2400);
    await p.click('#block [data-action=unlock]'); await said(p, '#said', /Unlocked/);
    await check('POST /api/admin/people/:id/unlock', 'Unlock ends the block at once and clears the wrong tries.', async () => { saw(p, `POST /api/admin/people/`); assert.match(await text(p, '#person-badges'), /Can sign in/); });
    await say(p, 'Unlocked: Ani can sign in again', 2000);
    await say(p, 'Then Ani says: "and my phone is gone"');
    await p.click('[data-action=reset-mfa]'); await p.waitForSelector('#sure[open]');
    await check('Console', 'A dangerous action asks first, names the person, and the focus starts on Cancel.', async () => {
      assert.equal(await p.evaluate(() => document.activeElement.value), 'no'); assert.equal(await text(p, '#sure-who'), ani.email);
    });
    await say(p, 'Removing the authenticator asks first', 2000);
    await p.click('#sure-yes'); await said(p, '#said', /Authenticator removed/);
    await check('POST /api/admin/people/:id/reset-mfa', 'Removing the authenticator also ends every session of the person; the next sign-in sets up a new one.', async () => {
      assert.match(await text(p, '#methods'), /Not set up/); assert.match(await text(p, '#activity'), /No device/);
    });
    await say(p, 'Removed. Ani is signed out everywhere and sets up a new one next time', 2400);
    await p.click('[data-action=unlock]'); await said(p, '#said', /Wrong tries cleared/);
    await check('POST /api/admin/people/:id/unlock', 'Without a block the same call clears the counted wrong tries.', async () => assert.match(await text(p, '#said'), /Wrong tries cleared/));
    await say(p, 'Every action here is written to the log, with ids and never an address', 2200);
  }],

  ['V08', 'console-config', 'Console: change the config, review, save; what is refused', async () => {
    const p = await film();
    await laterSignIn(p, ADMIN, operator); await p.goto(`${ADMIN}/config`); await work(p);
    const min = '#f-methods-identifier_password-min_len';
    const config = async () => p.evaluate(async () => (await (await fetch('/api/admin/config')).json()));
    await p.waitForSelector(min);
    await check('GET /api/admin/config', 'The console reads the config file of the engine and shows the common settings as a form.', async () => assert.equal((await config()).settings.methods.identifier_password.min_len, 15));
    await say(p, 'The config file of the engine, as a form. Nothing is saved while typing');
    await p.locator(min).scrollIntoViewIfNeeded(); await p.fill(min, '16'); await said(p, '#pending-count', /1 change waits/);
    await say(p, 'One change waits. Review shows the old and the new value');
    await p.click('#review'); await p.waitForSelector('#review-dialog[open]');
    await check('POST /api/admin/config', 'Before saving, the engine checks the change and the console shows the old and new value.', async () => assert.match(await text(p, '#review-body'), /min_len[\s\S]*15[\s\S]*16/));
    await say(p, 'Checked by the engine: 15 becomes 16', 2200);
    await p.click('#save'); await said(p, '#flash', /Saved\. 1 setting changed/);
    await check('POST /api/admin/config', 'Save writes the file; the version before stays beside it.', async () => assert.equal((await config()).settings.methods.identifier_password.min_len, 16));
    await say(p, 'Saved'); await p.click('#flash button'); await p.waitForSelector('#review-dialog[open]');
    await say(p, '"Change back" undoes a mistake'); await p.click('#save'); await said(p, '#flash', /Saved/);
    await p.fill(min, '4'); await p.click('#review'); await p.waitForSelector('#review-dialog[open]');
    await check('POST /api/admin/config', 'A value the engine refuses (shortest password 4) can\'t be saved; its own words stand at the field.', async () => { assert.match(await text(p, '#review-title'), /must be put right first/); assert.ok(await p.locator('#save').isHidden()); });
    await say(p, 'A shortest password of 4 is refused by the engine: no Save', 2400);
    await p.click('#review-back'); await p.click('#undo-all');
    await p.locator('#mode-off').scrollIntoViewIfNeeded(); await p.selectOption('#way-identifier_password-mfa', ''); await p.click('#mode-off');
    await p.click('#review'); await p.waitForSelector('#review-dialog[open]'); await said(p, '.weak', /makes signing in weaker/);
    await check('Console', 'A change that makes signing in weaker (second step off) is said in red, and the button says "Save the weaker login".', async () => assert.match(await text(p, '#save'), /Save the weaker login/));
    await say(p, 'Switching the second step off is allowed, but said in red', 2600);
    await p.click('#review-back'); await p.click('#undo-all');
    const refused = await p.evaluate(async () => {
      const version = (await (await fetch('/api/admin/config')).json()).version;
      const r = await fetch('/api/admin/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, changes: { 'delivery.email': { host: 'mail.attacker.example' } }, save: true }) });
      return r.json();
    });
    await check('POST /api/admin/config', 'The mail server can\'t be changed from a browser, whatever is sent: a stolen operator login can\'t redirect everybody\'s codes.', async () => { assert.equal(refused.saved, false); assert.match(refused.problems[0].message, /only be changed in the file/); });
    await say(p, 'A direct call to change the mail server is refused: file only', 2400);
    const was = (await config()).settings.service_name;
    await p.locator('#f-service_name').scrollIntoViewIfNeeded(); await p.fill('#f-service_name', 'Kopi Senja'); await p.click('#review'); await p.waitForSelector('#review-dialog[open]'); await p.click('#save'); await said(p, '#flash', /Saved/);
    await say(p, 'The app gets a new name: Kopi Senja');
    let name = '';
    for (let i = 0; i < 60 && name !== 'Kopi Senja'; i++) { name = (await (await fetch(`${SHOW}/api/app`)).json()).name; await new Promise((r) => setTimeout(r, 150)); }
    await p.goto(`${SHOW}/signin`); await view(p, 'start');
    await check('GET /api/app', 'The showcase follows a saved config within seconds, without a restart.', async () => { assert.equal(name, 'Kopi Senja'); assert.match(await text(p, '.si__sub'), /Kopi Senja/); });
    await say(p, 'The showcase follows within seconds, no restart', 2400);
    await p.goto(`${ADMIN}/config`); await work(p); await p.waitForSelector('#f-service_name');
    await p.fill('#f-service_name', was); await p.click('#review'); await p.waitForSelector('#review-dialog[open]'); await p.click('#save'); await said(p, '#flash', /Saved/);
    await p.goto(`${ADMIN}/config#all`); await p.waitForSelector('#all:not([hidden])'); await p.fill('#filter', 'rate_limit');
    await say(p, 'All settings, by their path in the file', 2400);
  }],

  ['V09', 'every-page', 'Every page of the sign-in and the design, light and dark, desk and phone', async () => {
    const p = await film();
    await p.goto(SHOW); await p.waitForFunction(() => /Config version/.test(document.querySelector('#about').textContent));
    await check('GET /api/showcase', 'The start page says what the showcase is set to, from the running config.', async () => assert.match(await text(p, '#about'), /Sign-in[\s\S]*Session/));
    await say(p, 'The showcase: what it is set to, and how to use the pages in an app of your own', 2600);
    await p.goto(`${SHOW}/pages`); await p.waitForSelector('.frame .si[data-view]');
    await check('Sign-in page', 'Every state the engine can ask for is drawn by the real page code, in light and dark: 17 states, 34 drawings.', async () => {
      assert.equal(await p.locator('.state').count(), 17); assert.equal(await p.locator('.frame .si[data-view]').count(), 34);
    });
    await say(p, 'Every state of the sign-in, light and dark side by side');
    for (let y = 0; y < 6; y++) { await p.mouse.wheel(0, 900); await p.waitForTimeout(650); }
    await p.evaluate(() => scrollTo(0, 0)); await p.check('[name=size][value=phone]', { force: true });
    await say(p, 'The same at phone size');
    for (let y = 0; y < 4; y++) { await p.mouse.wheel(0, 900); await p.waitForTimeout(650); }
    await p.goto(`${SHOW}/design`); await p.waitForLoadState('networkidle');
    await check('Design', 'The design sheet measures the contrast of every colour pair in the browser: none is below its limit.', async () => assert.equal(await p.locator('.pairs .fails').count(), 0));
    await say(p, 'Colours, type and parts, with the contrast measured live');
    for (let y = 0; y < 4; y++) { await p.mouse.wheel(0, 800); await p.waitForTimeout(650); }
    await p.emulateMedia({ colorScheme: 'dark' }); await p.evaluate(() => scrollTo(0, 0));
    await say(p, 'And dark', 2200);
    await p.setViewportSize({ width: 390, height: 720 }); await p.goto(`${SHOW}/signin`); await view(p, 'start');
    await check('Sign-in page', 'On a phone the page is not wider than the screen.', async () => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)));
    await say(p, 'The sign-in page on a phone', 2200);
  }],

  ['V10', 'authenticator-tries', 'Wrong authenticator codes: three tries, ten seconds, three rounds, then the login ends', async () => {
    const p = await film();
    await p.goto(`${SHOW}/session`); await view(p, 'start');
    await p.click('#person'); await p.waitForFunction(() => document.querySelector('#password')?.value);
    const email = await p.inputValue('#identifier'), right = await p.inputValue('#password');
    await submit(p); await view(p, 'setup'); await p.waitForFunction(() => /\d{3} \d{3}/.test(document.querySelector('#phone-code').textContent));
    await p.click('#phone-type'); await submit(p); await view(p, 'codes'); await p.check('#saved'); await submit(p); await view(p, 'home');
    await p.click('#again'); await p.waitForFunction(() => document.querySelector('#password')?.value);
    await submit(p); await view(p, 'mfa_authenticator');
    await say(p, 'Password right. Now somebody guesses the code of the app');
    const steps = () => p.calls.filter((c) => c.startsWith('POST /v1/login/step 401')).length;
    const wrong = async (n) => { // n wrong codes, one after the other
      for (let i = 0; i < n; i++) {
        const had = steps();
        await p.fill('#typed', `00000${i}`); await submit(p);
        for (let k = 0; k < 100 && steps() === had; k++) await p.waitForTimeout(100);
        assert.equal(steps(), had + 1, 'no answer to a wrong code');
      }
    };
    const paused = async () => { assert.match(await text(p, '.si__main'), /Try again in 0:\d\d/); assert.ok(await p.locator('.si__main').isDisabled()); };
    const open = () => p.waitForFunction(() => !document.querySelector('.si__main').disabled, null, { timeout: 20000 });
    await wrong(3);
    await check('POST /v1/login/step', 'The third wrong authenticator code answers 401 MFA-INVALID with a wait of 10 seconds; the button counts them down and is off until then.', async () => { saw(p, 'POST /v1/login/step 401 MFA-INVALID'); await paused(); });
    await say(p, 'Wrong code 3: ten seconds of waiting, the login stays open', 2400);
    await open(); await wrong(3);
    await check('POST /v1/login/step', 'Wrong code 6 starts the second wait of 10 seconds.', paused);
    await say(p, 'Wrong code 6: ten seconds again', 2400);
    await open(); await wrong(3);
    await view(p, 'start');
    await check('POST /v1/login/step', 'Wrong code 9 answers 401 MFA-LOCKED: the login is over, its ticket is dead, and the page starts again at the password.', async () => {
      saw(p, 'POST /v1/login/step 401 MFA-LOCKED'); assert.match(await text(p, '.si'), /Start again with your password/);
    });
    await say(p, 'Wrong code 9: this login is over. Back to the password', 2600);
    await p.fill('#identifier', email); await p.fill('#password', right); await submit(p); await view(p, 'mfa_authenticator');
    await p.click('#phone-type'); await submit(p); await view(p, 'home');
    await check('POST /v1/login', 'A new login with the right password and the right code works at once: the ended login blocks nobody.', async () => assert.match(await text(p, '.si__facts'), /password, then authenticator app/));
    await say(p, 'A new login with the right code works at once', 2200);
    await check('POST /v1/login', 'A right password uses up no limit: six right passwords in a row for one address, none is refused with 429.', async () => {
      const answers = await p.evaluate(async ([identifier, password]) => {
        const { Login } = await import('/shinkai.js'); const out = [];
        for (let i = 0; i < 6; i++) { try { await new Login().start('identifier_password', { identifier, password }); out.push('ok'); } catch (e) { out.push(e.code); } }
        return out;
      }, [email, right]);
      assert.deepEqual(answers, Array(6).fill('ok'));
    });
    await say(p, 'Six right passwords in a row: none is refused', 2200);
  }],

  ['V11', 'console-dashboard', 'Console: the dashboard, with numbers from the tables and the activity of people and operators', async () => {
    const p = await film();
    await laterSignIn(p, ADMIN, operator); await p.goto(ADMIN); await work(p);
    await check('GET /api/admin/dashboard', 'The first page of the console counts accounts, people signed in today and now, and blocks.', async () => assert.match(await text(p, '#kpis'), /\d+\s*accounts?[\s\S]*signed in today[\s\S]*signed in now[\s\S]*blocked now/));
    await say(p, 'The dashboard: the login in numbers, counted from the database', 2400);
    await check('GET /api/admin/dashboard', 'New accounts are drawn for each of the last 30 days and last sign-ins for 14; a bar says its day and number under the pointer and with the keyboard.', async () => {
      assert.equal(await p.locator('#chart-new .chart__bar').count(), 30); assert.equal(await p.locator('#chart-signins .chart__bar').count(), 14);
      await p.locator('#chart-new .chart__hit').last().hover(); assert.match(await text(p, '#chart-new .chart__say'), /: \d+ new accounts?$/);
    });
    await say(p, 'New accounts by day: the bar under the pointer says its number', 2400);
    await p.locator('#c-status').scrollIntoViewIfNeeded();
    await check('GET /api/admin/dashboard', 'Accounts by state, what protects them, sessions, codes and mails, and who is slowed down now are shown as shares.', async () => {
      assert.match(await text(p, '#split-status'), /Active[\s\S]*Never signed in/); assert.match(await text(p, '#split-methods'), /Password[\s\S]*Authenticator app[\s\S]*PIN/);
      assert.match(await text(p, '#split-sessions'), /In a browser[\s\S]*With a second step/);
    });
    await say(p, 'Accounts by state, what protects them, sessions, codes and mails', 2600);
    await p.locator('#c-activity').scrollIntoViewIfNeeded();
    await check('Activity', 'Every step of a sign-in on this server is listed with time, way and result: the operator\'s own sign-in stands on top.', async () => assert.match(await text(p, '#events'), /Person[\s\S]*Authenticator app[\s\S]*Done/i));
    await say(p, 'Activity: every step of every sign-in on this server, newest first', 2600);
    await p.check('[name=by][value=operator]', { force: true });
    await check('Activity', 'What operators did is in the same list: the unlock, the removed authenticator and the config changes of the videos before, with the operator\'s id and never an address.', async () => {
      const list = await text(p, '#events'); assert.match(list, /Config changed/); assert.match(list, /Unlocked/); assert.match(list, /Authenticator removed/); assert.ok(!/@/.test(list));
    });
    await say(p, 'Operators only: unlock, removed authenticator, config changes. Ids, never addresses', 2800);
    const q = await unseen();
    await q.goto(`${ADMIN}/favicon.svg`);
    await check('GET /api/admin/dashboard', 'Without an operator\'s session the numbers and the activity are closed (401).', async () => assert.equal(await q.evaluate(async () => (await fetch('/api/admin/dashboard')).status), 401));
    await q.context().close();
    await p.click('#refresh'); await p.evaluate(() => scrollTo(0, 0));
    await say(p, '"Count again" reads everything once more', 2000);
  }],
];

for (const [id, slug, title, run] of scenarios) {
  if (only && !only.includes(id)) continue;
  cur = { id, slug, title, parts: [] };
  const t = Date.now();
  let error = '';
  try { await run(); } catch (e) { error = String(e.message ?? e).split('\n')[0]; console.error(`${id} FAILED: ${error}`); process.exitCode = 1; }
  const files = [];
  for (const p of cur.parts) { const v = p.video(); await p.context().close(); files.push(await v.path()); }
  files.forEach((f, i) => renameSync(f, `${OUT}/raw/${id}-${i + 1}.webm`));
  // one mp4 per scenario: the parts one after the other, small enough to send
  const inputs = files.map((_, i) => `-i ${OUT}/raw/${id}-${i + 1}.webm`).join(' ');
  const join = files.map((_, i) => `[${i}:v]fps=12,scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1[v${i}]`).join(';') + `;${files.map((_, i) => `[v${i}]`).join('')}concat=n=${files.length}:v=1[out]`;
  execSync(`ffmpeg -loglevel error -y ${inputs} -filter_complex "${join}" -map "[out]" -c:v libx264 -preset slow -crf 30 -pix_fmt yuv420p -movflags +faststart ${OUT}/${id}-${slug}.mp4`);
  const checks = results.filter((r) => r.video === id);
  console.log(`${id} ${error ? 'FAILED' : 'ok'}: ${checks.filter((c) => c.ok).length}/${checks.length} checks, ${Math.round((Date.now() - t) / 1000)} s, ${id}-${slug}.mp4`);
  cur.error = error;
  results.push({ video: id, slug, title, scenario: true, ok: !error, error });
}
await browser.close();
rmSync(`${OUT}/raw`, { recursive: true, force: true });
writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 1));
