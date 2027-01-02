// People: find one person by the full address, see what is true about the account, and help.
import { $, h, fill, icon, notice, call, words, busy, boot, ready } from './admin.js';

let id = '', email = '';
// A first name only if the part before the @ can be one: letters and nothing else. Otherwise "this person".
const first = (name) => /^\p{L}+$/u.test(name.split('@')[0]) ? name.split('@')[0].replace(/^./u, (c) => c.toUpperCase()) : 'this person';
const cap = (text) => text.replace(/^./u, (c) => c.toUpperCase());
const when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const hour = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const date = (d) => when.format(new Date(d)).replace(' at ', ', ');
const badge = (kind, text, iconName) => h('span', { class: `badge badge--${kind}` }, iconName && icon(iconName), text);
const row = (name, ...value) => h('div', {}, h('dt', { text: name }), h('dd', {}, ...value));
const quiet = (text) => h('span', { class: 'quiet-text', text });
const has = (text) => h('span', { class: 'has' }, icon('check'), text); // a fact, not a state: the badge is for what decides the call
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const tries = { identifier_password: 'wrong passwords', pin: 'wrong PINs', mfa_authenticator: 'wrong authenticator codes', recovery_codes: 'wrong recovery codes', email_otp: 'wrong codes', phone_otp: 'wrong codes' };
const forever = (t) => new Date(t).getFullYear() >= 9999;
function until(t) {
  const d = new Date(t);
  return `until ${d.toDateString() === new Date().toDateString() ? hour.format(d) : date(d)}`;
}
const mailStatus = { waiting: ['plain', 'Waiting'], sending: ['plain', 'Sending'], sent: ['ok', 'Delivered', 'check'], failed: ['bad', 'Failed', 'alert'], skipped: ['plain', 'Not sent'] };
const channels = { email: 'Code by email', sms: 'Code by SMS', whatsapp: 'Code by WhatsApp' };

// After an action its result stands where the action was: said = { at: 'block' | action, text }.
function show(p, name, said) {
  id = p.id;
  email = name;
  const who = first(name), Who = cap(who), wrong = tries[p.blocked_by] ?? 'wrong tries';
  $('person-name').textContent = name;
  $('person-avatar').textContent = name[0].toUpperCase();
  fill($('person-badges'), 
    p.blocked_until ? badge('bad', 'Blocked', 'lock') : false,
    p.status !== 'active' ? badge('warn', p.status) : false,
    !p.blocked_until && p.status === 'active' ? badge('ok', 'Can sign in', 'check') : false);

  const unlock = (cls, label, iconName) => h('button', { class: `btn ${cls}`, type: 'button', 'data-action': 'unlock', onclick: act }, iconName && icon(iconName), label);
  fill($('block'), 
    p.blocked_until ? h('div', { class: 'notice notice--bad', role: 'status' }, icon('lock'),
      h('p', {}, h('strong', { text: forever(p.blocked_until) ? `Blocked after ${wrong} until an operator unlocks` : `Blocked ${until(p.blocked_until)} after ${wrong}` }),
        `${Who} can't sign in until then. Unlock only when you are sure it is ${who} on the call.`),
      unlock('btn--primary', 'Unlock now', 'unlock')) : false,
    said?.at === 'block' ? h('div', { class: 'notice notice--ok', role: 'status', tabindex: '-1', id: 'said' }, icon('check'), h('p', { text: said.text })) : false);

  const mail = p.last_code && (mailStatus[p.last_code.status] ?? ['plain', p.last_code.status]);
  fill($('activity'), 
    row('Last login', p.last_login_at ? date(p.last_login_at) : quiet('Never signed in')),
    row('Signed in on', p.sessions ? count(p.sessions, 'device', 'devices') : quiet('No device')),
    row('Added', date(p.created_at)),
    p.last_code ? row('Last code', channels[p.last_code.channel] ?? p.last_code.channel,
      badge(mail[0], `${mail[1]} ${hour.format(new Date(p.last_code.asked_at))}`, mail[2]),
      p.last_code.error ? quiet(`Reason: ${p.last_code.error}`) : false) : false);
  const pips = h('span', { class: 'pips', 'aria-hidden': 'true' },
    Array.from({ length: p.recovery_codes }, (_, i) => h('i', { class: i < p.recovery_codes_left ? '' : 'is-used' })));
  fill($('methods'), 
    row('Password', p.password ? has('Set') : quiet('None')),
    row('Authenticator', ...(p.mfa_since ? [has('Set up'), quiet(date(p.mfa_since).split(',')[0])] : [quiet('Not set up')])),
    p.recovery_codes ? row('Recovery codes', `${p.recovery_codes_left} of ${p.recovery_codes} left`, p.recovery_codes <= 20 && pips) : false,
    p.pin || p.pin_in_use ? row('PIN', p.pin ? has('Set') : quiet('Not set up'), !p.pin_in_use && quiet('The config asks for no PIN')) : false);

  // Only what can do something for this person is offered.
  const action = (name, title, text, button) => h('div', { class: 'action' },
    h('div', { class: 'action__text' }, h('h3', { text: title }),
      said?.at === name ? h('p', { class: 'action__said', role: 'status', tabindex: '-1', id: 'said' }, icon('check'), said.text) : h('p', { text })),
    button);
  const danger = (name, label) => h('button', { class: 'btn btn--danger', type: 'button', 'data-action': name, onclick: act }, icon('warn'), label);
  fill($('actions'), 
    p.blocked_until ? false : action('unlock', 'Not blocked, but still can\'t get in?',
      `After a few quick wrong tries the engine slows down one connection for about a minute. That is not on the account, can't be ended here and passes by itself: ask ${who} to wait a minute, then try once, slowly. A device that ${who} has used before can also have a block of its own, which doesn't show here. Clearing the wrong tries ends that one.`,
      unlock('', 'Clear wrong tries')),
    p.mfa_since || said?.at === 'reset-mfa' ? action('reset-mfa', 'Remove authenticator',
      `For a lost phone. ${Who}'s authenticator app and recovery codes stop working and ${who} is signed out everywhere. This can't be undone; the next sign-in sets up a new one.`,
      p.mfa_since ? danger('reset-mfa', 'Remove authenticator') : false) : false,
    p.pin || said?.at === 'reset-pin' ? action('reset-pin', 'Remove PIN',
      `${Who} is signed out everywhere. This can't be undone; the next sign-in asks for a new PIN if the config uses one.`,
      p.pin ? danger('reset-pin', 'Remove PIN') : false) : false);

  $('empty').hidden = true;
  $('person').hidden = false;
  (said ? $('said') : $('person-name')).focus();
}

const asks = {
  'reset-mfa': { title: 'Remove the authenticator?', text: 'Only when you are sure who is asking: whoever knows the password can then add an authenticator of their own. The person is signed out everywhere. This can\'t be undone.', yes: 'Remove authenticator', doing: 'Removing…', done: (who) => `Authenticator removed. ${cap(who)} is signed out everywhere and sets up a new one at the next sign-in.` },
  'reset-pin': { title: 'Remove the PIN?', text: 'Only when you are sure who is asking: whoever knows the password can then choose a new PIN. The person is signed out everywhere. This can\'t be undone.', yes: 'Remove PIN', doing: 'Removing…', done: (who) => `PIN removed. ${cap(who)} is signed out everywhere.` },
  unlock: { doing: 'Unlocking…', done: (who, was) => was ? `Unlocked. ${cap(who)} can sign in again now.` : `Wrong tries cleared. If ${who} still has to wait, it is the one-minute slowdown: it passes by itself.` },
};

function sure(ask) {
  if (!ask.title) return Promise.resolve(true);
  $('sure-title').textContent = ask.title;
  $('sure-who').textContent = email;
  $('sure-text').textContent = ask.text;
  $('sure-yes').textContent = ask.yes;
  const dialog = $('sure');
  dialog.returnValue = 'no';
  dialog.showModal();
  return new Promise((done) => dialog.addEventListener('close', () => done(dialog.returnValue === 'yes'), { once: true }));
}

async function act(event) {
  const button = event.currentTarget, name = button.dataset.action, ask = asks[name], target = id, address = email;
  const blocked = Boolean(button.closest('#block'));
  if (!await sure(ask)) return button.focus();
  const restore = busy(button, ask.doing);
  try {
    const p = await call(`/api/admin/people/${target}/${name}`, {});
    show(p, address, { at: name === 'unlock' && blocked ? 'block' : name, text: ask.done(first(address), blocked) });
    overview();
  } catch (e) {
    restore();
    const text = h('p', { class: 'msg msg--error action__problem', role: 'alert' }, icon('alert'), words(e));
    button.parentElement.querySelector('.action__problem')?.remove();
    button.after(text);
    button.focus();
  }
}

function problem(node, text) {
  fill(node, ...(text ? [icon('alert'), text] : []));
  node.hidden = !text;
}

$('find').addEventListener('submit', async (event) => {
  event.preventDefault();
  const who = $('who').value.trim();
  if (!who) return;
  problem($('who-problem'), '');
  $('who').removeAttribute('aria-invalid');
  $('added').hidden = true;
  const restore = busy($('find-button'), 'Finding…');
  try {
    show(await call('/api/admin/people/find', { identifier: who }), who);
    overview(); // the counts above are as old as the page: a block that started since then shows on the person and must show there too
  } catch (e) {
    $('person').hidden = true;
    $('empty').hidden = false;
    problem($('who-problem'), words(e));
    $('who').setAttribute('aria-invalid', 'true');
    $('who').focus();
  } finally {
    restore();
  }
});
$('who').addEventListener('input', () => { $('who').removeAttribute('aria-invalid'); problem($('who-problem'), ''); });

$('add-open').addEventListener('click', () => { $('add-form').reset(); problem($('add-problem'), ''); $('add').showModal(); $('email').focus(); });
$('add-cancel').addEventListener('click', () => { $('add').close(); $('add-open').focus(); });
$('add-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const address = $('email').value.trim();
  problem($('add-problem'), '');
  const restore = busy($('add-button'), 'Adding…');
  try {
    const p = await call('/api/admin/people', { email: address, password: $('new-password').value });
    $('add').close();
    $('who').value = address;
    show(p, address);
    $('added-text').textContent = `Added ${address}. Give the password to the person in a safe way; the first sign-in works with it right away.`;
    $('added').hidden = false;
    $('added').focus();
    overview();
  } catch (e) {
    problem($('add-problem'), words(e));
    $('add-problem').scrollIntoView({ block: 'nearest' });
  } finally {
    restore();
  }
});

// A number the server could not count is null: it is left out, never shown as 0.
async function overview() {
  let o = {};
  try { o = await call('/api/admin/overview'); } catch { /* the page works without the counts */ }
  const n = (v) => typeof v === 'number';
  const tile = (name, kind) => h('span', { class: `tile tile--${kind || 'gold'}` }, icon(name));
  const item = (value, label, iconName, kind) => h('div', {}, tile(iconName, kind), h('dd', { class: kind === 'bad' ? 'is-bad' : '', text: String(value) }), h('dt', { text: label }));
  const mail = [n(o.mail_waiting) && h('span', {}, h('b', { text: String(o.mail_waiting) }), ' waiting'), n(o.mail_failed) && h('span', { class: o.mail_failed ? 'is-bad' : '' }, h('b', { text: String(o.mail_failed) }), ' failed')].filter(Boolean);
  fill($('overview'), ...[
    n(o.accounts) && item(o.accounts, o.accounts === 1 ? 'account' : 'accounts', 'users'),
    n(o.blocked) && item(o.blocked, 'blocked now', 'lock', o.blocked ? 'bad' : 'plain'),
    n(o.signed_in) && item(o.signed_in, 'signed in', 'device', o.signed_in ? 'ok' : 'plain'),
    mail.length && h('div', { class: 'is-lead' }, tile('mail', o.mail_failed ? 'bad' : 'plain'), h('dt', { text: 'Messages' }), h('dd', {}, mail[0], mail[1] && ', ', mail[1])),
  ].filter(Boolean));
  $('state').hidden = false;
}

const me = await boot();
if (me) {
  ready();
  overview();
  try {
    const min = (await call('/api/admin/config')).settings?.methods?.identifier_password?.min_len;
    $('password-hint').textContent = min ? `At least ${min} characters. A few random words are fine.` : 'A few random words are fine.';
    if (min) $('new-password').minLength = min;
  } catch { /* the server says what is wrong with a password */ }
  $('who').focus();
}
