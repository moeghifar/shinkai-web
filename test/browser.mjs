// Goes through every page in a real Chromium, with a real engine and database. See test/run.sh.
//   URL=http://localhost:8099 CHROME=/path/to/chrome SHOTS=/some/folder node test/browser.mjs
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright-core');

const U = process.env.URL ?? 'http://localhost:8099';
const shots = process.env.SHOTS;
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
const problems = [];

async function person(colorScheme = 'light', viewport = { width: 1360, height: 820 }) {
  const p = await (await browser.newContext({ colorScheme, viewport })).newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', (e) => problems.push(`${e}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) problems.push(m.text()); });
  return p;
}
const shot = async (p, name) => { if (shots) { await p.waitForTimeout(600); await p.screenshot({ path: `${shots}/${name}.png` }); } };
const title = (p, t) => p.waitForFunction((t) => document.querySelector('h1').textContent === t, t);
const said = async (p, id = 'problem') => { await p.waitForFunction((id) => document.getElementById(id).textContent, id); return p.textContent(`#${id}`); };
async function signIn(p, email, password) {
  await p.fill('#identifier', email); await p.fill('#password', password); await p.click('#start .main');
}
function totp(secret, at = Date.now()) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const step = Buffer.alloc(8); step.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = createHmac('sha1', key).update(step).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
// The first login of somebody without an authenticator. Returns the recovery codes.
async function firstLogin(p, email, password) {
  await signIn(p, email, password);
  await title(p, 'Add an authenticator app');
  assert.ok(await p.locator('#qr svg').isVisible());
  await shot(p, `setup-${email.split('@')[0]}`);
  await p.click('summary');
  await p.fill('#typed', totp(await p.textContent('#secret'))); await p.click('#step .main');
  await title(p, 'Save your recovery codes');
  await shot(p, `codes-${email.split('@')[0]}`);
  const codes = await p.locator('#code-list li').allTextContents();
  assert.equal(codes.length, 10);
  await p.click('#codes-done');
  await title(p, 'You are signed in');
  return codes;
}

try {
  const budi = await person();
  await budi.goto(U); await title(budi, 'Sign in');
  await shot(budi, 'signin-light');
  await signIn(budi, 'budi@example.com', 'this is not the password');
  assert.match(await said(budi), /password is wrong/);
  await shot(budi, 'signin-wrong');
  const codes = await firstLogin(budi, 'budi@example.com', 'kopi hitam tanpa gula');
  assert.equal(await budi.evaluate(() => document.cookie + localStorage.length + sessionStorage.length), '00');
  await budi.waitForSelector('#desk-link:not([hidden])');
  await shot(budi, 'home-light');
  await budi.reload(); await title(budi, 'You are signed in');

  // the desk
  await budi.waitForSelector('#desk-link:not([hidden])');
  await budi.click('#desk-link a'); await budi.waitForSelector('#work:not([hidden])');
  await budi.fill('#who', 'nobody@example.com'); await budi.click('#find button');
  assert.match(await said(budi), /No account/);
  const add = async (email, password) => { await budi.fill('#email', email); await budi.fill('#new-password', password); await budi.check('#proven'); await budi.click('#add button'); };
  await add('ani@example.com', 'short'); assert.match(await said(budi), /\w/);
  await add('ani@example.com', 'teh manis pagi hari sekali'); assert.match(await said(budi, 'note'), /Added ani/);
  await shot(budi, 'desk-light');
  await add('ani@example.com', 'teh manis pagi hari sekali'); assert.match(await said(budi), /already has an account/);

  // somebody without rights
  const ani = await person('dark');
  await ani.goto(U); await title(ani, 'Sign in');
  await shot(ani, 'signin-dark');
  await firstLogin(ani, 'ani@example.com', 'teh manis pagi hari sekali');
  await shot(ani, 'home-dark');
  assert.ok(await ani.locator('#desk-link').isHidden());
  await ani.goto(`${U}/desk`); assert.match(await said(ani), /may not use the desk/);
  assert.ok(await ani.locator('#work').isHidden());
  const direct = (p, path, body) => p.evaluate(async ([path, body]) => (await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status, [path, body]);
  const aniID = (await ani.evaluate(async () => (await (await fetch('/v1/session')).json()).account_id));
  assert.equal(await direct(ani, '/api/people/find', { identifier: 'budi@example.com' }), 403);
  assert.equal(await direct(ani, `/api/people/${aniID}/reset-mfa`, {}), 403);
  assert.equal(await direct(ani, '/api/people/', { email: 'x@example.com', password: 'teh manis pagi hari sekali' }), 403);

  // the operator removes Ani's authenticator: Ani is signed out
  await budi.fill('#who', 'ani@example.com'); await budi.click('#find button'); await budi.waitForSelector('#person:not([hidden])');
  await budi.click('[data-action=reset-mfa]'); await shot(budi, 'desk-sure');
  await budi.click('#sure button[value=no]');
  assert.equal(await direct(ani, '/api/people/find', {}), 403); // still signed in
  await budi.click('[data-action=reset-mfa]'); await budi.click('#sure-yes');
  assert.match(await said(budi, 'note'), /Authenticator removed/);
  assert.equal(await direct(ani, '/api/people/find', {}), 401);
  await budi.click('[data-action=unlock]'); assert.match(await said(budi, 'note'), /./);

  // a new phone-sized browser, with a recovery code
  const phone = await person('dark', { width: 390, height: 844 });
  await phone.goto(U); await title(phone, 'Sign in'); await shot(phone, 'phone-signin');
  await signIn(phone, 'budi@example.com', 'kopi hitam tanpa gula'); await title(phone, 'Type the code');
  await phone.fill('#typed', '000000'); await phone.click('#step .main'); assert.match(await said(phone), /wrong or too old/);
  await shot(phone, 'phone-code');
  await phone.click('#switch'); await title(phone, 'Use a recovery code');
  await phone.fill('#typed', codes[0]); await phone.click('#step .main'); await title(phone, 'You are signed in');
  await shot(phone, 'phone-home');
  await phone.goto(`${U}/desk`); await phone.waitForSelector('#work:not([hidden])'); await shot(phone, 'phone-desk');
  for (const path of ['/', '/desk', '/design']) {
    await phone.goto(U + path);
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} is wider than a phone`);
  }
  const sheet = await person('light', { width: 1360, height: 1500 });
  await sheet.goto(`${U}/design`); await shot(sheet, 'design');
  assert.ok(await sheet.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px "M PLUS 2"') && [...document.fonts].some((f) => f.status === 'loaded'); }));
  assert.deepEqual(problems, []);
  console.log('pages ok');
} catch (e) {
  console.error(e, problems);
  process.exitCode = 1;
} finally {
  await browser.close();
}
