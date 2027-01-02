// The example session: the real sign-in page on one side, every call it makes on the other.
// Nothing here is part of a real app: it watches fetch, plays the phone, and tries to break the login.
import { signIn, h, icon, ways, timeOf } from './signin.js';
import { about, inWords } from './showcase.js';

const $ = (id) => document.getElementById(id);
const short = (m) => ways[m]?.short ?? m;
const secrets = new Set(['password', 'pin', 'ticket', 'secret', 'otpauth_url', 'recovery_codes', 'refresh_nonce', 'access_token', 'refresh_token']);

// What this page knows. All of it is gone after a reload.
let person = null;   // { email, password } of the example person
let phone = '';      // the otpauth address the server gave for the authenticator
let saved = [];      // recovery codes not yet used here
let ticket = '';     // the running login
let used = null;     // the last accepted step: its ticket is used up
let view = '';
let count = 0;
let verdict = '';  // what the last try to break it brought

// --- every call, as it happens ---

const real = window.fetch.bind(window);
window.fetch = async (url, init = {}) => (url === '/api/showcase' ? real(url, init) : traced(url, init));

async function traced(url, init, tried) {
  const start = performance.now();
  let res = null, text = '';
  try {
    res = await real(url, init);
    text = await res.clone().text();
  } finally {
    let sent = null, answer = null;
    try { sent = init.body ? JSON.parse(init.body) : null; } catch { /* not ours */ }
    try { answer = text ? JSON.parse(text) : null; } catch { /* a proxy may answer with a page */ }
    note({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, sent, status: res?.status ?? 0, answer, ms: Math.round(performance.now() - start), tried });
    if (!tried) learn(url, init, sent, res, answer);
  }
  return res;
}

function learn(url, init, sent, res, answer) {
  if (['LOGIN-EXPIRED', 'PIN-LOCKED'].includes(answer?.errors?.[0]?.code)) ticket = '';
  if (!res?.ok || !answer) return;
  if (answer.otpauth_url) phone = answer.otpauth_url;
  if (url === '/v1/login/step') used = { url, init };
  if (answer.ticket) ticket = answer.ticket;
  if (answer.session_id) {
    ticket = '';
    if (answer.recovery_codes) saved = [...answer.recovery_codes];
    if (sent?.method === 'recovery_code') saved = saved.filter((c) => c !== sent.code);
    session(answer);
  }
  props();
}

// asked: what the page sent. There "code" is what the person typed; in an answer it is the name of an error.
const hide = (v, k, asked) => {
  if (secrets.has(k) || (asked && k === 'code')) return Array.isArray(v) ? [`•••••• × ${v.length}`] : '••••••';
  if (k === 'Authorization') return 'Bearer ••••••';
  if (k === 'key' || k === 'Device-Signature') return `${v.slice(0, 8)}…`; // not secret, only long
  if (Array.isArray(v)) return v.map((x) => hide(x, '', asked));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([key, x]) => [key, hide(x, key, asked)]));
  return v;
};
const shown = (v, asked) => JSON.stringify(hide(v, '', asked), null, 2);

const names = {
  'GET /v1/session': () => 'Who is signed in?',
  'GET /v1/login/options': () => 'What may the first form show?',
  'POST /v1/login': (c) => `First step: ${short(c.sent?.method)}`,
  'POST /v1/login/step': (c) => `Next step: ${short(c.sent?.method)}`,
  'POST /v1/login/setup': (c) => `Start adding: ${short(c.sent?.method)}`,
  'POST /v1/login/challenge': () => 'Send a code',
  'POST /api/showcase/person': () => 'Create an example person',
};

// What the answer means, and why the browser can't do more than the server allows.
function meaning(c) {
  const a = c.answer ?? {}, error = a.errors?.[0];
  if (!c.status) return 'No answer: the server could not be reached.';
  if (c.tried === 'skip') {
    return c.status === 401
      ? 'You asked for the session with the ticket of the unfinished sign-in. Refused: a ticket is not a session. The server opens one only after the last step, whatever the page does.'
      : `Not the expected refusal: the server answered ${c.status}.`;
  }
  if (c.tried === 'replay') {
    return c.status === 401
      ? 'You sent the last accepted step once more, byte for byte, with its valid signature. Refused: its ticket was used up the moment the step was accepted.'
      : `Not the expected refusal: the server answered ${c.status}.`;
  }
  if (error) {
    const wait = error.meta?.retry_after ? ` The server makes this browser wait ${error.meta.retry_after} s before the next try.` : '';
    const same = error.code === 'LOGIN-INVALID' ? ' The answer is the same for a wrong password and for an address without an account.' : '';
    const open = c.sent?.ticket && error.code !== 'LOGIN-EXPIRED' ? ' The sign-in stays where it was: the same step is still asked.' : '';
    if (c.url === '/v1/session') return 'Nobody is signed in.';
    return `Refused: ${error.title}.${same}${open}${wait}`;
  }
  if (c.url === '/v1/session') return 'Somebody is signed in. The browser sent the cookie by itself, and the server found the session.';
  if (c.url === '/v1/login/options') return `The config allows to start with: ${a.first_steps.map(short).join(', ')}.`;
  if (c.url === '/api/showcase/person') return 'Only in this showcase: the server made an account with a random password.';
  if (a.session_id) {
    return `Every step is proven, so the server opened a session. It lives in a cookie that scripts can't read: this answer holds no token.${
      a.recovery_codes ? ` It also made ${a.recovery_codes.length} recovery codes. They are shown once.` : ''}`;
  }
  if (a.otpauth_url) return 'The server made the key for the authenticator. The sign-in stays open until a code made with this key arrives.';
  if (a.ticket) {
    const what = a.next.action === 'setup' ? 'something new to be set up' : 'one more proof';
    return `Not signed in yet. The server asks for ${what}: ${a.next.methods.map(short).join(' or ')}. What is still missing is kept on the server. `
      + `The browser only holds a ticket for ${Math.round(a.expires_in / 60)} minutes, and a ticket is not a session.`;
  }
  if ('sent' in a) return a.sent ? 'A code is on its way. An example address can\'t receive it.' : `Too early for another code: wait ${a.resend_after} s.`;
  return 'Done.';
}

function note(c) {
  const key = `${c.method} ${c.url}`;
  const nobody = key === 'GET /v1/session' && c.status === 401 && !c.tried; // an answer, not a failure
  const bad = !nobody && !(c.status >= 200 && c.status < 300);
  const name = c.tried === 'skip' ? 'You tried: skip this step' : c.tried === 'replay' ? 'You tried: the old ticket again' : names[key]?.(c) ?? key;
  const io = (label, lines) => h('div', { class: 'call__part' }, h('h4', {}, label), h('pre', {}, h('code', {}, lines)));
  const headers = hide(c.headers);
  const item = h('li', { class: `call ${bad ? 'call--bad' : ''} ${nobody ? 'call--calm' : ''} ${c.tried ? 'call--tried' : ''}` },
    h('div', { class: 'call__head' },
      h('span', { class: 'call__n' }, String(++count)),
      h('span', { class: 'call__name' }, h('h3', {}, name), h('code', { class: 'code' }, key)),
      h('span', { class: `badge badge--plain ${bad ? 'badge--bad' : nobody ? '' : 'badge--ok'}` }, c.status ? String(c.status) : 'no answer'),
      h('span', { class: 'call__ms' }, `${c.ms} ms`)),
    h('p', { class: 'call__means' }, icon(bad ? 'stop' : nobody ? 'person' : 'check'), h('span', {}, meaning(c))),
    h('details', { open: c.method === 'POST' || !!c.tried },
      h('summary', {}, 'Sent and answered', icon('next')),
      h('div', { class: 'call__io' },
        io('Sent', [Object.entries(headers).filter(([k]) => k !== 'Content-Type').map(([k, v]) => `${k}: ${v}\n`).join(''), c.sent ? shown(c.sent, true) : 'Nothing: no body.'].join('')),
        io('Answered', c.answer ? shown(c.answer) : c.status ? 'Nothing: no body.' : 'No answer.'))));
  // The answer to a try belongs where the button is: the call itself may be far below.
  verdict = c.tried ? `${c.status ? `The server answered ${c.status}` : 'No answer'}. ${meaning(c)}` : '';
  $('calls').append(item);
  $('heard').textContent = `Call ${count}: ${name}. ${c.status ? `Answer ${c.status}` : 'No answer'}. ${meaning(c)}`;
  $('pane').scrollTop = item.offsetTop - 8; // only the pane moves, never the form
}

// --- the session ---

let ends;
function session(s) {
  const until = new Date(s.expires_at), left = h('span', { class: 'session__left' });
  const row = (k, ...v) => h('div', {}, h('dt', {}, k), h('dd', {}, v));
  const visible = /__Host-shinkai/.test(document.cookie);
  $('session-facts').replaceChildren(
    row('Steps proven', s.methods.map((m) => h('span', { class: 'badge badge--ok' }, icon('check'), short(m)))),
    row('Assurance level', h('span', {}, h('strong', {}, `Level ${s.aal}. `),
      s.aal >= 2 ? 'A password and a second step were both proven. Pages that ask for level 2 let this session in.'
        : 'One kind of proof. Pages that ask for level 2 refuse this session.')),
    row('Ends', h('span', {}, `${timeOf(until)}, in `, left, '. This version can\'t renew a session or sign out: it ends by itself.')),
    row('Key of this browser', 'It signed every call of this sign-in (the header Device-Signature). The browser made the key and can\'t hand it out, not even to this page.'),
    row('Cookie', visible ? 'Unexpected: this page can read the session cookie.'
      : 'The session is in a cookie marked HttpOnly. This page just looked into document.cookie: no Shinkai cookie in it.'));
  $('session').hidden = false;
  clearInterval(ends);
  const tick = () => {
    const s = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    left.textContent = `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
    if (!s) { clearInterval(ends); $('session').hidden = true; }
  };
  ends = setInterval(tick, 1000);
  tick();
}

// --- the example person, the example phone, and the two ways to break it ---

function props() {
  $('person-text').textContent = person ? `${person.email}, filled in below.`
    : 'A made-up address with a random password, on this server.';
  $('person').textContent = person ? 'Create another person' : 'Create an example person';
  $('again').hidden = !(person && view === 'home'); // the later sign-in: a code or a recovery code, no set-up
  $('phone-live').hidden = !phone;
  const recovery = saved.length > 0 && view === 'recovery_code';
  $('phone-text').textContent = phone ? 'Only for this example. Its key stays in the memory of this page.'
    : 'It plays the phone, only for this example. It has no key yet: the server gives one when it asks to add an authenticator.';
  $('phone-type').hidden = view !== 'setup' && view !== 'mfa_authenticator';
  $('phone-now').hidden = recovery; // the phone is "lost": its saved codes stand in
  $('codes-type').hidden = !recovery;
  $('codes-type').textContent = `Type a recovery code (${saved.length} left)`;
  $('skip').hidden = !ticket;
  $('break').classList.toggle('break--armed', !!(ticket || used));
  $('replay').hidden = !used;
  $('break-text').textContent = verdict || (ticket && used ? 'A sign-in is running, and one ticket is already used up. Both should be worth nothing.'
    : ticket ? 'A sign-in is running: the browser holds a ticket. Ask for the session now, before the last step.'
      : used ? 'The sign-in is finished and its ticket is used up. Send that step once more.'
        : 'Start a sign-in first. Then you can try to get in without finishing it.');
}

const ui = signIn($('signin'), { heading: 'h2', app: async () => (await config).service_name, onView(is) { view = is; if (is === 'start') ticket = ''; props(); } });

async function press(button, working, job) {
  const label = button.textContent;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = working;
  try { await job(); } catch { /* the call is in the list with its answer */ }
  button.disabled = false;
  button.removeAttribute('aria-busy');
  button.textContent = label;
  props();
}

$('person').addEventListener('click', () => !ui.stay() && press($('person'), 'Creating…', async () => {
  $('person-msg').hidden = true;
  const res = await fetch('/api/showcase/person', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', cache: 'no-store' });
  const answer = await res.json();
  if (!res.ok) {
    $('person-msg').replaceChildren(icon('alert'), h('span', {}, `${answer.errors?.[0]?.title ?? 'The server could not make a person'}.`));
    $('person-msg').hidden = false;
    return;
  }
  person = answer;
  phone = '';
  saved = [];
  await ui.boot(false); // also for somebody who is signed in: a new sign-in is allowed at any time
  ui.fill(person.email, person.password);
}));

$('again').addEventListener('click', () => press($('again'), 'One moment…', async () => {
  await ui.boot(false);
  ui.fill(person.email, person.password);
}));

$('skip').addEventListener('click', () => press($('skip'), 'Asking…', () => traced('/v1/session',
  { headers: { Authorization: `Bearer ${ticket}` }, credentials: 'omit', cache: 'no-store' }, 'skip')));
$('replay').addEventListener('click', () => press($('replay'), 'Sending…', () => traced(used.url, used.init, 'replay')));

// The phone: the current code from the set-up key (RFC 6238), computed here.
async function code(address, now = Date.now()) {
  const q = new URL(address).searchParams;
  const bits = [...q.get('secret').replace(/=+$/, '')].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const period = Number(q.get('period') ?? 30), digits = Number(q.get('digits') ?? 6);
  const hash = { SHA1: 'SHA-1', SHA256: 'SHA-256', SHA512: 'SHA-512' }[q.get('algorithm') ?? 'SHA1'];
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(bits.match(/.{8}/g), (b) => parseInt(b, 2)), { name: 'HMAC', hash }, false, ['sign']);
  const counter = new DataView(new ArrayBuffer(8));
  counter.setBigUint64(0, BigInt(Math.floor(now / 1000 / period)));
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counter));
  const at = mac.at(-1) & 15;
  const number = ((mac[at] & 127) * 2 ** 24 + (mac[at + 1] << 16) + (mac[at + 2] << 8) + mac[at + 3]) % 10 ** digits;
  return { code: String(number).padStart(digits, '0'), left: period - (Math.floor(now / 1000) % period) };
}
let current = '';
setInterval(async () => {
  if (!phone) return;
  const now = await code(phone);
  current = now.code;
  $('phone-code').textContent = now.code.replace(/(?=(...)+$)(?!^)/g, ' ');
  $('phone-left').textContent = `new code in ${now.left} s`;
}, 500);
$('phone-type').addEventListener('click', () => ui.type(current));
$('codes-type').addEventListener('click', () => ui.type(saved[0]));

// --- the config ---

const config = about();
config.then((a) => {
  const starts = a.options.map((o) => o.steps[0]);
  const text = !starts.includes('identifier_password')
    ? 'This config has no sign-in with a password, so an example person can\'t get in. Use an account of your own.'
    : a.options.some((o) => o.steps.includes('email_otp') || o.steps.includes('phone_otp'))
      ? 'This config also offers a code by email or message. That can\'t work here: an example address receives nothing. Use the password.'
      : '';
  if (text) $('person').closest('.props').append(h('p', { class: 'msg' }, icon('alert'), h('span', {}, text)));
  $('log-title').after(h('p', { class: 'sc-note' }, `This server is set to: ${a.options.map(inWords).join('; or ')}.`));
  // ponytail: asks every 5 s while the page is visible; let the server push if many people keep it open
  setInterval(async () => {
    if (document.hidden || !$('changed').hidden) return;
    if ((await about().catch(() => a)).version !== a.version) $('changed').hidden = false;
  }, 5000);
});
$('restart').addEventListener('click', () => location.reload());

props();
ui.boot().then(() => $('person').focus()); // the first action, not the form: Tab then goes on into it
