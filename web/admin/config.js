// Config: nothing is saved while typing. Changes wait in `changes`, the engine checks them in "Review", then "Save".
import { $, h, fill, icon, notice, call, words, busy, boot, ready } from './admin.js';
import { looser, seconds } from './weaker.js';

let base = {}, version = '', writable = false, file = '', editable = [], baseWarnings = [];
const changes = new Map(); // path → value to send; null means "take it out of the file", so the default counts
let problems = [];         // what the engine refused in the last review: { path, message }
let local = new Map();     // path → what can't be read as a value at all
let flash = null;          // the newest message on top: saved, conflict
let broken = false;        // the file can't be read: no fields and no bar, but what was typed is kept
let undoable = null;       // [{ path, from }] of the last save
const fields = [];         // every drawn field: { paths, sync(force) }

// ---------- values ----------

const at = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const mayEdit = (path) => editable.some((e) => path === e || path.startsWith(`${e}.`));
const under = (a, b) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
const bare = (path) => path.replace(/\[\d+\].*$/, '');

function value(path) {
  if (changes.has(path)) return changes.get(path);
  for (const [p, v] of changes) if (path.startsWith(`${p}.`)) return at(v, path.slice(p.length + 1));
  return at(base, path);
}
function put(path, v, equal = same) {
  for (const p of [...changes.keys()]) if (p.startsWith(`${path}.`)) changes.delete(p);
  if (equal(v, at(base, path))) changes.delete(path); else changes.set(path, v);
  problems = problems.filter((x) => !under(bare(x.path), path));
  local.delete(path);
}
function undo(paths) {
  for (const p of [...changes.keys()]) if (paths.some((x) => under(p, x))) changes.delete(p);
  for (const p of paths) local.delete(p);
  problems = problems.filter((x) => !paths.some((p) => under(bare(x.path), p)));
  update(true);
}

// Durations: the engine writes "24h0m0s", people write "1 day", the file gets "24h".
const UNITS = [['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]];
function say(sec) {
  if (sec > 0 && sec < 1) return plural(sec * 1000, 'millisecond');
  const [name, n] = UNITS.find(([, n]) => sec >= n && sec % n === 0) ?? UNITS[3];
  return plural(sec / n, name);
}
function typed(text) {
  let s = 0, any = false;
  const rest = text.trim().toLowerCase().replace(/(\d+(?:\.\d+)?)\s*(milliseconds?|ms|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])\s*(?:and\s+)?/g, (_, n, u) => {
    s += n * (u === 'ms' || u.startsWith('mil') ? 0.001 : { d: 86400, h: 3600, m: 60, s: 1 }[u[0]]);
    any = true;
    return '';
  });
  return any && !rest ? Math.round(s * 1000) / 1000 : NaN;
}
const sent = (sec) => sec % 1 ? `${Math.round(sec * 1000)}ms` : sec && sec % 3600 === 0 ? `${sec / 3600}h` : sec && sec % 60 === 0 ? `${sec / 60}m` : `${sec}s`;
const sameTime = (a, b) => seconds(a) === seconds(b);
const HOW = 'Write a number and a unit, such as 30 minutes or 2 hours.';

// How a field reads what is typed. Returns { value } or { error }.
const kinds = {
  number: { show: (v) => String(v ?? ''), read: (t) => /^\d+$/.test(t.trim()) ? { value: Number(t) } : { error: 'Write a whole number.' } },
  text: { show: (v) => v ?? '', read: (t) => ({ value: t }) },
  duration: { show: (v) => v == null ? '' : say(seconds(v)), equal: sameTime,
    read: (t) => Number.isNaN(typed(t)) ? { error: HOW } : { value: sent(typed(t)) } },
  durations: { show: (v) => (v ?? []).map((d) => say(seconds(d))).join(', '), equal: (a, b) => same((a ?? []).map(seconds), (b ?? []).map(seconds)),
    read: (t) => { const l = t.split(',').map((x) => x.trim()).filter(Boolean).map(typed); return !l.length || l.some(Number.isNaN) ? { error: `Write the waits with commas between them, such as 10 minutes, 1 hour. ${HOW}` } : { value: l.map(sent) }; } },
};

// ---------- words for the review ----------

const STEP = { identifier_password: 'Email and password', email_otp: 'Code by email', phone_otp: 'Code by phone', pin: 'PIN' };
const MODE = { off: 'Off: nobody is asked', optional: 'Optional: asked only from people who have set one up', required: 'Required for everybody' };
const optionWords = (o) => `${o.steps.map((s) => STEP[s] ?? s).join(', then ')}${o.mfa ? ` (second step ${o.mfa})` : ''}`;
const labels = new Map([
  ['login.options', 'Ways to sign in'], ['mfa.mode', 'Second step for everybody'],
  ['methods.pin', 'PIN'], ['methods.email_otp', 'Code by email'], ['methods.phone_otp', 'Code by phone'],
  ['methods.mfa_authenticator', 'Authenticator app'], ['methods.recovery_codes', 'Recovery codes'], ['methods.identifier_password', 'Password'],
]);
function inWords(path, v) {
  if (v == null) return /^methods\.[a-z_]+$/.test(path) ? 'Off' : 'Not set';
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  if (path === 'login.options' && Array.isArray(v)) return v.map(optionWords).join('; ') || 'None';
  if (path === 'mfa.mode') return MODE[v] ?? v;
  if (path.endsWith('.final.action')) return v === 'lock' ? 'Block until an operator unlocks' : 'Wait, again and again';
  if (typeof v === 'string' && /^\d+\/[\dhms.]+$/.test(v)) return `${v.split('/')[0]} in ${say(seconds(v.split('/')[1]))}`;
  if (typeof v === 'string' && /^(\d+(\.\d+)?(ms|h|m|s))+$/.test(v)) return say(seconds(v));
  if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string' && !Number.isNaN(seconds(x)) && /^[\d.hms]+$/.test(x))) return v.map((x) => say(seconds(x))).join(', ');
  if (typeof v === 'object' && !Array.isArray(v) && /^methods\.[a-z_]+$/.test(path)) return 'On';
  return typeof v === 'string' ? v : JSON.stringify(v);
}

// What makes signing in weaker. The engine names only part of it, so the console compares old and new itself.
function weaker(list) {
  const rank = { off: 0, optional: 1, required: 2 }, out = [];
  const before = base.mfa?.mode, after = list.find((c) => c.path === 'mfa.mode')?.to ?? before;
  for (const c of list) {
    const end = (s) => c.path.endsWith(s), known = out.length;
    if (c.path === 'mfa.mode' && rank[c.to] < rank[c.from]) out.push(c.to === 'off' ? 'The second step is switched off for everybody: the first step alone is enough to get in.' : 'The second step is no longer required for everybody: people without an authenticator get in with the first step alone.');
    if (c.path === 'login.options') {
      for (const n of c.to ?? []) {
        const old = (c.from ?? []).find((o) => o.steps[0] === n.steps[0]), name = STEP[n.steps[0]] ?? n.steps[0];
        if (!old) { out.push(`A new way in is opened: ${optionWords(n)}.`); continue; }
        if (rank[n.mfa || after] < rank[old.mfa || before] && !(c.path !== 'mfa.mode' && !old.mfa && !n.mfa)) out.push(`"${name}" no longer requires the second step.`);
        for (const s of old.steps) if (!n.steps.includes(s)) out.push(`"${name}" no longer asks for the ${STEP[s] ?? s}.`);
      }
    }
    if (end('identifier_password.min_len') && c.to < c.from) out.push(`Passwords may be shorter: ${c.to} characters instead of ${c.from}.`);
    if (end('throttle.lock_after') && c.from !== 0 && (c.to === 0 || c.to > c.from)) out.push(c.to === 0 ? 'Wrong tries never block an account for good.' : `More wrong tries are allowed before the block: ${c.to} instead of ${c.from}.`);
    if (end('throttle.tries_per_delay') && c.to > c.from) out.push(`More wrong tries are allowed before a wait: ${c.to} instead of ${c.from}.`);
    if (/^methods\.(pin|mfa_authenticator)$/.test(c.path) && c.to == null) out.push(`${labels.get(c.path)} is switched off.`);
    if (c.path === 'session.aal2_max_age' && seconds(c.to) > seconds(c.from)) out.push(`The second step is asked less often: every ${say(seconds(c.to))} instead of every ${say(seconds(c.from))}.`);
    if (out.length === known && looser(c.path, c.from, c.to)) out.push(`${labelOf(c.path) ?? c.path}: ${inWords(c.path, c.to)} instead of ${inWords(c.path, c.from)}.`);
  }
  return [...new Set(out)];
}
// Changes the console can't judge. The ones left out have words of their own in weaker().
const unsure = (list) => list.filter((c) => !/^(login\.options|mfa\.mode|methods\.\w+)$/.test(c.path) && looser(c.path, c.from, c.to) === null).map((c) => labelOf(c.path) ?? c.path);

// ---------- drawing fields ----------

const idOf = (path) => `f-${path.replaceAll('.', '-')}`;
const PLAIN = {
  'mfa.mode is off': 'a way to sign in still requires the second step, but the second step is off for everybody. Set that way to "As for everybody", or leave the second step on',
  'another option has the same first step': 'two ways start with the same step',
};
const plain = (m) => PLAIN[m] ?? m;
function problemsOf(paths) {
  return [...paths.map((p) => local.get(p)).filter(Boolean), ...problems.filter((x) => paths.some((p) => under(bare(x.path), p))).map((x) => plain(x.message))];
}
// The line under a control: what it was, a way back, and what is wrong with it.
function status(paths, was) {
  const node = h('div', { class: 'set__status' });
  const sync = () => {
    const changed = paths.some((p) => [...changes.keys()].some((c) => under(c, p))), bad = problemsOf(paths);
    fill(node, 
      ...bad.map((m) => h('p', { class: 'msg msg--error', role: 'alert' }, icon('alert'), m.replace(/^./, (c) => c.toUpperCase()))),
      changed ? h('p', { class: 'set__changed' }, h('span', { text: `Changed. Was: ${was()}` }),
        h('button', { class: 'link-btn', type: 'button', onclick: () => undo(paths) }, icon('undo'), 'Undo')) : false);
    node.closest('.set, .row')?.classList.toggle('is-changed', changed);
    return bad.length > 0;
  };
  return { node, sync };
}

function field(f) {
  const kind = kinds[f.kind], id = idOf(f.path);
  const input = h('input', { class: `input${f.kind === 'number' ? ' input--n' : ''}`, id, autocomplete: 'off', spellcheck: 'false',
    inputmode: f.kind === 'number' ? 'numeric' : null, maxlength: f.kind === 'text' ? '200' : null, 'aria-describedby': `${id}-hint ${id}-limits` });
  const st = status([f.path], () => kind.show(at(base, f.path)) || 'empty');
  input.addEventListener('input', () => {
    const got = kind.read(input.value);
    if (got.error) { changes.delete(f.path); local.set(f.path, got.error); } else put(f.path, got.value, kind.equal);
    update();
  });
  fields.push({ paths: [f.path], sync(force) {
    if (force || document.activeElement !== input) input.value = local.has(f.path) ? input.value : kind.show(value(f.path));
    if (st.sync()) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  } });
  return h('div', { class: 'set' },
    h('div', {}, h('label', { class: 'set__label', for: id, text: f.label }), f.hint && h('p', { class: 'set__hint', id: `${id}-hint`, text: f.hint })),
    h('div', { class: 'set__side' },
      h('div', { class: 'set__control' }, input, f.unit && h('span', { class: 'set__unit', text: f.unit })),
      f.limits && h('p', { class: 'set__limits', id: `${id}-limits`, text: f.limits }), st.node));
}

// "100/1m0s": so many, in so much time
function rate(f) {
  const id = idOf(f.path), parts = () => String(value(f.path) ?? '/').split('/');
  const n = h('input', { class: 'input input--n', id, inputmode: 'numeric', autocomplete: 'off', 'aria-describedby': `${id}-hint ${id}-limits` });
  const per = h('input', { class: 'input', id: `${id}-per`, autocomplete: 'off', spellcheck: 'false', 'aria-label': `${f.label}: in how much time` });
  const st = status([f.path], () => inWords(f.path, at(base, f.path)));
  const read = () => {
    const t = typed(per.value);
    if (!/^\d+$/.test(n.value.trim()) || Number.isNaN(t)) { changes.delete(f.path); local.set(f.path, `Write a whole number, and a time such as 1 minute. ${HOW}`); } else put(f.path, `${Number(n.value)}/${sent(t)}`, (a, b) => same(String(a).split('/').map((x, i) => i ? seconds(x) : Number(x)), String(b).split('/').map((x, i) => i ? seconds(x) : Number(x))));
    update();
  };
  n.addEventListener('input', read);
  per.addEventListener('input', read);
  fields.push({ paths: [f.path], sync(force) {
    if (!local.has(f.path)) {
      if (force || document.activeElement !== n) n.value = parts()[0];
      if (force || document.activeElement !== per) per.value = say(seconds(parts()[1]));
    }
    const bad = st.sync();
    for (const i of [n, per]) if (bad) i.setAttribute('aria-invalid', 'true'); else i.removeAttribute('aria-invalid');
  } });
  return h('div', { class: 'set' },
    h('div', {}, h('label', { class: 'set__label', for: id, text: f.label }), h('p', { class: 'set__hint', id: `${id}-hint`, text: f.hint })),
    h('div', { class: 'set__side' }, h('div', { class: 'set__control' }, n, h('span', { class: 'set__unit', text: 'in' }), per),
      h('p', { class: 'set__limits', id: `${id}-limits`, text: '1 to 100,000, in 1 second to 1 day.' }), st.node));
}

function choice(f) {
  const id = idOf(f.path);
  const select = h('select', { class: 'input', id }, f.options.map(([v, text]) => h('option', { value: v, text })));
  const st = status([f.path], () => f.options.find(([v]) => v === at(base, f.path))?.[1] ?? String(at(base, f.path)));
  select.addEventListener('change', () => { put(f.path, select.value); update(); });
  fields.push({ paths: [f.path], sync() { select.value = value(f.path) ?? ''; st.sync(); } });
  return h('div', { class: 'set' },
    h('div', {}, h('label', { class: 'set__label', for: id, text: f.label }), f.hint && h('p', { class: 'set__hint', text: f.hint })),
    h('div', { class: 'set__side' }, select, st.node));
}

function checks(f) {
  const boxes = f.items.map(([path, text]) => {
    const box = h('input', { type: 'checkbox', id: idOf(path) });
    box.addEventListener('change', () => { put(path, box.checked); update(); });
    return { path, box, node: h('label', { class: 'check' }, box, text) };
  });
  const paths = boxes.map((b) => b.path);
  const st = status(paths, () => boxes.filter((b) => at(base, b.path)).map((b) => b.node.textContent).join(', ') || 'none');
  fields.push({ paths, sync() { for (const b of boxes) b.box.checked = Boolean(value(b.path)); st.sync(); } });
  return h('fieldset', { class: 'set set--wide' },
    h('legend', { class: 'set__label', text: f.label }), f.hint && h('p', { class: 'set__hint', text: f.hint }),
    h('div', { class: 'checks' }, boxes.map((b) => b.node)), st.node);
}

function draw(f) {
  for (const [path, text] of f.items ?? [[f.path, f.label]]) labels.set(path, f.items ? `Mail when: ${text.toLowerCase()}` : text);
  return ({ rate, choice, checks }[f.kind] ?? field)(f);
}

// ---------- how people sign in ----------

const WAYS = [['identifier_password', 'Email and password'], ['email_otp', 'Code by email']];
const simple = (options) => Array.isArray(options) && options.length > 0 && options.every((o) => WAYS.some(([s]) => s === o.steps?.[0]) && o.steps.slice(1).every((s) => s === 'pin') && o.steps.length <= 2);
const SIGNIN = ['login.options', 'mfa.mode', 'methods.pin', 'methods.email_otp'];

function signin(box) {
  const draw = () => {
    const options = value('login.options') ?? [], mode = value('mfa.mode'), pin = options.some((o) => o.steps.includes('pin'));
    const noMail = !base.delivery?.email, focus = document.activeElement?.id;
    const setOptions = (next) => { put('login.options', next); update(); };
    const method = (name, on) => { if (on && !at(base, `methods.${name}`)) put(`methods.${name}`, {}); if (!on) put(`methods.${name}`, null); };

    const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-labelledby': 'mode-label' }, Object.keys(MODE).map((m) => {
      const radio = h('input', { type: 'radio', name: 'mode', id: `mode-${m}`, value: m, checked: m === mode });
      radio.addEventListener('change', () => { put('mfa.mode', m); update(); });
      return h('label', {}, radio, m[0].toUpperCase() + m.slice(1));
    }));
    const modeStatus = status(['mfa.mode'], () => MODE[base.mfa?.mode] ?? base.mfa?.mode);
    const rows = [h('div', { class: 'set' },
      h('div', {}, h('p', { class: 'set__label', id: 'mode-label', text: 'Second step for everybody' }),
        h('p', { class: 'set__hint', text: 'A code from an authenticator app after the first step. Required: whoever has none sets it up at the next sign-in. Optional: only people who have set one up are asked. One way to sign in can ask for more than this, below.' })),
      h('div', { class: 'set__side' }, seg, h('p', { class: 'set__limits', text: MODE[mode] ?? '' }), modeStatus.node))];

    const waysStatus = status(['login.options', 'methods.pin', 'methods.email_otp'], () => inWords('login.options', base.login?.options));
    if (!simple(options)) {
      rows.push(h('div', { class: 'set set--wide' }, h('p', { class: 'set__label', text: 'Ways to sign in' }),
        h('p', { class: 'set__hint', text: `Now: ${inWords('login.options', options)}. This list uses steps this page has no fields for. Change it by its name, login.options, in "All settings".` }), waysStatus.node));
    } else {
      const ways = WAYS.map(([step, name]) => {
        const i = options.findIndex((o) => o.steps[0] === step), o = options[i], only = o && options.length === 1;
        const blocked = step === 'email_otp' && noMail && !o;
        const box = h('input', { type: 'checkbox', id: `way-${step}`, checked: Boolean(o), disabled: only || blocked, 'aria-describedby': `way-${step}-note` });
        box.addEventListener('change', () => {
          if (step !== 'identifier_password') method(step, box.checked);
          setOptions(box.checked ? [...options, { steps: pin ? [step, 'pin'] : [step] }] : options.filter((x) => x !== o));
        });
        const select = o && h('select', { class: 'input', id: `way-${step}-mfa` }, [['', `As for everybody (now ${mode})`], ['optional', 'Optional'], ['required', 'Required']].map(([v, text]) => h('option', { value: v, text, selected: (o.mfa ?? '') === v })));
        select?.addEventListener('change', () => {
          const next = { ...o };
          if (select.value) next.mfa = select.value; else delete next.mfa;
          setOptions(options.map((x) => x === o ? next : x));
        });
        const note = blocked ? 'Needs a mail server, which can only be set in the file on the server.' : only ? 'The only way in: it can\'t be switched off.' : o ? `Asks for: ${o.steps.map((s) => STEP[s]).join(', then ')}.` : 'Off.';
        return h('div', { class: `way${o ? '' : ' is-off'}` }, h('label', { class: 'check' }, box, name),
          h('p', { class: 'way__steps', id: `way-${step}-note`, text: note }),
          o && h('div', { class: 'way__second' }, h('label', { for: `way-${step}-mfa`, text: 'Second step for this way' }), select));
      });
      const pinBox = h('input', { type: 'checkbox', id: 'way-pin', checked: pin });
      pinBox.addEventListener('change', () => {
        method('pin', pinBox.checked);
        setOptions(options.map((o) => ({ ...o, steps: pinBox.checked ? [o.steps[0], 'pin'] : [o.steps[0]] })));
      });
      rows.push(h('div', { class: 'set set--wide' },
        h('div', {}, h('p', { class: 'set__label', text: 'Ways to sign in' }),
          h('p', { class: 'set__hint', text: 'Each way that is on is offered on the sign-in page. A way can ask for the second step even when it is optional for everybody.' })),
        h('div', { class: 'set__side' }, h('div', { class: 'ways' }, ways,
          h('div', { class: 'way' }, h('label', { class: 'check' }, pinBox, 'Ask for a PIN as well'),
            h('p', { class: 'way__steps', text: pin && !base.methods?.pin ? 'After the first step of every way. Starts with the default rules (6 digits); its other settings appear in "All settings" after saving.' : 'After the first step of every way. People without a PIN choose one at the next sign-in.' }))),
          waysStatus.node)));
    }
    fill(box, ...rows);
    modeStatus.sync();
    waysStatus.sync();
    if (!writable) for (const i of box.querySelectorAll('input, select')) i.disabled = true;
    if (focus) $(focus)?.focus();
  };
  fields.push({ paths: SIGNIN, sync: draw });
}

// ---------- the groups, by question ----------

const PW = 'methods.identifier_password';
const NOTICES = { mfa_added: 'An authenticator was added', pin_added: 'A PIN was added', recovery_code_used: 'A recovery code was used', step_blocked: 'A block after wrong tries', new_device: 'A sign-in on a new device', oidc_linked: 'Another login was linked' };

function groups() {
  const pw = base.methods?.identifier_password, mail = base.delivery?.email;
  const throttle = () => {
    const t = value(`${PW}.throttle`) ?? {}, n = t.tries_per_delay, waits = (t.delays ?? []).map((d) => say(seconds(d)));
    if (!n || !waits.length) return '';
    const last = t.final?.action === 'lock' ? `After that the account is blocked until an operator unlocks it.` : `After that every ${n} more wrong tries wait ${say(seconds(t.final?.wait))}.`;
    return `Now: ${waits.slice(0, 3).map((w, i) => `wrong try ${n * (i + 1)} waits ${w}`).join(', ')}${waits.length > 3 ? `, and so on up to try ${n * waits.length}` : ''}. ${last}${t.lock_after ? ` Wrong try ${t.lock_after} in a row blocks the account until an operator unlocks it.` : ''}`;
  };
  return [
    { id: 'signin', title: 'How people sign in', match: SIGNIN,
      text: 'Which ways are offered, and what is asked after the first step.', custom: signin,
      note: notice('', 'info', h('p', { text: 'Operators always sign in to this console with password and authenticator app. That is part of the program: nothing here changes it, and no mistake here can lock you out of the console.' })) },
    pw && { id: 'passwords', title: 'Passwords', match: [`${PW}.min_len`], text: 'Counts for new passwords. Passwords that exist stay valid.',
      fields: [{ path: `${PW}.min_len`, kind: 'number', label: 'Shortest password', unit: 'characters', limits: '8 to 64.', hint: 'Length protects more than odd characters. A few random words are fine.' }] },
    pw && { id: 'tries', title: 'Wrong tries', match: [`${PW}.throttle`], text: 'What happens to an account after wrong passwords. The other steps have rules of their own, in "All settings".', summary: throttle,
      fields: [
        { path: `${PW}.throttle.tries_per_delay`, kind: 'number', label: 'Wrong tries before a wait', unit: 'tries', limits: '1 to 100.' },
        { path: `${PW}.throttle.delays`, kind: 'durations', label: 'The waits, one after the other', hint: 'With commas between them. Each must be as long as the one before, or longer.', limits: '1 to 20 waits, each 1 second to 30 days.' },
        { path: `${PW}.throttle.final.action`, kind: 'choice', label: 'When the list is used up', options: [['wait', 'Wait, again and again'], ['lock', 'Block until an operator unlocks']] },
        value(`${PW}.throttle.final.action`) !== 'lock' && { path: `${PW}.throttle.final.wait`, kind: 'duration', label: 'That wait', limits: '1 minute to 30 days.' },
        { path: `${PW}.throttle.lock_after`, kind: 'number', label: 'Block the account after', unit: 'wrong tries in a row', limits: '0 means never.', hint: 'Until an operator unlocks it in People, or the person gets a new password.' },
        { path: `${PW}.throttle.reset_after`, kind: 'duration', label: 'Forget wrong tries after', hint: 'Without a new try. Can\'t be shorter than the longest wait.', limits: '1 minute to 365 days.' },
      ] },
    { id: 'sessions', title: 'Sessions', match: ['session', 'login.ticket_ttl'], text: 'How long people stay signed in, and on how many devices.',
      fields: [
        { path: 'session.max_age', kind: 'duration', label: 'Signed in for at most', hint: 'Then the person signs in again.', limits: '1 hour to 30 days.' },
        { path: 'session.aal2_max_age', kind: 'duration', label: 'The second step counts for', hint: 'After this, the authenticator code is asked again where an app needs it.', limits: '1 minute to 7 days.' },
        { path: 'session.max_devices.web', kind: 'number', label: 'Browsers at the same time', unit: 'per person', limits: '1 to 100.', hint: 'A new sign-in above this ends the oldest one.' },
        { path: 'session.max_devices.mobile', kind: 'number', label: 'Phones with the app at the same time', unit: 'per person', limits: '1 to 100.' },
        { path: 'login.ticket_ttl', kind: 'duration', label: 'Time to finish a sign-in', hint: 'From the last correct step to the next one.', limits: '1 minute to 1 hour.' },
      ] },
    { id: 'limits', title: 'Speed limits', match: ['rate_limit'], text: 'How many requests one network address may send. They slow down guessing; real people rarely notice them.',
      fields: [
        { path: 'rate_limit.login_per_ip', kind: 'rate', label: 'Sign-ins from one address', hint: 'All tries, right or wrong.' },
        { path: 'rate_limit.login_failures_per_ip', kind: 'rate', label: 'Wrong sign-ins from one address', hint: 'An office behind one address shares this.' },
        { path: 'rate_limit.login_per_ip_and_identifier', kind: 'rate', label: 'Sign-ins from one address for one person', hint: 'This is the one-minute slowdown an operator hears about on a call.' },
        { path: 'rate_limit.codes_per_ip', kind: 'rate', label: 'Codes asked from one address', hint: 'Codes by email or phone.' },
      ] },
    { id: 'mails', title: 'Mails about changes', match: ['notices', 'service_name'], text: 'A person gets a mail when something about their login changes, so that they notice what they did not do themselves.',
      note: mail ? null : notice('warn', 'warn', h('p', { text: 'No mail server is set in the file, so none of these mails are sent now.' })),
      fields: [
        { path: 'service_name', kind: 'text', label: 'Name of the service', hint: 'Stands in every mail. It is also refused as a password.', limits: 'One line.' },
        { kind: 'checks', label: 'Send a mail when', items: Object.keys(base.notices?.send ?? {}).map((k) => [`notices.send.${k}`, NOTICES[k] ?? k]) },
        { path: 'notices.repeat_after', kind: 'duration', label: 'The same mail again, at the earliest after', limits: '1 minute to 24 hours.' },
        { path: 'notices.per_day', kind: 'number', label: 'Most mails for one person', unit: 'per day', limits: '1 to 100.' },
      ] },
    { id: 'file', title: 'Only in the file on the server', match: [], text: 'These can\'t be changed here. Whoever has access to the server changes them in the config file there.', readonly: [
      ['Mail server', mail ? `${mail.host}${mail.port ? `:${mail.port}` : ''}, from ${mail.from}` : 'Not set: no mail is sent.', 'It names where passwords of the mail account are found. Whoever could change it here could have every code sent to themselves.'],
      ['Trusted addresses', `Other websites: ${(base.trusted_origins ?? []).join(', ') || 'none'}. Proxies: ${(base.trusted_proxies ?? []).join(', ') || 'none'}.`, 'They decide whom the engine believes about where a request comes from.'],
      ['Who a person is', `People sign in with: ${(base.identity?.identifiers ?? []).map((i) => i.field).join(', ') || 'email'}.`, 'Changing the fields of a person changes which accounts exist and match.'],
    ] },
  ].filter(Boolean);
}

function drawGroups() {
  fields.length = 0;
  const list = groups();
  fill($('toc'), ...list.map((g) => h('li', {}, h('a', { href: `#${g.id}`, 'data-group': g.id, text: g.title }))));
  fill($('groups'), ...list.map((g) => {
    const summary = g.summary && h('p', { class: 'set__hint', 'data-summary': g.id });
    const body = g.custom ? h('div', {}) : null;
    if (g.custom) g.custom(body);
    if (summary) fields.push({ paths: g.match, sync: () => { summary.textContent = g.summary(); } });
    return h('section', { class: 'card group', id: g.id, 'aria-labelledby': `${g.id}-title` },
      h('div', { class: 'group__head' }, h('h2', { id: `${g.id}-title`, text: g.title }), h('p', { text: g.text }), summary),
      g.note, body, (g.fields ?? []).filter(Boolean).map(draw),
      g.readonly && h('dl', {}, g.readonly.map(([name, now, why]) => h('div', { class: 'readonly' }, h('dt', { text: name }), h('dd', {}, now, h('p', { text: why }))))));
  }));
  drawAll();
  for (const g of list) $('toc').querySelector(`[data-group=${g.id}]`).dataset.match = g.match.join(' ');
}

// ---------- all settings, by path ----------

function leaves(obj, prefix = '') {
  return Object.keys(obj ?? {}).sort().flatMap((k) => {
    const v = obj[k], path = prefix ? `${prefix}.${k}` : k;
    return v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length ? leaves(v, path) : [path];
  });
}
function drawAll() {
  const rows = leaves(base).filter(mayEdit).map((path) => {
    const id = `a-${path.replaceAll('.', '-')}`, text = () => JSON.stringify(value(path) ?? null);
    const input = h(text().length > 44 ? 'textarea' : 'input', { class: 'input', id, autocomplete: 'off', spellcheck: 'false', rows: '3' });
    const st = status([path], () => JSON.stringify(at(base, path) ?? null));
    input.addEventListener('input', () => {
      let v;
      try { v = JSON.parse(input.value); } catch { v = typeof at(base, path) === 'string' && !/["[\]{}]/.test(input.value) ? input.value.trim() : undefined; }
      if (v === undefined) { changes.delete(path); local.set(path, 'This is not a JSON value. Text needs "quotes", lists need [brackets].'); } else put(path, v);
      update();
    });
    fields.push({ paths: [path], sync(force) {
      if ((force || document.activeElement !== input) && !local.has(path)) input.value = text();
      if (st.sync()) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    } });
    return h('div', { class: 'row', 'data-path': path }, h('label', { for: id, text: path }), h('div', { class: 'row__side' }, input, st.node));
  });
  fill($('all-list'), ...rows, h('p', { class: 'all__none', id: 'all-none', hidden: true, text: 'No setting has this in its name.' }));
  filter();
}
function filter() {
  const q = $('filter').value.trim().toLowerCase();
  let any = false;
  for (const row of $('all-list').querySelectorAll('.row')) { row.hidden = !row.dataset.path.includes(q); any ||= !row.hidden; }
  $('all-none').hidden = any;
}

// ---------- the page ----------

function top() {
  const list = (items) => h('ul', {}, items.map((x) => h('li', { text: `${x.path ? `${x.path}: ` : ''}${x.message}` })));
  fill($('top'), ...[
    flash,
    !writable && notice('', 'file', h('strong', { text: 'This is the built-in config. It can\'t be changed here.' }),
      h('p', { text: 'To change settings, give the program a file of its own: start it with SHINKAI_CONFIG=/path/to/shinkai.json. A file with only {} is enough: it means email and password. After that every field on this page can be changed.' })),
    base.problems?.length ? notice('bad', 'alert', h('strong', { text: 'The engine refuses this file' }), list(base.problems)) : false,
  ].filter(Boolean));
}

function update(force = false) {
  // a field that depends on another one (the wait after the list) comes and goes
  if ($('groups').dataset.shape !== String(value(`${PW}.throttle.final.action`))) {
    const focus = document.activeElement?.id;
    $('groups').dataset.shape = String(value(`${PW}.throttle.final.action`));
    drawGroups();
    force = true;
    if (focus) $(focus)?.focus();
  }
  for (const f of fields) f.sync(force);
  if (!writable) for (const i of document.querySelectorAll('#groups input, #groups select, #all-list input, #all-list textarea')) i.disabled = true;
  for (const a of $('toc').querySelectorAll('a')) {
    const changed = [...changes.keys()].some((c) => a.dataset.match.split(' ').some((m) => m && under(c, m)));
    if (changed && !a.querySelector('i')) a.append(h('i', { title: 'Has changes that wait' }));
    if (!changed) a.querySelector('i')?.remove();
  }
  const n = changes.size;
  $('pending').hidden = broken || (n === 0 && local.size === 0);
  $('pending-count').textContent = n ? `${plural(n, 'change')} ${n === 1 ? 'waits' : 'wait'}. Nothing is saved yet.` : 'A value can\'t be read yet.';
  $('review').disabled = n === 0 || local.size > 0;
  $('undo-all').hidden = n === 0;
}

function view() {
  const all = location.hash === '#all';
  $('all').hidden = broken || !all;
  $('common').hidden = broken || all;
  $('tab-all').setAttribute('aria-selected', String(all));
  $('tab-common').setAttribute('aria-selected', String(!all));
  if (!['', '#all', '#common'].includes(location.hash)) $(location.hash.slice(1))?.scrollIntoView();
}

async function load() {
  const c = await call('/api/admin/config');
  version = c.version;
  broken = !c.settings;
  document.querySelector('.tabs').hidden = broken;
  if (broken) { // somebody broke the file by hand
    $('file-line').textContent = 'The config file can\'t be read.';
    $('common').hidden = $('all').hidden = $('pending').hidden = true;
    if ($('review-dialog').open) $('review-dialog').close();
    const again = h('button', { class: 'btn btn--compact', type: 'button' }, 'Look again');
    again.addEventListener('click', async () => { const restore = busy(again, 'Looking…'); try { if (await load()) view(); else $('flash').focus(); } catch (e) { restore(); again.after(h('p', { class: 'msg msg--error', role: 'alert', text: words(e) })); } });
    fill($('top'), h('div', { class: 'notice notice--bad', role: 'alert', tabindex: '-1', id: 'flash' }, icon('alert'), h('div', {}, h('strong', { text: 'The config file is broken' }),
      h('ul', {}, c.problems.map((x) => h('li', { text: `${x.path ? `${x.path}: ` : ''}${x.message}` }))),
      h('p', { text: `Nothing was saved. The programs keep running with the last good version. Somebody with access to the server must repair the file; the version before the last save is beside it, with .previous at the end of its name.${changes.size ? ` Your ${plural(changes.size, 'change')} ${changes.size === 1 ? 'is' : 'are'} kept on this page until the file can be read again.` : ''}` })), again));
    return false;
  }
  ({ settings: base, writable, file, editable, warnings: baseWarnings } = c);
  base.problems = c.problems;
  if (!writable) file = 'the built-in config';
  fill($('file-line'), ...(writable ? ['File on the server: ', h('span', { class: 'code', text: file }), '. Nothing is saved while you type.'] : ['Built-in config.']));
  for (const [path, v] of [...changes]) if (same(v, at(base, path))) changes.delete(path);
  drawGroups();
  $('groups').dataset.shape = String(value(`${PW}.throttle.final.action`));
  top();
  update(true);
  return true;
}

// ---------- review and save ----------

const labelOf = (path) => labels.get(path) ?? labels.get(bare(path)) ?? null;
function changeLine(c, mine) {
  const name = labelOf(c.path);
  return h('li', {}, h('strong', { text: name ?? c.path }), name && h('small', { text: c.path }),
    h('dl', { class: 'change__values' }, h('dt', { text: 'Was' }), h('dd', { class: 'was', text: inWords(c.path, c.from) }), h('dt', { text: 'New' }), h('dd', { text: inWords(c.path, c.to) })),
    mine && h('small', { text: mine }));
}

let reviewed = [];
async function review(button, save) {
  const restore = busy(button, save ? 'Saving…' : 'Checking…');
  $('review-problem').hidden = true;
  const asked = Object.fromEntries(changes);
  let a;
  try {
    a = await call('/api/admin/config', { version, changes: asked, save });
  } catch (e) {
    restore();
    if (e.code === 'CONFIG-CHANGED') return conflict();
    const where = $('review-dialog').open ? $('review-problem') : $('pending-count');
    where.textContent = words(e);
    where.hidden = false;
    return;
  }
  restore();
  const dialog = $('review-dialog'), body = $('review-body');
  problems = a.problems;
  if (a.saved) {
    undoable = Object.keys(asked).map((path) => ({ path, from: at(base, path) ?? null }));
    changes.clear();
    dialog.close();
    flash = h('div', { class: 'notice notice--ok', role: 'status', tabindex: '-1', id: 'flash' }, icon('check'),
      h('div', {}, h('strong', { text: `Saved. ${plural(a.changes.length, 'setting')} changed.` }),
        h('p', { text: `${file} was replaced; the version before it is ${file}.previous. The showcase uses the new file within seconds, an app of your own when it reads the file again.` })),
      h('button', { class: 'btn btn--compact', type: 'button', onclick: back }, icon('undo'), 'Change back'));
    await load();
    $('flash').focus();
    return;
  }
  $('save').hidden = true;
  if (a.problems.length) {
    $('review-title').textContent = `${plural(a.problems.length, 'thing')} must be put right first`;
    fill(body, notice('bad', 'alert', h('strong', { text: 'The engine refuses these changes. Nothing was saved.' }),
      h('ul', { class: 'review-list' }, a.problems.map((x) => h('li', {}, h('strong', { text: labelOf(x.path) ?? (x.path && x.path !== 'shinkai' ? x.path : 'The config') }), `: ${plain(x.message)}.`)))),
    h('p', { class: 'review-note', text: 'The same words stand at each field. Change the value or undo it, then review again.' }));
  } else if (!a.changes.length) {
    $('review-title').textContent = 'Nothing would change';
    fill(body, h('p', { class: 'review-note', text: 'These values mean the same as what the file says now, so there is nothing to save. You can undo them.' }));
  } else {
    reviewed = a.changes;
    const weak = weaker(a.changes), old = (w) => baseWarnings.some((b) => b.path === w.path && b.message === w.message);
    const known = a.warnings.filter(old), fresh = a.warnings.filter((w) => !old(w));
    $('review-title').textContent = `Review ${plural(a.changes.length, 'change')}`;
    fill(body, 
      weak.length ? h('div', { class: 'notice notice--bad weak', role: 'alert' }, icon('warn'), h('div', {}, h('strong', { text: 'This makes signing in weaker' }), h('ul', { class: 'review-list' }, weak.map((w) => h('li', { text: w }))))) : false,
      h('ul', { class: 'changes' }, a.changes.map((c) => changeLine(c))),
      unsure(a.changes).length ? h('div', { class: 'notice engine-note' }, icon('info'), h('div', {}, h('strong', { text: 'Check these yourself' }), h('p', { text: `The console can't tell whether they make signing in weaker: ${unsure(a.changes).join(', ')}.` }))) : false,
      // What the engine says about the new config is a note: it also speaks up when a login gets stronger but could be stronger still.
      fresh.length ? h('div', { class: 'notice engine-note' }, icon('info'), h('div', {}, h('strong', { text: 'The engine notes about the new config' }), h('ul', { class: 'review-list' }, fresh.map((w) => h('li', { text: `${w.path ? `${w.path}: ` : ''}${w.message}` }))))) : false,
      known.length ? h('div', { class: 'review-note' }, 'As before, the engine advises:', h('ul', { class: 'review-list' }, known.map((w) => h('li', {}, w.path && h('code', { class: 'code', text: w.path }), w.path ? ` ${w.message}` : w.message)))) : false,
      h('p', { class: 'review-note', text: `Saving replaces ${file} on the server. The version before stays beside it as ${file}.previous. The showcase uses the new file within seconds, an app of your own when it reads the file again. Operators keep signing in here with password and authenticator, whatever this file says.` }));
    $('save').hidden = false;
    $('save').className = `btn ${weak.length ? 'btn--danger-solid' : 'btn--primary'}`;
    $('save').textContent = weak.length ? 'Save the weaker login' : `Save ${plural(a.changes.length, 'change')}`;
  }
  update();
  if (!dialog.open) dialog.showModal();
  (a.problems.length || !a.changes.length || weaker(a.changes).length ? $('review-back') : $('review-title')).focus();
}

// Somebody else saved first. What the person typed stays; they see what is different now and review again.
async function conflict() {
  const old = base, mine = new Map(changes);
  $('review-dialog').close();
  if (!await load()) return $('flash').focus();
  for (const [p, v] of mine) if (!same(v, at(base, p))) changes.set(p, v);
  const diff = [...new Set([...leaves(old), ...leaves(base)])].filter((p) => p !== 'problems' && !same(at(old, p), at(base, p)));
  flash = h('div', { class: 'notice notice--warn', role: 'alert', tabindex: '-1', id: 'flash' }, icon('warn'),
    h('div', {}, h('strong', { text: 'Somebody else saved the config while you were editing' }),
      h('p', { text: `Nothing of yours was saved, and ${changes.size ? `your ${plural(changes.size, 'change')} still ${changes.size === 1 ? 'waits' : 'wait'}` : 'your changes are now the same as theirs'}. Different now:` }),
      h('ul', { class: 'changes' }, diff.map((p) => changeLine({ path: p, from: at(old, p), to: at(base, p) }, [...mine.keys()].some((m) => under(m, p)) ? 'You changed this too. Yours will replace theirs if you save.' : null))),
      h('p', { text: 'Look at it, then review again.' })));
  top();
  update(true);
  $('flash').focus();
}

// Puts the values of before the last save back as changes, and reviews them at once. The notice stays until they are saved.
function back() {
  for (const { path, from } of undoable ?? []) put(path, from);
  update(true);
  review($('review'), false); // the saved file is live until this is saved too, so the review opens at once
}

$('review').addEventListener('click', () => review($('review'), false));
$('save').addEventListener('click', () => review($('save'), true));
$('review-back').addEventListener('click', () => $('review-dialog').close());
$('review-dialog').addEventListener('close', () => {
  const first = problems.map((x) => $(idOf(bare(x.path))) ?? $(`a-${bare(x.path).replaceAll('.', '-')}`)).find((e) => e && e.offsetParent);
  (first ?? $('review')).focus();
});
$('undo-all').addEventListener('click', () => { changes.clear(); local.clear(); problems = []; update(true); });
$('filter').addEventListener('input', filter);
addEventListener('hashchange', view);
addEventListener('beforeunload', (event) => { if (changes.size) event.preventDefault(); });

if (await boot()) {
  try {
    await load();
    ready();
    view();
  } catch (e) {
    $('boot').hidden = true;
    if (e.status !== 401) { $('work').hidden = false; $('common').hidden = true; fill($('top'), notice('bad', 'alert', h('strong', { text: 'The config could not be loaded' }), h('p', { text: words(e) }), h('button', { class: 'btn btn--compact', type: 'button', onclick: () => location.reload() }, 'Try again'))); }
  }
}
