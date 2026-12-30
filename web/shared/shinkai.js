// Shinkai login for browsers. Copy this file into your project: no dependencies, works with every framework.
//
//   const login = new Login();
//   let state = await login.start('identifier_password', { identifier, password });
//   // state.done: signed in. Otherwise ask for state.methods, then:
//   state = await login.step(method, typed);
//
// Every call throws a ShinkaiError if the server says no. The guide is .docs/frontend.md.

const text = new TextEncoder();
const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

export class ShinkaiError extends Error {
  constructor(status, error = {}) {
    super(error.title ?? 'Something went wrong');
    this.name = 'ShinkaiError';
    this.status = status;
    this.code = error.code ?? '';               // decide with this, show message
    this.retryAfter = error.meta?.retry_after;  // seconds, if waiting helps
  }
}

// --- The key of this browser. It can't be exported, not even by a script on this page. ---

function keys(mode, use) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('shinkai', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('keys', mode);
      const request = use(tx.objectStore('keys'));
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

async function makeKey() {
  const saved = () => keys('readonly', (s) => s.get('device'));
  const old = await saved();
  if (old) return old;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  try {
    await keys('readwrite', (s) => s.add(pair, 'device'));
    return pair;
  } catch (e) {
    return await saved() ?? Promise.reject(e);  // another tab was first: use its key
  }
}

let pair; // one promise, so two clicks don't make two keys
const deviceKey = () => (pair ??= makeKey().catch((e) => { pair = undefined; throw e; }));

async function sign(...lines) {
  const { privateKey } = await deviceKey();
  return base64url(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, text.encode(lines.join('\n'))));
}

// --- The login ---

export class Login {
  #base;
  #ticket = ''; // only in memory: after a reload the person starts again

  // base: only if the API has another address, such as the origin of your API
  constructor(base = '') { this.#base = base; }

  // fields: identifier and password; for a code identifier, and channel for phone_otp
  async start(method, fields = {}) {
    this.#ticket = '';
    const { publicKey } = await deviceKey();
    const key = base64url(await crypto.subtle.exportKey('raw', publicKey));
    const device = { type: 'web', key, signed_at: new Date().toISOString() };
    return this.#follow(await this.#signed('/v1/login', { method, ...fields, device }));
  }

  // typed is the code or the PIN. After a wrong one, call it again.
  async step(method, typed) {
    return this.#follow(await this.#withTicket('step', { method, [method === 'pin' ? 'pin' : 'code']: typed }));
  }

  // Sends a code, also "send again". sent false: too early, wait resend_after seconds.
  sendCode(method, channel) { return this.#withTicket('challenge', { method, channel }); }

  // For state.action "setup" with mfa_authenticator: secret and otpauth_url for the QR code.
  setup(method) { return this.#withTicket('setup', { method }); }

  // Who is signed in; null if nobody.
  async session() {
    try {
      return await this.#send('/v1/session');
    } catch (e) {
      if (e.status === 401) return null;
      throw e;
    }
  }

  #follow(answer) {
    this.#ticket = answer.ticket ?? '';
    if (!this.#ticket) return { done: true, recoveryCodes: answer.recovery_codes, mfaSetup: answer.mfa_setup };
    const { action, methods } = answer.next;
    return { done: false, action, methods, sent: answer.sent, resendAfter: answer.resend_after };
  }

  #withTicket(call, fields) { return this.#signed(`/v1/login/${call}`, { ticket: this.#ticket, ...fields }); }

  // Every call of a login is signed the same way: the name of the call, and the hash of the body exactly as it is sent.
  async #signed(path, fields) {
    const body = JSON.stringify(fields);
    const hash = base64url(await crypto.subtle.digest('SHA-256', text.encode(body)));
    return this.#send(path, body, { 'Device-Signature': await sign('shinkai' + path, hash) });
  }

  async #send(path, body, headers) {
    const res = await fetch(this.#base + path, {
      method: body ? 'POST' : 'GET', body, credentials: 'include', cache: 'no-store', redirect: 'error',
      headers: body ? { 'Content-Type': 'application/json', ...headers } : {},
    });
    const answer = await res.text();
    let json = null;
    try { json = answer ? JSON.parse(answer) : null; } catch { /* a proxy may answer with a page */ }
    if (!res.ok) throw new ShinkaiError(res.status, json?.errors?.[0]);
    // Without this, a page from a wrong address could look like "signed in".
    const login = path === '/v1/login' || path === '/v1/login/step';
    if (login && !(res.status === 200 && json?.session_id || res.status === 202 && json?.ticket) || path === '/v1/session' && !json?.session_id) {
      throw new ShinkaiError(res.status);
    }
    return json;
  }
}
