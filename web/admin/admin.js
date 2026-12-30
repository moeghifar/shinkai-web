// What both pages of the console share. The server checks every call again: hiding something here protects nothing.
export const $ = (id) => document.getElementById(id);

// h('p', { class: 'msg', text: 'Hello' }, child, …): elements without HTML from text.
export function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(2).filter((kid) => kid != null && kid !== false && kid !== ''));
  return e;
}

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(document.createElementNS('http://www.w3.org/2000/svg', 'use'));
  svg.firstChild.setAttribute('href', `#i-${name}`);
  return svg;
}

// Like replaceChildren, but leaves out what a condition switched off.
export function fill(node, ...kids) {
  node.replaceChildren(...kids.flat().filter((kid) => kid != null && kid !== false && kid !== ''));
}

export const notice = (kind, iconName, ...kids) => h('div', { class: `notice notice--${kind}` }, icon(iconName), h('div', {}, ...kids));

export class Refused extends Error {
  constructor(status, error = {}) {
    super(error.title ?? 'Something went wrong');
    this.status = status;
    this.code = error.code ?? '';
    this.detail = error.detail ?? '';
  }
}

// GET without body, POST with one. Throws Refused, or TypeError without a connection.
export async function call(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST', cache: 'no-store', redirect: 'error',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const answer = await res.json().catch(() => ({}));
  if (res.ok) return answer;
  if (res.status === 401) gate('signin');
  throw new Refused(res.status, answer.errors?.[0]);
}

const said = {
  'ACCOUNT-NOT-FOUND': 'No account has this address. Check the spelling: it must be written in full.',
  'DESK-TAKEN': 'This address already has an account. Find it instead.',
  'DESK-FORBIDDEN': 'Your account may not use the console.',
  'DESK-VALIDATION': 'The server did not accept this. Check what you typed.',
  'MFA-REQUIRED': 'Sign in again with your authenticator app to go on.',
  'SESSION-INVALID': 'You are no longer signed in.',
  'CONFIG-NOT-SAVED': 'The server could not write the config file. Nothing was changed. Whoever runs the server must check that the program may write to the folder of the file.',
  'CONFIG-READONLY': 'The built-in config can\'t be changed.',
};
export function words(e) {
  if (e instanceof TypeError) return 'No connection to the server. Nothing was changed. Check your network and try again.';
  return said[e.code] ?? (e.detail ? `${e.message}: ${e.detail}.` : `${e.message}.`);
}

// The pressed button says what happens, and can't be pressed twice. Returns how to put it back.
export function busy(button, doing) {
  const kids = [...button.childNodes];
  button.replaceChildren(doing);
  button.setAttribute('aria-busy', 'true');
  button.disabled = true;
  return () => { button.replaceChildren(...kids); button.removeAttribute('aria-busy'); button.disabled = false; };
}

const gates = {
  signin: ['Sign in to use the console', 'The console is for operators. Sign in with your password and your authenticator app, then come back here from your account page.', 'Sign in'],
  stranger: ['This account is not an operator', 'Only the addresses named in OPERATORS on the server may use the console, and only after signing in with an authenticator app. If that is you, sign in again with your second step.', 'Go to your account'],
  offline: ['No connection to the server', 'The console could not be loaded. Check your network, then try again.', ''],
};
export function gate(kind) {
  const [title, text, link] = gates[kind];
  for (const id of ['work', 'state', 'pending', 'boot']) if ($(id)) $(id).hidden = true;
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  $('gate-title').textContent = title;
  $('gate-text').textContent = text;
  $('gate-link').textContent = link;
  $('gate-link').hidden = !link;
  $('gate-retry').hidden = Boolean(link);
  $('gate').hidden = false;
  $('gate-title').focus();
}

// Who is using the console. Returns null, and shows why, if nobody may.
export async function boot() {
  $('gate-retry').addEventListener('click', () => location.reload());
  try {
    const res = await fetch('/api/me', { cache: 'no-store' });
    if (res.status === 401) return gate('signin'), null;
    const me = res.ok ? await res.json() : {};
    if (!me.operator) return gate(res.ok ? 'stranger' : 'offline'), null;
    $('me-email').textContent = me.email;
    $('me-letter').textContent = me.email[0].toUpperCase();
    $('me').hidden = false;
    $('service').textContent = me.service_name;
    $('service').hidden = !me.service_name || me.service_name === 'Shinkai'; // beside "Shinkai Admin" it would say the same twice
    return me;
  } catch {
    return gate('offline'), null;
  }
}

export function ready() {
  $('boot').hidden = true;
  $('work').hidden = false;
}
