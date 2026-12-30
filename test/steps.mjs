// The other sign-in ways: a new PIN, the PIN at the next sign-in, and a code by email from a real mail server.
//   URL=http://localhost:8098 MAIL=http://127.0.0.1:55496 CHROME=/path/to/chrome SHOTS=/some/folder node test/steps.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright-core');
const U = process.env.URL, MAIL = process.env.MAIL, shots = process.env.SHOTS;
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];
const view = (p, name) => p.waitForSelector(`[data-view="${name}"]`);
async function person(path = '/signin') {
  const p = await (await browser.newContext()).newPage();
  p.setDefaultTimeout(12000);
  p.on('pageerror', (e) => problems.push(`${e}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) problems.push(m.text()); });
  await p.goto(U + path); await view(p, 'start');
  return p;
}
const shot = async (p, name) => { if (shots) { await p.waitForTimeout(400); await p.screenshot({ path: `${shots}/${name}.png` }); } };
const title = (p, t) => p.waitForFunction((t) => document.querySelector('.si__title').textContent === t, t);
const said = (p, re) => p.waitForFunction((s) => new RegExp(s).test(document.querySelector('#typed-msg:not([hidden])')?.textContent), re.source);
const type = async (p, v) => { await p.fill('#typed', v); await p.click('.si__main'); };
const signIn = async (p) => { await p.fill('#identifier', 'budi@example.com'); await p.fill('#password', 'kopi hitam tanpa gula'); await p.click('.si__main'); };
async function mailedCode() {
  for (let i = 0; i < 60; i++) {
    const { messages } = await (await fetch(`${MAIL}/api/v1/messages`)).json();
    for (const m of messages) {
      const code = (await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json()).Text.match(/\b\d{6}\b/);
      if (code) return code[0];
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('no mail with a code');
}
try {
  const a = await person();
  assert.equal(await a.locator('.si__alt .si__link').innerText(), 'Get a code by email instead');
  await shot(a, 'steps-two-ways');
  await signIn(a); await title(a, 'Choose a PIN');
  assert.equal(await a.locator('.steps').innerText(), 'Step 2');
  assert.equal(await a.getAttribute('#typed', 'type'), 'password');
  await shot(a, 'steps-new-pin');
  await type(a, '123456'); await said(a, /too easy/);
  assert.equal(await a.getAttribute('#typed', 'aria-invalid'), 'true');
  assert.equal(await a.evaluate(() => document.activeElement.id), 'typed');
  await type(a, '493027'); await title(a, 'You are signed in');
  const b = await person();
  await signIn(b); await title(b, 'Type your PIN');
  await type(b, '493028'); await said(b, /PIN is wrong/);
  await b.waitForTimeout(1200);
  await type(b, '493027'); await title(b, 'You are signed in');
  assert.match(await b.locator('.si__facts').innerText(), /password, then PIN/);

  const c = await person();
  await c.click('.si__alt .si__link'); assert.equal(await c.locator('#password').count(), 0);
  assert.equal(await c.locator('.si__main').innerText(), 'Send me a code');
  await c.fill('#identifier', 'budi@example.com'); await c.click('.si__main'); await title(c, 'Type the code');
  assert.equal(await c.locator('.steps').innerText(), 'Step 1', 'the code is still the first step');
  const again = c.locator('.si__alt .si__link').first();
  assert.ok(await again.isDisabled()); assert.match(await again.innerText(), /again in \d+:\d\d/);
  await shot(c, 'steps-code');
  await type(c, '000000'); await said(c, /wrong or too old/);
  await type(c, await mailedCode()); await title(c, 'You are signed in');
  assert.match(await c.locator('.si__facts').innerText(), /code by email/);

  // An address without an account looks exactly the same.
  const d = await person();
  await d.click('.si__alt .si__link'); await d.fill('#identifier', 'nobody@example.com'); await d.click('.si__main'); await title(d, 'Type the code');

  // The example session says what can't work with this config, and still runs with the password and a PIN.
  const e = await person('/session');
  assert.match(await e.locator('.props').innerText(), /example address receives nothing/);
  await e.click('#person'); await e.waitForFunction(() => document.querySelector('#password')?.value);
  await e.click('.si__main'); await title(e, 'Choose a PIN');
  assert.ok(await e.locator('#phone-live').isHidden(), 'no authenticator in this config, so the example one stays without a key');
  await type(e, '493027'); await title(e, 'You are signed in');
  assert.match(await e.locator('#session').innerText(), /Level 1/);
  await e.click('#replay'); await e.waitForSelector('.call--tried');
  assert.match(await e.locator('.call--tried').innerText(), /LOGIN-EXPIRED/);
  await shot(e, 'steps-session');
  assert.deepEqual(problems, []);
  console.log('steps ok');
} catch (e) {
  console.error(e, problems);
  process.exitCode = 1;
} finally {
  await browser.close();
}
