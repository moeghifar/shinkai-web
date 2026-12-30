// The gallery: every state of the sign-in, drawn by the real module. The login here is made of fixed answers,
// so no call leaves this page.
import { signIn, h } from './signin.js';
import { ShinkaiError } from './shinkai.js';

const never = new Promise(() => {});
const start = Date.now(); // the clocks stand still: a picture of a moment
const key = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const login = {
  start: () => never, step: () => never,
  sendCode: async () => ({ sent: true, resend_after: 42 }),
  setup: async () => ({ secret: key, otpauth_url: `otpauth://totp/Kopi%20Senja?secret=${key}&issuer=Kopi%20Senja&algorithm=SHA1&digits=6&period=30` }),
  session: async () => null,
};
const signedIn = { ...login, session: async () => ({ account_id: '01a2c686-84e8-7599-b356-72d5d82207c7', methods: ['identifier_password', 'mfa_authenticator'], expires_at: new Date(start + 52 * 60000).toISOString() }) };
const codes = ['452WS-JZIXS-HIW2K-H6VKG-TYCULM', 'ZAM3Y-NZXIX-XOWQK-ZJ34J-AMEF3A', 'JHSKL-J3T73-Y6GFE-TFA7J-IT2S4U', 'QD277-6ABUD-6INNT-Y6EG7-APUX4A', '2XPYT-35X4J-WVJLV-LCUOH-FQJRQA',
  '7N4IP-QOXQU-OFQ3I-32UJK-BIN5ZY', 'MQOHT-NTDLD-NASWU-ZUWPW-5M7BJM', 'TXHOJ-W2EHT-UBQ7V-HIXOI-WPONIU', 'A5THO-G2NCC-27EKH-MCYP3-YNCEQA', 'OPDFQ-VNNWU-O6IM4-XL6DP-D5MFSI'];

const password = { first_steps: ['identifier_password'], identifiers: ['email'] };
const both = { first_steps: ['identifier_password', 'email_otp'], identifiers: ['email'] };
const as = (ui) => { ui.use(password).fill('ani@example.com', ''); return ui; };
const next = (action, ...methods) => ({ done: false, action, methods });

// name, when the engine shows it, and how to get the module there
const states = [
  ['Password', 'The first form when the config starts with a password.', (ui) => ui.use(password).begin()],
  ['Wrong password', 'The engine answers 401. It says the same for an unknown address, and so does the page.', (ui) => as(ui).fail(new ShinkaiError(401, { code: 'LOGIN-INVALID' }))],
  ['Paused after too many tries', 'The engine answers 429 with the seconds to wait, also when the tries were right but too fast. The button counts them down.', (ui) => as(ui).fail(new ShinkaiError(429, { code: 'LOGIN-RATE-LIMITED', meta: { retry_after: 76 } }))],
  ['Two ways to start', 'The config has more than one way to sign in. The first one leads; the others are one link away.', (ui) => ui.use(both).begin()],
  ['Start with a code', 'A way of the config that starts with a code by email, without a password.', (ui) => ui.use(both).begin('email_otp')],
  ['Code by email', 'After the engine has sent a code. It may be sent again when the countdown ends.', (ui) => as(ui).follow({ ...next('verify', 'email_otp'), sent: true, resendAfter: 42 })],
  ['Code by message', 'The same for a code by SMS or WhatsApp.', (ui) => as(ui).follow({ ...next('verify', 'phone_otp'), sent: true, resendAfter: 42 })],
  ['New PIN', 'The config asks for a PIN and this person has none yet.', (ui) => as(ui).follow(next('setup', 'pin'))],
  ['PIN', 'Every later sign-in of a person with a PIN.', (ui) => as(ui).follow(next('verify', 'pin'))],
  ['Add an authenticator', 'A second step is required and this person has none yet. At phone size the app on the same phone leads, and the QR code comes second.', (ui) => as(ui).follow(next('setup', 'mfa_authenticator'))],
  ['Authenticator code', 'Every later sign-in of a person with an authenticator. The recovery code is one link away.', (ui) => as(ui).follow(next('verify', 'mfa_authenticator', 'recovery_code'))],
  ['Recovery code', 'The phone is lost: one of the saved codes stands in for it, once.', (ui) => as(ui).follow(next('verify', 'recovery_code'))],
  ['Choose a way', 'The engine accepts more than one way for the next step and none of them is an authenticator.', (ui) => as(ui).follow(next('verify', 'pin', 'email_otp'))],
  ['Recovery codes to save', 'Once, right after an authenticator was added. The sign-in is already done.', (ui) => as(ui).follow({ done: true, recoveryCodes: codes })],
  ['Signed in', 'After the last step, and whenever somebody with a session opens the page.', (ui) => as(ui).follow({ done: true }), signedIn],
  ['Waiting for the server', 'Only when the first answer takes longer than 200 ms.', (ui) => { ui.boot(); }, { ...login, session: () => never }],
  ['No connection', 'The server can\'t be reached when the page opens.', (ui) => ui.boot(), login, () => Promise.reject(new Error('offline'))],
];

const slug = (name) => name.toLowerCase().replaceAll(/[^a-z]+/g, '-');
$('jump').append(...states.map(([name]) => h('a', { href: `#${slug(name)}` }, name)));
for (const [name, when, draw, answers = login, options] of states) {
  const frames = ['light', 'dark'].map((scheme) => {
    const root = h('div');
    draw(signIn(root, { login: answers, app: 'Kopi Senja', heading: 'h3', focus: false, clock: () => start, options }));
    return h('figure', { class: `frame ${scheme}` },
      h('figcaption', {}, scheme === 'light' ? 'Light' : 'Dark'),
      h('div', { class: 'si-page', inert: true }, h('div', { class: 'si-stage' }, root)));
  });
  $('states').append(h('section', { class: 'state', id: slug(name), 'aria-labelledby': `${slug(name)}-t` },
    h('h2', { id: `${slug(name)}-t` }, name), h('p', {}, when), h('div', { class: 'frames' }, frames)));
}
for (const radio of document.querySelectorAll('[name=size]')) {
  radio.addEventListener('change', () => { $('main').dataset.size = radio.value; });
}
function $(id) { return document.getElementById(id); }
