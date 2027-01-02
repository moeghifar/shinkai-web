// Goes through the console in a real Chromium, with a real engine and a fresh database where only budi@example.com
// exists. See test/run.sh.
//   URL=http://localhost:8097 CHROME=/path/to/chrome SHOTS=/some/folder node test/admin.mjs
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright-core');

const U = process.env.URL ?? 'http://localhost:8097';
const shots = process.env.SHOTS;
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];

async function person(colorScheme = 'light', viewport = { width: 1440, height: 900 }) {
  const p = await (await browser.newContext({ colorScheme, viewport })).newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', (e) => problems.push(`${e}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) problems.push(m.text()); });
  return p;
}
const shot = async (p, name, fullPage = false) => { if (shots) { await p.waitForTimeout(300); await p.screenshot({ path: `${shots}/${name}.png`, fullPage }); } };
// The text of an element, once it is shown and (if want is given) says what is expected: a page can still show the last answer.
const said = async (p, sel, want = /./) => {
  await p.waitForFunction(([s, src]) => { const e = document.querySelector(s); return e && !e.hidden && new RegExp(src).test(e.textContent); }, [sel, want.source]);
  return p.textContent(sel);
};
const work = (p) => p.waitForSelector('#work:not([hidden])');
function totp(secret, at = Date.now()) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const step = Buffer.alloc(8); step.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = createHmac('sha1', key).update(step).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
// The first login of somebody without an authenticator, with the engine's own client: the sign-in page has its own test.
async function firstLogin(p, email, password) {
  const secret = await p.evaluate(async ([email, password]) => {
    const { Login } = await import('/shinkai.js');
    window.login = new Login();
    const state = await window.login.start('identifier_password', { identifier: email, password });
    if (state.action !== 'setup') throw new Error(`expected setup, got ${JSON.stringify(state)}`);
    return (await window.login.setup('mfa_authenticator')).secret;
  }, [email, password]);
  const done = await p.evaluate((code) => window.login.step('mfa_authenticator', code), totp(secret));
  assert.equal(done.done, true);
  assert.equal(done.recoveryCodes.length, 10);
}
// A call as the page would make it. Returns [status, answer].
const direct = (p, path, body) => p.evaluate(async ([path, body]) => {
  const r = await fetch(path, body === null ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return [r.status, await r.json().catch(() => null)];
}, [path, body ?? null]);
const config = async (p) => (await direct(p, '/api/admin/config'))[1];

try {
  // nobody is signed in: the console says so and leads to the sign-in page
  const budi = await person();
  await budi.goto(U);
  await said(budi, '#gate-title', /Sign in to use the console/);
  assert.equal(await budi.getAttribute('#gate-link', 'href'), '/signin');
  assert.ok(await budi.locator('#work').isHidden());
  await shot(budi, 'gate-signin');
  await firstLogin(budi, 'budi@example.com', 'kopi hitam tanpa gula');
  // the dashboard is the first page: counts from the tables, and what happened on this server
  await budi.goto(U); await work(budi);
  assert.match(await budi.textContent('#kpis'), /1\s*account[\s\S]*signed in today[\s\S]*signed in now[\s\S]*blocked now/);
  assert.equal(await budi.locator('#chart-new .chart__bar').count(), 30);
  assert.equal(await budi.locator('#chart-signins .chart__bar').count(), 14);
  assert.match(await budi.textContent('#split-methods'), /Password\s*1\s*100%[\s\S]*Authenticator app\s*1\s*100%/);
  assert.match(await budi.textContent('#events'), /Person[\s\S]*Done/); // Budi's own sign-in
  await budi.locator('#chart-new .chart__bar').last().focus();
  assert.match(await budi.textContent('#chart-new .chart__say'), /: 1 new account$/);
  await budi.check('[name=by][value=operator]', { force: true });
  assert.match(await budi.textContent('#events-none'), /No event of this kind/);
  await shot(budi, 'dashboard', true);
  await budi.goto(U + '/people'); await work(budi);
  assert.equal(await budi.textContent('#me-email'), 'budi@example.com');
  await budi.waitForSelector('#state:not([hidden])');
  assert.match(await budi.textContent('#overview'), /1\s*account/);
  assert.ok(await budi.locator('#service').isHidden()); // "Shinkai Admin" does not repeat the name "Shinkai"
  await shot(budi, 'people-empty');

  // find and add
  await budi.fill('#who', 'nobody@example.com'); await budi.click('#find-button');
  await said(budi, '#who-problem', /No account has this address/);
  assert.equal(await budi.getAttribute('#who', 'aria-invalid'), 'true');
  await shot(budi, 'people-wrong-find');
  const add = async (email, password) => {
    if (!await budi.locator('#add').evaluate((d) => d.open)) await budi.click('#add-open');
    await budi.fill('#email', email); await budi.fill('#new-password', password); await budi.check('#proven'); await budi.click('#add-button');
  };
  await budi.click('#add-open'); await shot(budi, 'people-add');
  await budi.evaluate(() => { document.getElementById('new-password').removeAttribute('minlength'); }); // so that the server answers
  await add('ani@example.com', 'short'); await said(budi, '#add-problem', /\w/);
  await add('ani@example.com', 'teh manis pagi hari sekali'); await said(budi, '#added-text', /Added ani@example\.com/);
  assert.equal(await budi.textContent('#person-name'), 'ani@example.com');
  await add('ani@example.com', 'teh manis pagi hari sekali'); await said(budi, '#add-problem', /already has an account/);
  // an address that is no first name is never made into one
  await add('siti.nurhaliza+keuangan-1@example.com', 'teh manis pagi hari sekali'); await said(budi, '#added-text', /Added siti/);
  await said(budi, '#actions', /ask this person to wait a minute/);
  assert.doesNotMatch(await budi.textContent('#person'), /Siti/);
  await budi.fill('#who', 'ani@example.com'); await budi.click('#find-button'); await budi.waitForSelector('#person:not([hidden])');
  assert.equal(await budi.locator('[data-action=reset-mfa]').count(), 0); // nothing to remove yet: no button that does nothing

  // somebody who is no operator: every address of the console says no
  const ani = await person('dark');
  await ani.goto(`${U}/favicon.svg`);
  await firstLogin(ani, 'ani@example.com', 'teh manis pagi hari sekali');
  const aniID = (await direct(ani, '/v1/session'))[1].account_id;
  const closed = [['/api/admin/overview'], ['/api/admin/dashboard'], ['/api/admin/config'], ['/api/admin/config', { version: 'x', changes: { service_name: 'Mine' }, save: true }],
    ['/api/admin/people/find', { identifier: 'budi@example.com' }], ['/api/admin/people', { email: 'x@example.com', password: 'teh manis pagi hari sekali' }],
    ...['unlock', 'reset-pin', 'reset-mfa'].map((a) => [`/api/admin/people/${aniID}/${a}`, {}])];
  for (const [path, body] of closed) assert.equal((await direct(ani, path, body))[0], 403, path);
  assert.deepEqual((await direct(ani, '/api/me'))[1], { operator: false });
  for (const path of ['/', '/people', '/config']) {
    await ani.goto(U + path);
    await said(ani, '#gate-title', /not an operator/);
    assert.ok(await ani.locator('#work').isHidden());
  }
  await shot(ani, 'gate-stranger');

  // the operator removes Ani's authenticator: asked first, Cancel has the focus, and Ani is signed out
  await budi.click('#find-button'); await budi.waitForSelector('[data-action=reset-mfa]');
  await said(budi, '#overview', /2\s*signed in/); // Ani signed in after this page was loaded: finding her brings the counts up to date
  await shot(budi, 'people-person');
  await budi.click('[data-action=reset-mfa]');
  assert.equal(await budi.evaluate(() => document.activeElement.value), 'no');
  assert.equal(await budi.textContent('#sure-who'), 'ani@example.com');
  await shot(budi, 'people-sure');
  await budi.click('#sure button[value=no]');
  assert.equal((await direct(ani, '/api/admin/overview'))[0], 403); // still signed in
  await budi.click('[data-action=reset-mfa]'); await budi.click('#sure-yes');
  await said(budi, '#said', /Authenticator removed\. Ani is signed out everywhere/);
  assert.equal(await budi.evaluate(() => document.activeElement.id), 'said');
  assert.equal((await direct(ani, '/api/admin/overview'))[0], 401);
  await shot(budi, 'people-removed');
  await budi.click('[data-action=unlock]');
  await said(budi, '#said', /Wrong tries cleared/);

  // config: a change waits, is reviewed, then saved
  await budi.goto(`${U}/config`); await work(budi);
  const min = '#f-methods-identifier_password-min_len';
  await shot(budi, 'config');
  assert.ok(await budi.locator('#pending').isHidden());
  await budi.fill(min, '16');
  await said(budi, '#pending-count', /1 change waits\. Nothing is saved yet/);
  assert.equal((await config(budi)).settings.methods.identifier_password.min_len, 15);
  await budi.click('#review'); await budi.waitForSelector('#review-dialog[open]');
  assert.match(await budi.textContent('#review-body'), /min_len[\s\S]*15[\s\S]*16[\s\S]*\.previous/);
  await shot(budi, 'config-review');
  await budi.click('#save');
  await said(budi, '#flash', /Saved\. 1 setting changed/);
  assert.equal((await config(budi)).settings.methods.identifier_password.min_len, 16);
  assert.ok(await budi.locator('#pending').isHidden());
  await shot(budi, 'config-saved');

  // undo a mistake: the old value comes back as a change that waits
  await budi.click('#flash button'); // "Change back" opens the review at once: the file with the mistake is live until it is saved
  await budi.waitForSelector('#review-dialog[open]');
  await said(budi, '#review-body', /Shortest password[\s\S]*16[\s\S]*15/);
  assert.equal(await budi.inputValue(min), '15');
  assert.ok(await budi.locator('#flash').isVisible());
  await budi.click('#save'); await budi.waitForSelector('#review-dialog:not([open])', { state: 'attached' }); await said(budi, '#flash', /Saved/);
  assert.equal((await config(budi)).settings.methods.identifier_password.min_len, 15);

  // a value the engine refuses: its words stand at the field, and nothing is saved
  await budi.fill(min, '4'); await budi.click('#review'); await budi.waitForSelector('#review-dialog[open]');
  assert.match(await budi.textContent('#review-title'), /must be put right first/);
  assert.ok(await budi.locator('#save').isHidden());
  await shot(budi, 'config-refused');
  await budi.click('#review-back');
  assert.match(await budi.locator('.set', { has: budi.locator(min) }).locator('.msg--error').textContent(), /Must be from 8 to 64/);
  assert.equal(await budi.getAttribute(min, 'aria-invalid'), 'true');
  await budi.waitForFunction((id) => document.activeElement.id === id, min.slice(1)); // the focus goes to the field that is wrong
  await shot(budi, 'config-refused-field');
  await budi.click('#undo-all');
  assert.equal(await budi.inputValue(min), '15');
  await budi.fill('#f-session-max_age', 'soon');
  assert.match(await budi.locator('.set', { has: budi.locator('#f-session-max_age') }).locator('.msg--error').textContent(), /such as 30 minutes/);
  assert.ok(await budi.locator('#review').isDisabled());
  await budi.fill('#f-session-max_age', '7 days');
  assert.ok(await budi.locator('#pending').isHidden());

  // what only the file may set is refused by the server, whatever the page shows
  const v = (await config(budi)).version;
  const [status, refused] = await direct(budi, '/api/admin/config', { version: v, changes: { 'delivery.email': { host: 'mail.attacker.example' } }, save: true });
  assert.equal(status, 200);
  assert.equal(refused.saved, false);
  assert.match(refused.problems[0].message, /only be changed in the file/);
  assert.equal((await config(budi)).version, v);

  // a weaker login is hard to miss
  await budi.selectOption('#way-identifier_password-mfa', '');
  await budi.click('#mode-off');
  await budi.click('#review'); await budi.waitForSelector('#review-dialog[open]');
  await said(budi, '.weak', /This makes signing in weaker[\s\S]*switched off for everybody/);
  assert.match(await budi.textContent('#save'), /Save the weaker login/);
  assert.equal(await budi.evaluate(() => document.activeElement.id), 'review-back');
  await shot(budi, 'config-weaker');
  await budi.click('#save'); await budi.waitForSelector('#review-dialog:not([open])', { state: 'attached' });
  // stronger again: the engine has a note of its own about the new config, but nothing here is red
  await budi.click('#mode-optional');
  await budi.click('#review'); await budi.waitForSelector('#review-dialog[open]');
  await said(budi, '#save', /^Save 1 change$/);
  assert.equal(await budi.locator('.weak').count(), 0);
  assert.ok(!(await budi.getAttribute('#save', 'class')).includes('danger'));
  await said(budi, '.engine-note', /The engine notes[\s\S]*passkey/);
  await budi.waitForFunction(() => document.activeElement.id === 'review-title');
  await shot(budi, 'config-stronger');
  await budi.click('#save'); await budi.waitForSelector('#review-dialog:not([open])', { state: 'attached' }); await said(budi, '#flash', /Saved/);

  // somebody else saves first: what was typed stays, and the page shows what is different now
  await budi.fill('#f-session-max_age', '2 days');
  const [, other] = await direct(budi, '/api/admin/config', { version: (await config(budi)).version, changes: { service_name: 'Kopi Senja' }, save: true });
  assert.equal(other.saved, true);
  await budi.click('#review');
  await said(budi, '#flash', /Somebody else saved[\s\S]*your 1 change still waits[\s\S]*service_name[\s\S]*Kopi Senja/);
  assert.equal(await budi.inputValue('#f-session-max_age'), '2 days');
  assert.equal(await budi.inputValue('#f-service_name'), 'Kopi Senja');
  await shot(budi, 'config-conflict');
  await budi.click('#review'); await budi.waitForSelector('#review-dialog[open]'); await budi.click('#save');
  await said(budi, '#flash', /Saved/);
  const now = (await config(budi)).settings;
  assert.deepEqual([now.session.max_age, now.service_name], ['48h0m0s', 'Kopi Senja']);

  // all settings, by path
  await budi.goto(`${U}/config#all`); await budi.waitForSelector('#all:not([hidden])');
  await budi.fill('#filter', 'per_day');
  await budi.fill('#a-notices-per_day', '12');
  await said(budi, '#pending-count', /1 change waits/);
  await shot(budi, 'config-all');
  await budi.click('#undo-all');
  // settings that only stand here are judged too, and what nobody can judge is named
  await budi.fill('#filter', '');
  await budi.fill('#a-rate_limit-login_per_ip', '100000/1m');
  await budi.fill('#a-mfa-confirm', 'auto');
  await budi.click('#review'); await budi.waitForSelector('#review-dialog[open]');
  await said(budi, '.weak', /makes signing in weaker[\s\S]*100000 in 1 minute instead of/);
  await said(budi, '#review-body', /Check these yourself[\s\S]*mfa\.confirm/);
  await shot(budi, 'config-all-weaker');
  await budi.click('#review-back'); await budi.click('#undo-all');
  await budi.fill('#filter', '');

  // phones, light and dark: nothing is wider than the screen
  for (const colorScheme of ['light', 'dark']) for (const width of [320, 390]) {
    await budi.emulateMedia({ colorScheme }); await budi.setViewportSize({ width, height: 844 });
    for (const path of ['/', '/people', '/config', '/config#all']) {
      await budi.goto(U + path); await work(budi);
      if (path === '/people') { await budi.fill('#who', 'ani@example.com'); await budi.click('#find-button'); await budi.waitForSelector('#person:not([hidden])'); }
      if (path === '/config') { await budi.fill(min, '20'); await budi.click('#review'); await budi.waitForSelector('#review-dialog[open]'); }
      assert.ok(await budi.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} is wider than ${width}`);
      await shot(budi, `phone-${path.replace(/\W+/g, '') || 'people'}-${colorScheme}-${width}`);
      if (path === '/config') { await budi.click('#review-back'); await budi.click('#undo-all'); }
    }
  }
  assert.ok(await budi.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px "Atkinson Hyperlegible Next"'); }));
  assert.deepEqual(problems, []);
  console.log('admin ok');
} catch (e) {
  console.error(e, problems);
  process.exitCode = 1;
} finally {
  await browser.close();
}
