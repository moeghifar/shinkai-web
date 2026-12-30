// The login pages. They follow whatever the server asks for next, so a changed config needs no new code here.
import { Login, ShinkaiError } from './shinkai.js';
import qrcode from './qrcode.js';

const $ = (id) => document.getElementById(id);
const gate = document.querySelector('.gate');
const login = new Login();

let options = [];       // the login ways that are on
let first = '';         // the way chosen for the first form
let state = null;       // the last answer of the server
let method = '';        // what the person does now
let turns = 0;
let countdown;

const names = {
  identifier_password: 'Use a password', email_otp: 'Get a code by email', phone_otp: 'Get a code by message',
  pin: 'Type your PIN', mfa_authenticator: 'Use your authenticator app', recovery_code: 'Use a recovery code',
};

function show(part, title, hint = '') {
  for (const id of ['start', 'step', 'choose', 'codes', 'home']) $(id).hidden = id !== part;
  $('title').textContent = title;
  $('hint').textContent = hint;
  document.title = title;
  ($(part).querySelector('input:not([hidden])') ?? $('title')).focus();
}

function turn() { gate.style.setProperty('--turns', ++turns); }

const link = (text, act) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.addEventListener('click', act);
  return b;
};

// --- the first form ---

function start(way = options[0]) {
  clearInterval(countdown);
  first = way;
  state = null;
  const password = way === 'identifier_password';
  $('password-field').hidden = !password;
  $('password').disabled = !password;
  $('identifier-label').textContent = way === 'phone_otp' ? 'Phone number' : 'Email';
  $('identifier').type = way === 'phone_otp' ? 'tel' : 'text'; // text: a username may be allowed too
  $('identifier').inputMode = way === 'phone_otp' ? 'tel' : 'email';
  $('start').querySelector('.main').textContent = password ? 'Sign in' : 'Send me a code';
  $('other-ways').replaceChildren(...options.filter((o) => o !== way).map((o) => {
    const b = link(names[o], () => { $('problem').textContent = ''; start(o); });
    b.className = 'link';
    return b;
  }));
  show('start', 'Sign in');
}

// --- everything after it ---

async function follow(next) {
  state = next;
  if (state.done) {
    turn();
    if (state.recoveryCodes?.length) {
      $('code-list').replaceChildren(...state.recoveryCodes.map((c) => Object.assign(document.createElement('li'), { textContent: c })));
      show('codes', 'Save your recovery codes', 'If you lose your phone, each of these signs you in once. They are shown only now: print them or put them into your password manager.');
      return;
    }
    await home();
    return;
  }
  turn();
  if (state.methods.length > 1 && !(state.action === 'verify' && state.methods.includes('mfa_authenticator'))) {
    $('choices').replaceChildren(...state.methods.map((m) => link(names[m] ?? m, () => run(() => ask(m)))));
    show('choose', 'How do you want to continue?');
    return;
  }
  await ask(state.methods.includes('mfa_authenticator') ? 'mfa_authenticator' : state.methods[0]);
}

async function ask(m) {
  method = m;
  const isNew = state.action === 'setup';
  const input = $('typed');
  const pin = m === 'pin', byMessage = m === 'email_otp' || m === 'phone_otp', recovery = m === 'recovery_code';
  input.value = '';
  input.type = pin ? 'password' : 'text';
  input.inputMode = recovery ? 'text' : 'numeric';
  input.autocomplete = pin || recovery ? 'off' : 'one-time-code';
  $('typed-label').textContent = pin ? (isNew ? 'New PIN' : 'PIN') : recovery ? 'Recovery code' : 'Code';
  $('resend').hidden = !byMessage;
  $('qr-block').hidden = true;

  const other = state.methods.find((x) => x !== m);
  $('switch').hidden = !other;
  $('switch').textContent = other ? names[other] ?? other : '';
  $('switch').onclick = () => run(() => ask(other));

  if (byMessage) {
    if (state.sent === undefined) await send(m);
    else wait(state.resendAfter);
    show('step', 'Type the code', m === 'email_otp' ? 'We sent a code to your email, if it has an account here.' : 'We sent a code to your phone, if it has an account here.');
  } else if (isNew && m === 'mfa_authenticator') {
    const { otpauth_url: url, secret } = await login.setup(m);
    draw(url);
    $('secret').textContent = secret;
    $('qr-block').hidden = false;
    show('step', 'Add an authenticator app', 'Scan this with an app such as Aegis, 2FAS or your password manager. Then type the code it shows.');
  } else if (pin) {
    show('step', isNew ? 'Choose a PIN' : 'Type your PIN', isNew ? 'You will need it at every login. Avoid birthdays and rows such as 123456.' : '');
  } else if (recovery) {
    show('step', 'Use a recovery code', 'Each code works once.');
  } else {
    show('step', 'Type the code', 'Open your authenticator app.');
  }
}

async function send(m) {
  const channel = m === 'phone_otp' ? phoneChannel() : undefined;
  const answer = await login.sendCode(m, channel);
  state.sent = answer.sent;
  wait(answer.resend_after);
}

let channels = [];
const phoneChannel = () => channels[0] ?? 'sms';

function wait(seconds = 0) {
  clearInterval(countdown);
  const button = $('resend');
  const until = Date.now() + seconds * 1000;
  const tick = () => {
    const left = Math.ceil((until - Date.now()) / 1000);
    button.disabled = left > 0;
    button.textContent = left > 0 ? `Send the code again in ${left} s` : 'Send the code again';
    if (left <= 0) clearInterval(countdown);
  };
  countdown = setInterval(tick, 1000);
  tick();
}

// The address holds the secret, so the picture is made here and nowhere else.
function draw(url) {
  const qr = qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const n = qr.getModuleCount(), ns = 'http://www.w3.org/2000/svg';
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  const svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  path.setAttribute('d', d);
  svg.append(path);
  $('qr').replaceChildren(svg);
}

// --- signed in ---

// Scripts can't read the cookies, so the server says who is signed in.
async function home() {
  const session = await login.session();
  if (!session) {
    if (state?.done) $('problem').textContent = 'Your browser did not keep the login. Allow cookies for this page, and open it with https or as localhost.';
    return false;
  }
  gate.classList.add('open');
  const until = new Date(session.expires_at);
  const facts = [
    ['Until', until.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })],
    ['Signed in with', session.methods.map((m) => ({ identifier_password: 'password', email_otp: 'code by email', phone_otp: 'code by message', pin: 'PIN', mfa_authenticator: 'authenticator app', recovery_code: 'recovery code' })[m] ?? m).join(', ')],
    ['Account', session.account_id],
  ];
  $('facts').replaceChildren(...facts.flatMap(([k, v]) => [
    Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: v }),
  ]));
  show('home', 'You are signed in');
  setTimeout(() => location.reload(), Math.min(until - Date.now() + 1000, 2 ** 31 - 1));
  const res = await fetch('/api/me', { cache: 'no-store' });
  $('desk-link').hidden = !(res.ok && (await res.json()).operator);
  return true;
}

// --- every action goes through here: one at a time, one place for errors ---

let busy = false;
async function run(act) {
  if (busy) return;
  busy = true;
  const buttons = [...document.querySelectorAll('.main, #switch, #choices button')];
  for (const b of buttons) b.disabled = true;
  $('problem').textContent = '';
  try {
    await act();
  } catch (e) {
    if (!(e instanceof ShinkaiError)) {
      console.error(e);
      $('problem').textContent = 'No connection to the server. Check your network and try again.';
      return;
    }
    if (e.code === 'LOGIN-EXPIRED' || e.code === 'PIN-LOCKED') start(first);
    $('problem').textContent = {
      'LOGIN-INVALID': 'Email or password is wrong.',
      'LOGIN-CODE-INVALID': 'This code is wrong or too old.',
      'MFA-INVALID': 'This code is wrong or too old. Wait for the next one in your app.',
      'PIN-INVALID': 'This PIN is wrong.',
      'PIN-VALIDATION': 'This PIN is too easy to guess. Choose another one.',
      'LOGIN-EXPIRED': 'This login took too long. Start again.',
      'PIN-LOCKED': 'Too many wrong PINs. Start again.',
    }[e.code] ?? `${e.message}.`;
    if (e.retryAfter) $('problem').textContent += ` Wait ${wording(e.retryAfter)}, then try again.`;
    if (!$('step').hidden) setTimeout(() => $('typed').focus());
  } finally {
    busy = false;
    for (const b of buttons) b.disabled = false;
    $('password').value = '';
    $('typed').value = '';
  }
}

const wording = (s) => (s < 90 ? `${s} seconds` : s < 5400 ? `${Math.ceil(s / 60)} minutes` : `${Math.ceil(s / 3600)} hours`);

$('start').addEventListener('submit', (event) => {
  event.preventDefault();
  const fields = { identifier: $('identifier').value.trim() };
  if (first === 'identifier_password') fields.password = $('password').value;
  if (first === 'phone_otp') fields.channel = phoneChannel();
  run(async () => follow(await login.start(first, fields)));
});
$('step').addEventListener('submit', (event) => {
  event.preventDefault();
  const typed = method === 'recovery_code' ? $('typed').value.trim() : $('typed').value.replaceAll(/\s/g, '');
  run(async () => follow(await login.step(method, typed)));
});
$('resend').addEventListener('click', () => run(() => send(method)));
$('restart').addEventListener('click', () => { $('problem').textContent = ''; start(first); });
$('codes-done').addEventListener('click', () => { $('code-list').replaceChildren(); run(home); });

run(async () => {
  if (await home()) return;
  const res = await fetch('/v1/login/options', { cache: 'no-store' });
  if (!res.ok) throw new ShinkaiError(res.status);
  const answer = await res.json();
  options = answer.first_steps;
  channels = answer.phone_channels ?? [];
  start();
});
