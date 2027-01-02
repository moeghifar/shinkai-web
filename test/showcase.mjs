// The showcase in a real Chromium, with a real engine and database: the whole example session, both ways to break it,
// and every page at phone size. See test/run.sh.
//   URL=http://localhost:8099 CHROME=/path/to/chrome SHOTS=/some/folder node test/showcase.mjs
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright-core');

const U = process.env.URL ?? 'http://localhost:8099';
const shots = process.env.SHOTS;
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox'] });
const problems = [];

async function visitor(colorScheme = 'light', viewport = { width: 1440, height: 900 }) {
  const p = await (await browser.newContext({ colorScheme, viewport })).newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', (e) => problems.push(`${e}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) problems.push(m.text()); });
  return p;
}
const shot = async (p, name) => { if (shots) { await p.waitForTimeout(400); await p.screenshot({ path: `${shots}/${name}.png` }); } };
const view = (p, name) => p.waitForSelector(`[data-view="${name}"]`);
const text = (p, selector) => p.locator(selector).innerText();
const submit = (p) => p.click('.si__main');
// Where the title and the form are, and how far the main button is from what is above it.
const places = [];
async function place(p, where) {
  const at = await p.evaluate(() => {
    const top = (s) => Math.round((document.querySelector(s).getBoundingClientRect().top + scrollY) * 10) / 10;
    const body = document.querySelector('.si__body'), main = document.querySelector('.si__main');
    return { title: top('.si__title'), form: top('.si__body'), gap: main.hidden ? null : Math.round((main.getBoundingClientRect().top - body.getBoundingClientRect().bottom) * 10) / 10 };
  });
  places.push({ where, ...at });
  return at;
}
function samePlaces(what) {
  if (process.env.SHOTS) console.log(what, JSON.stringify(places));
  assert.equal(new Set(places.map((x) => x.title)).size, 1, `${what}: the title moved: ${JSON.stringify(places)}`);
  assert.equal(new Set(places.filter((x) => !/codes/.test(x.where)).map((x) => x.form)).size, 1, `${what}: the first field moved: ${JSON.stringify(places)}`);
  assert.deepEqual([...new Set(places.map((x) => x.gap).filter((g) => g !== null))], [20], `${what}: the distance above the main button differs: ${JSON.stringify(places)}`);
  places.length = 0;
}
// Nothing is wider than the window, and nothing sticks out of it unseen.
async function fits(p, where) {
  const out = await p.evaluate(() => [...document.querySelectorAll('body *')].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width && r.right > innerWidth + 0.5 && !el.closest('.visually-hidden, .sc-skip, pre');
  }).map((el) => `${el.tagName.toLowerCase()}.${el.className}`).slice(0, 4).join(', ') || (document.documentElement.scrollWidth > innerWidth ? 'the page scrolls sideways' : ''));
  assert.equal(out, '', `${where}: too wide`);
}
function totp(secret, at = Date.now()) {
  const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const step = Buffer.alloc(8); step.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = createHmac('sha1', key).update(step).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

try {
  // --- the example session ---
  const p = await visitor();
  const secret = []; // everything the inspector must never show
  const seen = {};
  p.on('response', async (r) => {
    const a = await r.json().catch(() => null);
    if (!a) return;
    for (const k of ['password', 'ticket', 'secret']) if (a[k]) { secret.push(a[k]); seen[k] = a[k]; }
    if (a.recovery_codes) { secret.push(...a.recovery_codes); seen.codes = a.recovery_codes; }
  });
  await p.goto(`${U}/session`); await view(p, 'start');
  assert.match(await text(p, '#break-text'), /Start a sign-in first/);
  assert.equal(await p.evaluate(() => document.activeElement.id), 'person', 'the focus starts on the first action, not in the form');
  await place(p, 'start');
  assert.ok(await p.locator('#skip').isHidden() && await p.locator('#replay').isHidden(), 'nothing to break before a sign-in');
  await shot(p, 'session-start');
  await p.click('#person');
  await p.waitForFunction(() => document.querySelector('#password')?.value);
  assert.match(await p.inputValue('#identifier'), /^guest-.+@example\.com$/);
  const email = await p.inputValue('#identifier');

  await p.fill('#password', 'this is not the password'); secret.push('this is not the password'); await submit(p);
  await p.waitForSelector('#password-msg:not([hidden])');
  assert.match(await text(p, '#password-msg'), /password is wrong/);
  assert.equal(await p.getAttribute('#password', 'aria-invalid'), 'true');
  assert.equal(await p.getAttribute('#password', 'aria-describedby'), 'password-msg');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'password', 'the focus is back in the wrong field');
  assert.match(await text(p, '.call:last-child'), /401[\s\S]*same for a wrong password/);
  await place(p, 'wrong password');
  await shot(p, 'session-wrong');

  await p.fill('#password', seen.password); await submit(p);
  await view(p, 'setup');
  assert.equal(await text(p, '.steps'), 'Step 2', 'no total: only the server knows how many steps follow');
  await place(p, 'add authenticator');
  await p.click('#skip');
  await p.waitForSelector('.call--tried');
  assert.match(await text(p, '.call--tried'), /skip this step[\s\S]*401[\s\S]*a ticket is not a session[\s\S]*SESSION-INVALID/);
  await p.waitForFunction(() => /\d{3} \d{3}/.test(document.querySelector('#phone-code').textContent));
  const typed = (await text(p, '#phone-code')).replace(' ', '');
  assert.ok([totp(seen.secret), totp(seen.secret, Date.now() - 30000)].includes(typed), 'the example authenticator computes the real code');
  secret.push(typed);
  await shot(p, 'session-middle');
  await p.click('#phone-type'); await submit(p);
  await view(p, 'codes');
  assert.equal(await p.locator('.si__codes li').count(), 10);
  await place(p, 'codes');
  // the codes are shown only now: a reload, or another example person, asks first, and "stay" keeps them
  const asked = [];
  const stay = (d) => { asked.push(d.type()); d.dismiss(); };
  p.on('dialog', stay);
  await p.evaluate(() => { location.reload(); });
  await p.waitForFunction(() => true); await p.waitForTimeout(300);
  await p.click('#person'); await p.waitForFunction(() => !document.querySelector('#person').disabled);
  p.off('dialog', stay);
  assert.deepEqual(asked, ['beforeunload', 'confirm']);
  assert.equal(await p.locator('.si__codes li').count(), 10, 'the codes are still there');
  await p.click('#replay');
  await p.waitForFunction(() => document.querySelectorAll('.call--tried').length === 2);
  assert.match(await text(p, '.call--tried:last-child'), /old ticket again[\s\S]*401[\s\S]*used up[\s\S]*LOGIN-EXPIRED/);
  await submit(p); // without the tick
  assert.match(await text(p, '#saved-msg'), /Save the codes first/);
  await p.check('#saved'); await submit(p);
  await view(p, 'home');
  assert.match(await text(p, '.si__facts'), new RegExp(`${email}[\\s\\S]*password, then authenticator app[\\s\\S]*left`));
  assert.match(await text(p, '.si__body'), /no sign-out yet/);
  assert.equal(await p.locator('.si__alt a').count(), 0, 'no console link outside the admin part');
  assert.match(await text(p, '#session'), /Level 2[\s\S]*\d+ min \d\d s[\s\S]*no Shinkai cookie/);
  const left = await text(p, '.session__left');
  await p.waitForFunction((was) => document.querySelector('.session__left').textContent !== was, left);
  await place(p, 'signed in');
  await shot(p, 'session-done');

  // nothing secret where a script could find it later, or in the inspector
  assert.equal(await p.evaluate(() => document.cookie + localStorage.length + sessionStorage.length), '00');
  const inspector = await text(p, '.run__log');
  for (const s of secret) assert.ok(!inspector.includes(s), `the inspector shows a secret: ${s.slice(0, 4)}…`);
  assert.equal(secret.length, 15, 'password, wrong password, ticket, key, code and 10 recovery codes were all checked');
  assert.match(inspector, /••••••/);

  // the later sign-in of the same person: a recovery code instead of the phone
  await p.click('#again'); await p.waitForFunction(() => document.querySelector('#password')?.value);
  await submit(p); await view(p, 'mfa_authenticator'); await place(p, 'code');
  await p.click('.si__alt .si__link'); await view(p, 'recovery_code'); await place(p, 'recovery code');
  samePlaces('beside the example session');
  assert.match(await text(p, '#codes-type'), /10 left/);
  await p.click('#codes-type'); await submit(p); await view(p, 'home');
  assert.match(await text(p, '.si__facts'), /password, then recovery code/);

  await p.reload(); await view(p, 'home');
  assert.match(await text(p, '.si__title'), /You are signed in/);
  assert.match(await text(p, '.si__facts'), /Account [0-9a-f]{8}…/); // the typed email was only in memory
  assert.match(await text(p, '#session'), /recovery code/);

  // --- the sign-in page alone, at phone size: the wait after wrong tries ---
  const phone = await visitor('dark', { width: 390, height: 844 });
  await phone.goto(`${U}/signin`); await view(phone, 'start');
  assert.equal(await phone.title(), `Sign in · ${await text(phone, '.app > span:last-child')}`);
  await place(phone, 'start');
  await shot(phone, 'phone-signin');
  await phone.click('.input-wrap__btn');
  assert.equal(await phone.getAttribute('#password', 'type'), 'text');
  await phone.fill('#identifier', email);
  for (let i = 0; i < 14 && !/Try again in/.test(await text(phone, '.si__main')); i++) {
    await phone.fill('#password', 'not the password either'); await submit(phone);
    await phone.waitForSelector('#password-msg:not([hidden])');
    await phone.waitForFunction(() => document.querySelector('.si__main').getAttribute('aria-busy') !== 'true');
  }
  assert.match(await text(phone, '.si__main'), /Try again in \d+:\d\d/);
  assert.ok(await phone.locator('.si__main').isDisabled());
  assert.match(await text(phone, '#password-msg'), /^Too many sign-ins in a short time/);
  await place(phone, 'paused');
  await shot(phone, 'phone-wait');
  samePlaces('the page alone at phone size');

  // --- every page fits a phone, in light and dark ---
  for (const scheme of ['light', 'dark']) {
    for (const width of [320, 390]) {
      const small = await visitor(scheme, { width, height: 780 });
      for (const path of ['/', '/signin', '/session', '/pages', '/design']) {
        await small.goto(U + path); await small.waitForLoadState('networkidle');
        await fits(small, `${path} at ${width} px in ${scheme}`);
        if (width === 390) await shot(small, `phone-${scheme}-${path.slice(1) || 'start'}`);
      }
      // the widest step, with the example person and the authenticator around it
      await small.goto(`${U}/session`); await view(small, 'start');
      await small.click('#person'); await small.waitForFunction(() => document.querySelector('#password')?.value);
      await submit(small); await view(small, 'setup');
      await small.waitForFunction(() => /\d{3} \d{3}/.test(document.querySelector('#phone-code').textContent));
      await fits(small, `adding an authenticator at ${width} px in ${scheme}`);
      // the answer to a try is said where the button is, and in the call before its details
      await small.click('#skip');
      await small.waitForFunction(() => /answered 401[\s\S]*not a session/.test(document.querySelector('#break-text').textContent));
      assert.ok(await small.evaluate(() => { const r = document.querySelector('#break-text').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'the refusal is on the screen');
      assert.ok(await small.evaluate(() => { const c = document.querySelector('.call--tried'); return !!(c.querySelector('.call__means').compareDocumentPosition(c.querySelector('details')) & Node.DOCUMENT_POSITION_FOLLOWING); }));
      if (width === 390) await shot(small, `phone-${scheme}-skip`);
      if (width === 390) await shot(small, `phone-${scheme}-setup`);
      await small.click('#phone-type'); await submit(small); await view(small, 'codes');
      await fits(small, `recovery codes at ${width} px in ${scheme}`);
      await small.context().close();
    }
  }

  // --- the other pages ---
  // the page alone at desk size: anchored at its top, whatever the height of a step
  const alone = await visitor('dark', { width: 1440, height: 900 });
  await alone.goto(`${U}/signin`); await view(alone, 'start'); await place(alone, 'start');
  await alone.fill('#identifier', 'nobody@example.com'); await alone.fill('#password', 'not a password at all'); await submit(alone);
  await alone.waitForSelector('#password-msg:not([hidden])'); await place(alone, 'wrong password');
  await alone.goto(`${U}/session`); await view(alone, 'start'); // makes a person without the limit of the address above
  await alone.click('#person'); await alone.waitForFunction(() => document.querySelector('#password')?.value);
  const [who, word] = [await alone.inputValue('#identifier'), await alone.inputValue('#password')];
  await alone.goto(`${U}/signin`); await view(alone, 'start');
  await alone.fill('#identifier', who); await alone.fill('#password', word); await submit(alone);
  await view(alone, 'setup'); await place(alone, 'add authenticator'); await shot(alone, 'signin-setup-dark');
  samePlaces('the page alone at desk size');

  const desk = await visitor('light', { width: 1440, height: 1000 });
  await desk.goto(U); await desk.waitForFunction(() => /Config version/.test(document.querySelector('#about').textContent));
  await shot(desk, 'start');
  await desk.goto(`${U}/pages`);
  assert.equal(await desk.locator('.state').count(), 17);
  assert.equal(await desk.locator('.frame .si[data-view]').count(), 34, 'every state is drawn by the real module, in light and dark');
  assert.match(await text(desk, '#paused-after-too-many-tries'), /Try again in 1:16/);
  await shot(desk, 'pages');
  await desk.check('[name=size][value=phone]', { force: true });
  assert.match(await text(desk, '#add-an-authenticator .frame.dark'), /Open authenticator app/);
  await desk.goto(`${U}/design`);
  assert.equal(await desk.locator('.pairs .fails').count(), 0, 'a colour pair is below its contrast');
  assert.ok(await desk.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px "Atkinson Hyperlegible Next"'); }));
  await shot(desk, 'design');

  assert.deepEqual(problems, []);
  console.log('showcase ok');
} catch (e) {
  console.error(e, problems);
  process.exitCode = 1;
} finally {
  await browser.close();
}
