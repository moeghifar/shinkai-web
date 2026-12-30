// The other login ways: a new PIN, the PIN at the next login, and a code by email from a real mail server.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright-core');
const U = process.env.URL, MAIL = process.env.MAIL;
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
const problems = [];
async function person() {
  const p = await (await browser.newContext()).newPage();
  p.setDefaultTimeout(12000);
  p.on('pageerror', (e) => problems.push(`${e}`));
  await p.goto(U); await title(p, 'Sign in');
  return p;
}
const title = (p, t) => p.waitForFunction((t) => document.querySelector('h1').textContent === t, t);
const said = async (p, re) => { await p.waitForFunction((s) => new RegExp(s).test(document.getElementById('problem').textContent), re.source); };
const type = async (p, v) => { await p.fill('#typed', v); await p.click('#step .main'); };
const signIn = async (p) => { await p.fill('#identifier', 'budi@example.com'); await p.fill('#password', 'kopi hitam tanpa gula'); await p.click('#start .main'); };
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
  await signIn(a); await title(a, 'Choose a PIN');
  await type(a, '123456'); await said(a, /too easy/);
  await type(a, '493027'); await title(a, 'You are signed in');
  const b = await person();
  await signIn(b); await title(b, 'Type your PIN');
  await type(b, '493028'); await said(b, /PIN is wrong/);
  await b.waitForTimeout(1200);
  await type(b, '493027'); await title(b, 'You are signed in');
  assert.match(await b.textContent('#facts'), /password, PIN/);

  const c = await person();
  await c.click('#other-ways button'); assert.ok(await c.locator('#password').isHidden());
  await c.fill('#identifier', 'budi@example.com'); await c.click('#start .main'); await title(c, 'Type the code');
  assert.ok(await c.locator('#resend').isDisabled()); assert.match(await c.textContent('#resend'), /in \d+ s/);
  await type(c, '000000'); await said(c, /wrong or too old/);
  await type(c, await mailedCode()); await title(c, 'You are signed in');
  assert.match(await c.textContent('#facts'), /code by email/);

  // An address without an account looks exactly the same.
  const d = await person();
  await d.click('#other-ways button'); await d.fill('#identifier', 'nobody@example.com'); await d.click('#start .main'); await title(d, 'Type the code');
  assert.deepEqual(problems, []);
  console.log('steps ok');
} catch (e) {
  console.error(e, problems);
  process.exitCode = 1;
} finally {
  await browser.close();
}
