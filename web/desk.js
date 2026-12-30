// The desk. The server checks every call again: hiding something here protects nothing.
const $ = (id) => document.getElementById(id);
let id = '', email = '';

async function call(path, body = {}) {
  const res = await fetch(path, {
    method: 'POST', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const answer = await res.json().catch(() => ({}));
  if (res.ok) return answer;
  const error = answer.errors?.[0] ?? {};
  if (res.status === 401) location.assign('/');
  throw Object.assign(new Error(error.title ?? 'Something went wrong'), { code: error.code, detail: error.detail });
}

const words = {
  'ACCOUNT-NOT-FOUND': 'No account has this email. Check the spelling: it must be written in full.',
  'DESK-TAKEN': 'This email already has an account. Find it instead.',
  'DESK-FORBIDDEN': 'Your account may not use the desk.',
  'MFA-REQUIRED': 'Sign in again with your authenticator app to use the desk.',
};

let busy = false;
async function run(act) {
  if (busy) return;
  busy = true;
  const buttons = [...document.querySelectorAll('#work button')];
  for (const b of buttons) b.disabled = true;
  $('problem').textContent = '';
  $('note').textContent = '';
  try {
    await act();
  } catch (e) {
    $('problem').textContent = words[e.code] ?? (e instanceof TypeError ? 'No connection to the server. Check your network and try again.' : e.detail ? `${e.message}: ${e.detail}` : `${e.message}.`);
    $('problem').scrollIntoView({ block: 'nearest' });
  } finally {
    busy = false;
    for (const b of buttons) b.disabled = false;
  }
}

function showPerson(p, name) {
  id = p.id;
  email = name;
  $('who').value = name;
  $('person-name').textContent = name;
  const date = (d) => new Date(d).toLocaleDateString([], { dateStyle: 'medium' });
  const state = p.status !== 'active' ? p.status : p.blocked ? 'blocked after wrong tries' : 'active';
  const rows = [
    ['State', state, state !== 'active'], ['Signed in now', p.sessions ? `on ${p.sessions} ${p.sessions === 1 ? 'device' : 'devices'}` : 'no'],
    ['Authenticator', p.mfa ? 'yes' : 'none yet'], ['PIN', p.pin ? 'yes' : 'none'],
    ['Added', date(p.created_at)], ['First login', p.first_login_at ? date(p.first_login_at) : 'not yet'], ['Account', p.id],
  ];
  $('facts').replaceChildren(...rows.flatMap(([k, v, bad]) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = k;
    dd.textContent = v;
    if (bad) dd.className = 'blocked';
    return [dt, dd];
  }));
  $('person').hidden = false;
}

const asks = {
  'reset-mfa': ['Remove the authenticator?', 'Only do this when you are sure who is asking. Whoever knows the password can then add their own authenticator.', 'Remove authenticator', 'Authenticator removed.'],
  'reset-pin': ['Remove the PIN?', 'Only do this when you are sure who is asking. Whoever knows the password can then choose a new PIN.', 'Remove PIN', 'PIN removed.'],
  unlock: [null, null, null, 'Unlocked. The person can sign in again.'],
};

function sure([title, text, yes]) {
  if (!title) return Promise.resolve(true);
  $('sure-title').textContent = title;
  $('sure-text').textContent = `${email}. ${text}`;
  $('sure-yes').textContent = yes;
  const dialog = $('sure');
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((done) => dialog.addEventListener('close', () => done(dialog.returnValue === 'yes'), { once: true }));
}

for (const b of document.querySelectorAll('[data-action]')) {
  b.addEventListener('click', async () => {
    const action = b.dataset.action, target = id, name = email;
    if (!await sure(asks[action])) return;
    run(async () => {
      showPerson(await call(`/api/people/${target}/${action}`), name);
      $('note').textContent = `${asks[action][3]}`;
    });
  });
}

$('find').addEventListener('submit', (event) => {
  event.preventDefault();
  $('person').hidden = true;
  const who = $('who').value.trim();
  run(async () => { showPerson(await call('/api/people/find', { identifier: who }), who); $('person-name').focus(); });
});

$('add').addEventListener('submit', (event) => {
  event.preventDefault();
  const address = $('email').value.trim();
  const password = $('new-password').value;
  run(async () => {
    try {
      showPerson(await call('/api/people/', { email: address, password }), address);
      $('add').reset();
      $('note').textContent = `Added ${address}.`;
    } finally {
      $('new-password').value = '';
    }
  });
});

const me = await fetch('/api/me', { cache: 'no-store' });
if (me.status === 401) location.replace('/');
else if (me.ok && (await me.json()).operator) { $('work').hidden = false; $('who').focus(); }
else $('problem').textContent = 'Your account may not use the desk. Whoever runs this service can add your email to OPERATORS.';
