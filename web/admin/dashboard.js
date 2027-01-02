// Dashboard: what the tables say about the login now, and what happened on this server since it started.
import { $, h, fill, icon, call, words, busy, boot, ready } from './admin.js';
import { ways } from './signin.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.append(...kids); return e; };
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const stamp = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const cap = (text) => text.replace(/^./u, (c) => c.toUpperCase());

const tile = (name, kind) => h('span', { class: `tile tile--${kind || 'gold'}` }, icon(name));
const kpi = (value, label, note, iconName, kind) => h('div', {}, tile(iconName, kind),
  h('dd', { class: kind === 'bad' ? 'is-bad' : '', text: String(value) }), h('dt', {}, label, note && h('small', { text: note })));

// One bar for each day. The line below the bars says the day under the pointer or the focus: nothing is told by colour alone.
function bars(node, list, one, many) {
  if (!list) return fill(node, h('p', { class: 'chart__none', text: 'Could not be counted in time.' }));
  const W = 560, H = 150, gap = 3, w = (W - gap * (list.length - 1)) / list.length, top = Math.max(1, ...list.map((d) => d.n));
  const total = list.reduce((sum, d) => sum + d.n, 0);
  const rest = `${count(total, one, many)} in ${list.length} days, at most ${top} a day`;
  const say = h('p', { class: 'chart__say', role: 'status', text: rest });
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart__plot', role: 'img', 'aria-label': rest });
  for (const y of [0.5, 1]) svg.append(s('line', { x1: 0, x2: W, y1: H - 1 - (H - 12) * y, y2: H - 1 - (H - 12) * y, class: 'chart__grid' }));
  list.forEach((d, i) => {
    const height = d.n ? Math.max(4, (H - 12) * d.n / top) : 2, text = `${day.format(new Date(d.day))}: ${count(d.n, one, many)}`;
    const bar = s('rect', { x: i * (w + gap), y: H - 1 - height, width: w, height, rx: Math.min(3, w / 2), class: d.n ? 'chart__bar' : 'chart__bar chart__bar--none', tabindex: 0, role: 'img', 'aria-label': text }, s('title', {}, text));
    // a hit area as high as the plot, so a low bar is as easy to point at as a high one
    const hit = s('rect', { x: i * (w + gap) - gap / 2, y: 0, width: w + gap, height: H, class: 'chart__hit' });
    for (const [on, off, at] of [['pointerenter', 'pointerleave', hit], ['focus', 'blur', bar]]) {
      at.addEventListener(on, () => { say.textContent = text; bar.classList.add('is-on'); });
      at.addEventListener(off, () => { say.textContent = rest; bar.classList.remove('is-on'); });
    }
    svg.append(bar, hit);
  });
  const at = (i) => day.format(new Date(list[i].day));
  fill(node, h('div', { class: 'chart__frame' }, h('span', { class: 'chart__top', text: String(top) }), svg),
    h('p', { class: 'chart__days', 'aria-hidden': 'true' }, h('span', { text: at(0) }), h('span', { text: at(Math.floor(list.length / 2)) }), h('span', { text: 'Today' })), say);
}

// Parts of a whole as rows: name, number, and a bar for the share.
function split(node, rows, of) {
  const list = rows?.filter(Boolean) ?? [];
  if (!rows) return fill(node, h('div', {}, h('dt', { text: 'Could not be counted in time.' })));
  if (!list.length) return fill(node, h('div', {}, h('dt', { class: 'split__none', text: 'Nothing now.' })));
  const whole = of ?? Math.max(1, ...list.map((r) => r[1]));
  fill(node, ...list.map(([name, n, kind]) => h('div', { class: kind ? `is-${kind}` : '' },
    h('dt', { text: name }), h('dd', {}, String(n), of ? h('small', { text: ` ${Math.round(100 * n / Math.max(1, of))}%` }) : ''),
    s('svg', { viewBox: '0 0 100 6', preserveAspectRatio: 'none', class: 'split__bar', 'aria-hidden': 'true' },
      s('rect', { width: 100, height: 6, rx: 3, class: 'split__track' }), s('rect', { width: Math.max(n ? 2 : 0, 100 * n / whole), height: 6, rx: 3, class: 'split__fill' })))));
}

const status = { active: 'Active', pending: 'Not yet confirmed', suspended: 'Suspended', deactivated: 'Switched off', closing: 'Closing' };
const sent = { sent: ['Delivered'], waiting: ['Waiting'], sending: ['Being sent'], failed: ['Failed', 'bad'], skipped: ['Not sent'] };
const tries = { identifier_password: 'After wrong passwords', pin: 'After wrong PINs', mfa_authenticator: 'After wrong authenticator codes', recovery_codes: 'After wrong recovery codes', email_otp: 'After wrong codes by email', phone_otp: 'After wrong codes by message' };
const acts = { login: 'Sign-in started', step: 'Sign-in step', verify: 'Sign-in step', setup: 'Set-up', challenge: 'Code asked', session: 'Session', logout: 'Sign-out', account: 'Account made',
  unlock: 'Unlocked', 'reset-mfa': 'Authenticator removed', 'reset-pin': 'PIN removed', create: 'Person added', config: 'Config changed' };
const results = { ok: ['ok', 'Done', 'check'], pending: ['plain', 'Next step asked'] };
const short = (id) => (id ? `${id.slice(0, 8)}…` : '');

let events = [];
function activity() {
  const by = document.querySelector('[name=by]:checked').value, list = events.filter((e) => !by || e.by === by);
  fill($('events'), ...list.map((e) => {
    const a = e.attrs, who = e.by === 'operator' ? a.operator : a.account, r = a.result ? results[a.result] ?? ['bad', cap(a.result.replaceAll('_', ' ')), 'alert'] : ['ok', 'Done', 'check'];
    return h('tr', {},
      h('td', {}, h('time', { datetime: e.at, text: stamp.format(new Date(e.at)) })),
      h('td', {}, e.by === 'operator' ? 'Operator' : 'Person', who && h('span', { class: 'code', title: who, text: ` ${short(who)}` })),
      h('td', {}, acts[a.action] ?? cap(a.action.replaceAll(/[-_]/g, ' ')), e.by === 'operator' && a.account && h('small', {}, ' for ', h('span', { class: 'code', title: a.account, text: short(a.account) })), a.changed && h('small', { text: ` ${a.changed}` })),
      h('td', { text: a.method ? cap(ways[a.method]?.short ?? a.method.replaceAll('_', ' ')) : '' }),
      h('td', {}, h('span', { class: `badge badge--${r[0]}` }, r[2] && icon(r[2]), r[1]), a.reason && h('small', { text: ` ${a.reason.replaceAll('_', ' ')}` })));
  }));
  $('events-none').hidden = list.length > 0;
  $('events-none').textContent = events.length ? 'No event of this kind.' : 'Nothing has happened since this server started.';
}
for (const radio of document.querySelectorAll('[name=by]')) radio.addEventListener('change', activity);

async function load() {
  $('problem').hidden = true;
  let d;
  try { d = await call('/api/admin/dashboard'); } catch (e) { fill($('problem'), icon('alert'), words(e)); $('problem').hidden = false; return; }
  const a = d.accounts, act = d.active, ses = d.sessions, waiting = d.waits?.reduce((sum, w) => sum + w.n, 0);
  $('as-of').textContent = `The login in numbers, counted at ${clock.format(new Date(d.as_of))}.`;
  fill($('kpis'),
    a && kpi(a.total, a.total === 1 ? 'account' : 'accounts', `${a.new_7d} new in 7 days`, 'users'),
    act && kpi(act.d1, 'signed in today', `${act.d7} in 7 days, ${act.d30} in 30`, 'chart'),
    ses && kpi(ses.people, 'signed in now', count(ses.total, 'session', 'sessions'), 'device', ses.people ? 'ok' : 'plain'),
    a && kpi(a.blocked, 'blocked now', waiting == null ? '' : `${waiting} slowed down`, 'lock', a.blocked ? 'bad' : 'plain'));
  bars($('chart-new'), d.new, 'new account', 'new accounts');
  bars($('chart-signins'), d.signins, 'device', 'devices');
  split($('split-status'), d.status && a && [...d.status.map((x) => [status[x.name] ?? cap(x.name), x.n]), ['Never signed in', a.never_signed_in], a.blocked && ['Blocked now', a.blocked, 'bad']], a?.total);
  split($('split-methods'), a && [['Password', a.password], d.authenticator != null && ['Authenticator app', d.authenticator], ['PIN', a.pin]], a?.total);
  split($('split-sessions'), ses && [['In a browser', ses.web], ['In an app', ses.mobile], ['With a second step', ses.two_step]], ses?.total);
  split($('split-messages'), d.messages?.map((x) => [sent[x.name]?.[0] ?? cap(x.name), x.n, sent[x.name]?.[1]]));
  split($('split-waits'), d.waits && [...d.waits.map((x) => [tries[x.name] ?? cap(x.name.replaceAll('_', ' ')), x.n, 'bad']), d.logins ? ['Sign-ins not finished yet', d.logins] : false]);
  events = d.events ?? [];
  $('activity-note').textContent = d.events_since
    ? `What people and operators did on this server since it started, ${stamp.format(new Date(d.events_since))}. The newest ${events.length ? Math.min(100, events.length) : 100} of at most 500; ids, never addresses.`
    : 'This server keeps no events.';
  activity();
}

$('refresh').addEventListener('click', async () => { const restore = busy($('refresh'), 'Counting…'); await load(); restore(); });
if (await boot()) { await load(); ready(); }
