// The sign-in page. It follows whatever the server asks for next, so a changed config needs no new code here.
// Copy it with shinkai.js (the login itself), qrcode.js, theme.css and pages.css.
//
//   import { signIn } from './signin.js';
//   signIn(document.querySelector('main'), { app: 'Your app' }).boot();
import { Login, ShinkaiError } from './shinkai.js';
import qrcode from './qrcode.js';

// --- small helpers: elements without HTML from strings ---

const SVG = 'http://www.w3.org/2000/svg';

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
  return el;
}

const svg = (viewBox, cls, ...shapes) => {
  const el = document.createElementNS(SVG, 'svg');
  el.setAttribute('viewBox', viewBox);
  el.setAttribute('class', cls);
  el.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of shapes) {
    const s = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
    el.append(s);
  }
  return el;
};

const circle = 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 0 0 0-17';
const icons = {
  alert: `${circle}M12 8v4.5M12 16v.01`,
  clock: `${circle}M12 7.5V12l3 2`,
  check: 'M5 12.5l4.5 4.5L19 7.5',
  next: 'M9.5 6l6 6l-6 6',
  copy: 'M11.5 9h6a2.5 2.5 0 0 1 2.5 2.5v6a2.5 2.5 0 0 1-2.5 2.5h-6A2.5 2.5 0 0 1 9 17.5v-6A2.5 2.5 0 0 1 11.5 9M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15',
  download: 'M12 4v11m0 0l-4-4m4 4l4-4M5 19.5h14',
  phone: 'M9.5 3h5A2.5 2.5 0 0 1 17 5.5v13a2.5 2.5 0 0 1-2.5 2.5h-5A2.5 2.5 0 0 1 7 18.5v-13A2.5 2.5 0 0 1 9.5 3M11 17.5h2',
  lock: 'M7 10.5h10a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 18v-6A1.5 1.5 0 0 1 7 10.5M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5',
  mail: 'M4 6.5h16v11H4zM4.5 7l7.5 6l7.5-6',
  message: 'M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1',
  pin: 'M7 7v.01M12 7v.01M17 7v.01M7 12v.01M12 12v.01M17 12v.01M7 17v.01M12 17v.01M17 17v.01',
  ring: `${circle}M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7M6 6l3.5 3.5M14.5 14.5L18 18M18 6l-3.5 3.5M9.5 14.5L6 18`,
  again: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4v3.5H16',
  person: 'M12 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8M4.5 20a7.5 7.5 0 0 1 15 0',
  stop: `${circle}M6 6l12 12`,
};
export const icon = (name) => svg('0 0 24 24', 'icon', ['path', { d: icons[name] }]);

// The Shinkai mark: two blades around a core.
export const mark = () => svg('0 0 256 256', 'mark',
  ['path', { class: 'mark__blades', d: 'M243.0 81.5Q203.0 50.3 169.5 34.8A102 102 0 0 0 32.2 162.9L62.4 134.9A66 66 0 0 1 159.0 69.7Q191.0 85.5 243.0 81.5ZM13.0 174.5Q53.0 205.7 86.5 221.2A102 102 0 0 0 223.8 93.1L193.6 121.1A66 66 0 0 1 97.0 186.3Q65.0 170.5 13.0 174.5Z' }],
  ['circle', { class: 'mark__core', cx: 128, cy: 128, r: 30 }]);

// The address holds the secret, so the picture is made here and nowhere else.
function qr(url) {
  const code = qrcode(0, 'M');
  code.addData(url);
  code.make();
  const n = code.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (code.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return svg(`0 0 ${n} ${n}`, '', ['path', { d }]);
}

const clockTime = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
export const span = (s) => (s < 60 ? `${s} s` : s < 3600 ? `${Math.ceil(s / 60)} min` : `${Math.floor(s / 3600)} h${s % 3600 < 60 ? '' : ` ${Math.floor((s % 3600) / 60)} min`}`);
export const timeOf = (date) => date.toLocaleString([], date.toDateString() === new Date().toDateString()
  ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// --- words ---

export const ways = {
  identifier_password: { use: 'Use a password', short: 'password', icon: 'lock' },
  email_otp: { use: 'Get a code by email', short: 'code by email', icon: 'mail' },
  phone_otp: { use: 'Get a code by message', short: 'code by message', icon: 'message' },
  pin: { use: 'Type your PIN', short: 'PIN', icon: 'pin' },
  mfa_authenticator: { use: 'Use your authenticator app', short: 'authenticator app', icon: 'phone' },
  recovery_code: { use: 'Use a recovery code', short: 'recovery code', icon: 'ring' },
};
const way = (m) => ways[m] ?? { use: m, short: m, icon: 'next' };

const problems = {
  'LOGIN-INVALID': 'Email or password is wrong.',
  'LOGIN-CODE-INVALID': 'This code is wrong or too old.',
  'MFA-INVALID': 'This code is wrong or too old. Wait for the next one in your app.',
  'PIN-INVALID': 'This PIN is wrong.',
  'PIN-VALIDATION': 'This PIN is too easy to guess. Choose another one.',
  'LOGIN-EXPIRED': 'This sign-in took too long. Start again.',
  'PIN-LOCKED': 'Too many wrong PINs. Start again.',
  'MFA-LOCKED': 'Too many wrong codes. Start again with your password.',
};
// A wait says what is paused: a person who typed the right password is not told about wrong tries.
const waits = {
  'LOGIN-RATE-LIMITED': 'Too many sign-ins in a short time. The button shows when the next one works.',
  'MFA-INVALID': 'This code is wrong. The button shows when you can try the next one.',
  'MFA-RATE-LIMITED': 'Too many wrong codes. Codes from the app are paused: the button shows for how long.',
  'PIN-INVALID': 'This PIN is wrong. The button shows when you can try again.',
};

// --- the page ---

let made = 0; // more than one on a page (the gallery): each gets its own ids

// signIn draws the sign-in into root and returns its controls. Options:
//   login  the Login of shinkai.js, or something with the same five calls
//   app    the name of your app, or a function that finds it
//   me     optional: async () => ({ operator, email }) for the signed-in page
//   page   true if this is the whole page: it then sets the title of the tab
//   focus  false: never take the focus; clock: the time source of the countdowns; heading: 'h2' inside another page
//   options  instead of asking the server what the first form may show; onView(name) after every change
export function signIn(root, opts = {}) {
  const { login = new Login(), clock = Date.now, focus = true } = opts;
  const n = made++;
  const id = (name) => (n ? `si${n}-${name}` : name);

  let app = '';
  let options = { first_steps: [], identifiers: [], phone_channels: [] };
  let first;         // the way of the first form
  let state = null;  // the last answer of the server
  let email = '';    // only here: gone after a reload
  let proven = 0;    // steps the server has accepted. How many will follow, only the server knows.
  let fields = [];   // what is on the form now; errors go to the last one
  let act = null;    // what the main button does
  let views = 0;
  let busy = false;
  let cleanup = [];
  let unsaved = null; // while recovery codes are shown: () => true until the box is ticked

  const tile = h('span', { class: 'app__tile', 'aria-hidden': 'true' });
  const name = h('span');
  const steps = h('p', { class: 'steps' });
  const title = h(opts.heading ?? 'h1', { class: 'si__title', id: id('title'), tabindex: '-1' });
  const sub = h('p', { class: 'si__sub' });
  const body = h('div', { class: 'si__body' });
  const main = h('button', { class: 'btn btn--primary btn--block si__main' });
  const alt = h('div', { class: 'si__alt' });
  const said = h('p', { class: 'visually-hidden', role: 'status' });
  const form = h('form', { class: 'si__form', novalidate: '', onsubmit: (e) => { e.preventDefault(); if (!busy && !main.disabled) act?.(); } }, body, main, alt);
  root.classList.add('si');
  root.replaceChildren(
    h('section', { class: 'si__panel', 'aria-labelledby': title.id },
      h('div', { class: 'panel__top' }, h('div', { class: 'app' }, tile, name), steps),
      h('div', { class: 'si__head' }, title, sub), form, said),
    h('p', { class: 'si__quiet' }, 'Sign-in by Shinkai, an open-source login engine. ',
      h('a', { href: 'https://github.com/moeghifar/shinkai' }, 'Read the docs')));

  function setApp(text) {
    app = text;
    name.textContent = app;
    tile.replaceChildren(app.startsWith('Shinkai') ? mark() : app.trim().charAt(0).toUpperCase());
    tile.classList.toggle('si__tile--mark', app.startsWith('Shinkai'));
  }
  if (typeof opts.app === 'string') setApp(opts.app);

  // Counts down without drifting. tick gets the seconds left; done runs once at the end.
  function countdown(seconds, tick, done) {
    const until = clock() + seconds * 1000;
    const step = () => {
      const left = Math.ceil((until - clock()) / 1000);
      if (left > 0) return tick(left);
      clearInterval(timer);
      done?.();
    };
    const timer = setInterval(step, 500);
    cleanup.push(() => clearInterval(timer));
    step();
  }

  function view({ is, heading, text, rows = [], button, links = [], submit, done = false }) {
    for (const stop of cleanup) stop();
    cleanup = [];
    views++;
    root.dataset.view = is;
    title.textContent = heading;
    if (opts.page) document.title = app ? `${heading} · ${app}` : heading;
    sub.replaceChildren(...[text ?? []].flat());
    rows = rows.filter(Boolean);
    fields = rows.filter((r) => r.input);
    body.replaceChildren(...rows.map((r) => r.el ?? r));
    main.hidden = !button;
    main.disabled = false;
    main.textContent = button ?? '';
    alt.replaceChildren(...links);
    act = submit;
    if (done) steps.replaceChildren(h('span', { class: 'badge badge--ok' }, icon('check'), 'Signed in'));
    else if (is === 'loading' || is === 'offline') steps.replaceChildren();
    else {
      steps.replaceChildren(`Step ${proven + 1}`); // no bar: only the server knows how many follow
    }
    if (focus) (fields.find((f) => !f.input.value && f.input.type !== 'checkbox')?.input ?? title).focus();
    opts.onView?.(is);
  }

  function field(key, label, attrs = {}, hint) {
    const input = h('input', { id: id(key), name: key, ...attrs, class: `input ${attrs.class ?? ''}` });
    const msg = h('p', { class: 'msg msg--error', id: id(`${key}-msg`), role: 'alert', hidden: true });
    const help = hint && h('p', { class: 'msg', id: id(`${key}-hint`) }, hint);
    if (help) input.setAttribute('aria-describedby', help.id);
    const what = label.toLowerCase();
    const show = attrs.type === 'password' && h('button', {
      type: 'button', class: 'input-wrap__btn', 'aria-label': `Show ${what}`,
      onclick() {
        const hidden = input.type === 'password';
        input.type = hidden ? 'text' : 'password';
        show.textContent = hidden ? 'Hide' : 'Show';
        show.setAttribute('aria-label', `${hidden ? 'Hide' : 'Show'} ${what}`);
      },
    }, 'Show');
    const f = { input, msg, help, secret: !!show || key === 'typed' };
    input.addEventListener('input', () => calm(f));
    f.el = h('div', { class: 'field' }, h('label', { for: input.id }, label), show ? h('span', { class: 'input-wrap' }, input, show) : input, help, msg);
    return f;
  }

  // An error belongs next to its field, and the focus goes back there.
  // wrong false: the field is not marked as wrong, only the message stands there.
  function complain(text, f = fields.at(-1), wrong = true) {
    if (!f) { // a form without fields
      f = { msg: h('p', { class: 'msg msg--error', role: 'alert' }) };
      body.append(f.msg);
    }
    f.msg.replaceChildren(icon('alert'), h('span', {}, text));
    f.msg.hidden = false;
    if (!f.input) return;
    if (wrong) f.input.setAttribute('aria-invalid', 'true');
    f.input.setAttribute('aria-describedby', [f.help?.id, f.msg.id].filter(Boolean).join(' '));
    if (focus) f.input.focus();
  }
  function calm(f) {
    if (f.msg.hidden) return;
    f.msg.hidden = true;
    f.input.removeAttribute('aria-invalid');
    if (f.help) f.input.setAttribute('aria-describedby', f.help.id); else f.input.removeAttribute('aria-describedby');
  }

  // Every call goes through here: one at a time, the pressed button says what happens, one place for errors.
  async function run(job, button = main, working = 'One moment…') {
    if (busy) return;
    busy = true;
    fields.forEach(calm);
    const before = views, kids = [...button.childNodes];
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = working;
    let error;
    try { await job(); } catch (e) { error = e; }
    busy = false;
    button.removeAttribute('aria-busy');
    if (before === views && button.textContent === working) { // the same form is still there
      button.disabled = false;
      button.replaceChildren(...kids);
    }
    if (error) fail(error);
  }

  function fail(e) {
    for (const f of fields) if (f.secret) f.input.value = '';
    if (!(e instanceof ShinkaiError)) return complain('No connection to the server. Check your network, then try again.');
    if (e.code === 'LOGIN-EXPIRED' || e.code === 'PIN-LOCKED' || e.code === 'MFA-LOCKED') begin(first);
    if (!e.retryAfter) return complain(problems[e.code] ?? `${e.message}.`);
    complain([waits[e.code] ?? 'Too many tries. Sign-in is paused: the button shows for how long.',
      h('span', { class: 'visually-hidden' }, ` About ${span(e.retryAfter)}.`)], undefined, e.code !== 'LOGIN-RATE-LIMITED');
    const label = main.textContent;
    main.disabled = true;
    countdown(e.retryAfter, (left) => main.replaceChildren(icon('clock'), `Try again in ${clockTime(left)}`), () => {
      main.disabled = false;
      main.textContent = label;
      fields.forEach(calm);
      if (focus) fields.at(-1)?.input.focus();
    });
  }

  const link = (text, onclick) => h('button', { type: 'button', class: 'si__link', onclick }, text);
  const who = () => [h('strong', {}, email), link('Not you?', () => { if (!busy) { email = ''; begin(first); } })];
  const channel = (m) => (m === 'phone_otp' ? options.phone_channels[0] ?? 'sms' : undefined);

  // --- the first form ---

  function begin(with_ = options.first_steps[0]) {
    first = with_;
    state = null;
    proven = 0;
    const password = first === 'identifier_password', phone = first === 'phone_otp';
    const kinds = { email: 'Email', username: 'Username', phone: 'Phone number' };
    const label = phone ? 'Phone number' : options.identifiers.filter((i) => i !== 'phone').map((i) => kinds[i] ?? i).join(' or ') || 'Email';
    const identifier = field('identifier', label, {
      type: phone ? 'tel' : 'text', inputmode: phone ? 'tel' : 'email', autocomplete: 'username', autocapitalize: 'none',
      spellcheck: 0, maxlength: 254, value: email, placeholder: label === 'Email' ? 'you@example.com' : '',
    });
    const secret = password && field('password', 'Password', { type: 'password', autocomplete: 'current-password', maxlength: 256 });
    view({
      is: 'start', heading: 'Sign in', text: `to ${app}`,
      rows: [identifier, secret].filter(Boolean),
      button: password ? 'Sign in' : 'Send me a code',
      links: options.first_steps.filter((o) => o !== first).map((o) => link(`${way(o).use} instead`, () => { if (!busy) { email = identifier.input.value.trim(); begin(o); } })),
      submit() {
        email = identifier.input.value.trim();
        if (!email) return complain(`Type your ${label.toLowerCase()}.`, identifier);
        if (password && !secret.input.value) return complain('Type your password.', secret);
        const sent = { identifier: email };
        if (password) sent.password = secret.input.value;
        if (phone) sent.channel = channel(first);
        run(async () => follow(await login.start(first, sent), password ? 1 : 0), main, password ? 'Signing in…' : 'Sending…');
      },
    });
  }

  // --- everything after it ---

  async function follow(next, accepted = 1) {
    state = next;
    proven += accepted;
    if (state.done) return state.recoveryCodes?.length ? codes(state.recoveryCodes) : home();
    // An authenticator is the usual second step; its recovery code stays one link away.
    if (state.methods.length > 1 && !(state.action === 'verify' && state.methods.includes('mfa_authenticator'))) return choose();
    return ask(state.methods.includes('mfa_authenticator') ? 'mfa_authenticator' : state.methods[0]);
  }

  function choose() {
    view({
      is: 'choose', heading: 'Choose a way', text: who(),
      rows: [h('div', { class: 'si__ways' }, state.methods.map((m) => h('button', {
        type: 'button', class: 'btn btn--block', onclick: (e) => run(() => ask(m), e.currentTarget),
      }, icon(way(m).icon), h('span', {}, way(m).use), icon('next'))))],
    });
  }

  async function ask(m) {
    const fresh = state.action === 'setup';
    const pin = m === 'pin', byMessage = m === 'email_otp' || m === 'phone_otp', recovery = m === 'recovery_code';
    const adding = fresh && m === 'mfa_authenticator' && await login.setup(m);
    if (byMessage && state.sent === undefined) {
      const answer = await login.sendCode(m, channel(m));
      state.sent = answer.sent;
      state.resendAfter = answer.resend_after;
    }

    const typed = pin
      ? field('typed', fresh ? 'New PIN' : 'PIN', { type: 'password', inputmode: 'numeric', autocomplete: 'off' },
        fresh && 'You will need it at every sign-in. Avoid birthdays and rows such as 123456.')
      : recovery
        ? field('typed', 'Recovery code', { autocomplete: 'off', autocapitalize: 'none', spellcheck: 0 }, 'Each code works once.')
        : field('typed', 'Code', { class: 'input--code', inputmode: 'numeric', autocomplete: 'one-time-code' },
          byMessage ? `We sent a code to your ${m === 'email_otp' ? 'email' : 'phone'}, if it has an account here.`
            : adding ? 'Type the code the app shows.' : 'Open your authenticator app and type the code it shows.');

    const again = byMessage && link('', () => run(async () => {
      wait((await login.sendCode(m, channel(m))).resend_after);
      said.textContent = 'A new code is on its way.';
    }, again, 'Sending…'));
    const wait = (seconds = 0) => {
      again.disabled = true;
      countdown(seconds, (left) => { again.textContent = `Send the code again in ${clockTime(left)}`; },
        () => { again.disabled = false; again.textContent = 'Send the code again'; });
    };
    const others = state.methods.filter((o) => o !== m).map((o) => link(`${way(o).use} instead`, (e) => run(() => ask(o), e.currentTarget)));

    if (adding) {
      typed.el = h('div', { class: 'si__setup' },
        h('a', { class: 'btn si__open', href: adding.otpauth_url }, icon('phone'), 'Open authenticator app'),
        h('div', { class: 'si__key' },
          h('span', { class: 'label', id: id('key-label') }, h('span', { class: 'si__wide' }, 'Or type this key'), h('span', { class: 'si__narrow' }, 'Key')),
          h('code', { class: 'key__value', 'aria-labelledby': id('key-label') }, adding.secret.match(/.{1,4}/g).join(' ')),
          copy('Copy key', adding.secret)),
        h('figure', { class: 'si__qr' },
          h('div', { class: 'qr__code', role: 'img', 'aria-label': 'QR code for your authenticator app' }, qr(adding.otpauth_url)),
          h('figcaption', {}, h('span', { class: 'si__wide' }, 'Scan with your authenticator app'),
            h('span', { class: 'si__narrow' }, 'Setting up on another device? Scan this with its authenticator app.'))),
        typed.el);
    }
    view({
      is: adding ? 'setup' : m, text: who(), rows: [typed], links: [again, ...others].filter(Boolean), button: 'Continue',
      heading: adding ? 'Add an authenticator app' : pin ? (fresh ? 'Choose a PIN' : 'Type your PIN') : recovery ? 'Use a recovery code' : 'Type the code',
      submit() {
        const value = recovery ? typed.input.value.trim() : typed.input.value.replaceAll(/\s/g, '');
        if (!value) return complain(`Type the ${typed.input.labels[0].textContent.toLowerCase()}.`, typed);
        run(async () => follow(await login.step(m, value)), main, 'Checking…');
      },
    });
    if (again) wait(state.resendAfter);
  }

  function copy(label, text) {
    const button = h('button', {
      type: 'button', class: 'btn btn--compact',
      async onclick() {
        try {
          await navigator.clipboard.writeText(text);
          button.replaceChildren(icon('check'), 'Copied');
          said.textContent = 'Copied';
          const back = setTimeout(() => button.replaceChildren(icon('copy'), label), 2000);
          cleanup.push(() => clearTimeout(back));
        } catch {
          said.textContent = 'This browser did not allow copying. Select the text and copy it yourself.';
        }
      },
    }, icon('copy'), label);
    return button;
  }

  // --- signed in ---

  function codes(list) {
    const text = `Recovery codes for ${email || 'your account'} at ${app}\nEach code signs you in once.\n\n${list.join('\n')}\n`;
    const file = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const saved = { input: h('input', { type: 'checkbox', id: id('saved') }), msg: h('p', { class: 'msg msg--error', id: id('saved-msg'), role: 'alert', hidden: true }) };
    saved.input.addEventListener('change', () => calm(saved));
    saved.el = h('div', { class: 'si__saved' }, h('label', { class: 'check', for: saved.input.id }, saved.input, h('span', {}, 'I have saved these codes')), saved.msg);
    view({
      is: 'codes', heading: 'Save your recovery codes', done: true,
      text: 'Each code signs you in once if you lose your phone. They are shown only now.',
      rows: [h('ol', { class: 'si__codes' }, list.map((c) => h('li', {}, c))),
        h('div', { class: 'si__pair' }, copy('Copy', list.join('\n')),
          h('a', { class: 'btn btn--compact', href: file, download: `${app} recovery codes.txt` }, icon('download'), 'Download')),
        saved],
      button: 'Continue',
      submit: () => (saved.input.checked ? run(home) : complain('Save the codes first, then tick the box.', saved)),
    });
    // The codes can't be shown a second time, so leaving the page before the tick asks first. Not in a gallery (focus: false).
    const ask = (event) => { if (unsaved?.()) event.preventDefault(); };
    if (focus) {
      unsaved = () => !saved.input.checked;
      addEventListener('beforeunload', ask);
    }
    cleanup.push(() => { URL.revokeObjectURL(file); removeEventListener('beforeunload', ask); unsaved = null; });
  }

  // Scripts can't read the cookies, so the server says who is signed in. False: nobody.
  async function home() {
    const session = await login.session();
    if (!session) {
      if (state?.done) complain('Your browser did not keep the sign-in. Allow cookies for this page, and open it with https or as localhost.');
      return false;
    }
    const me = await opts.me?.().catch(() => null);
    const until = new Date(session.expires_at), left = h('span', { class: 'si__left' });
    const fact = (k, ...v) => h('div', {}, h('dt', {}, k), h('dd', {}, v));
    const soon = state?.mfaSetup;
    view({
      is: 'home', heading: 'You are signed in', text: `to ${app}`, done: true,
      rows: [h('dl', { class: 'rows si__facts' },
        fact('Who', email || me?.email || h('span', { title: session.account_id }, `Account ${session.account_id.slice(0, 8)}…`)),
        fact('How', session.methods.map((m) => way(m).short).join(', then ')),
        fact('Until', timeOf(until), left)),
      soon && h('p', { class: 'msg' }, icon('alert'), h('span', {}, `Soon you will need an authenticator app here: ${soon.logins_left} more sign-ins work without one, until ${timeOf(new Date(soon.until))}.`)),
      h('p', { class: 'msg' }, icon('clock'), h('span', {}, `This version has no sign-out yet. The sign-in ends by itself at ${timeOf(until)}.`))],
      links: me?.operator ? [h('a', { class: 'btn btn--primary btn--block', href: '/' }, 'Open the console')] : [],
    });
    countdown(Math.max(1, Math.ceil((until - clock()) / 1000)), (s) => { left.textContent = `${span(s)} left`; }, () => boot());
    return true;
  }

  // check false: don't look for a session first (somebody signed in wants to sign in again)
  async function boot(check = true) {
    view({ is: 'loading', heading: 'Sign in', rows: [h('p', { class: 'msg si__late' }, 'Asking the server…')] });
    try {
      if (!app) setApp(await opts.app?.() ?? 'Shinkai');
      if (check && await home()) return;
      options = await (opts.options ?? (async () => {
        const res = await fetch('/v1/login/options', { cache: 'no-store' });
        if (!res.ok) throw new ShinkaiError(res.status);
        return res.json();
      }))();
      begin();
    } catch {
      view({
        is: 'offline', heading: 'No connection', button: 'Try again', submit: () => boot(check),
        rows: [h('p', {}, 'The sign-in server did not answer. Check your network, then try again.')],
      });
    }
  }

  return {
    boot, begin, follow, fail, home,
    // True if recovery codes are shown, not yet saved, and the person chose to stay with them. Ask before replacing the form.
    stay: () => Boolean(unsaved?.()) && !confirm('These recovery codes are shown only now. Leave without saving them?'),
    // For a page around it, such as the example session and the gallery:
    use(known) { options = { ...options, ...known }; return this; },
    fill(identifier, password) { // what was made elsewhere goes into the form
      email = identifier;
      begin(first);
      const secret = fields.find((f) => f.input.name === 'password');
      if (secret) secret.input.value = password;
      if (focus) main.focus();
    },
    type(value) {
      const typed = fields.find((f) => f.input.name === 'typed');
      if (typed) typed.input.value = value;
      if (typed && focus) main.focus();
    },
  };
}

// --- the page /signin ---

const page = document.querySelector('[data-signin]');
if (page) {
  const about = fetch('/api/app', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  signIn(page, {
    page: true,
    app: async () => (await about)?.name,
    me: async () => ((await about)?.part === 'admin' ? fetch('/api/me', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)) : null),
  }).boot();
}
