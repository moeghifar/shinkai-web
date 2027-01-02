// What both showcase pages need to know about the server, and the start page's short summary of it.
import { h, ways, signIn } from './signin.js';

export const about = () => fetch('/api/showcase', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))));

const short = (m) => ways[m]?.short ?? m;
const second = { required: ', then a second step for everybody', optional: ', then a second step for people who have set one up' };
// One sign-in way of the config in plain words.
export const inWords = (o) => o.steps.map(short).join(', then ') + (second[o.mfa] ?? '');

const list = document.getElementById('about');
const row = (k, ...v) => h('div', {}, h('dt', {}, k), h('dd', {}, v));
function load() {
  list.replaceChildren(row('Config', 'Asking the server…'));
  about().then((a) => list.replaceChildren(
    row('App name', a.service_name),
    ...a.options.map((o, i) => row(a.options.length > 1 ? `Way ${i + 1}` : 'Sign-in', inWords(o).replace(/^./, (c) => c.toUpperCase()))),
    row('Session', `ends after ${a.access_ttl.replace(/(\d+)h0m0s|(\d+)m0s/, (_, hours, min) => (hours ? `${hours} h` : `${min} min`))}`),
    row('Config version', h('span', { class: 'code' }, a.version)),
  ), () => {
    const again = h('button', { class: 'btn btn--compact', type: 'button', onclick: load }, 'Try again');
    list.replaceChildren(row('Config', 'The server did not answer.', again));
    if (document.activeElement === document.body) again.focus({ preventScroll: true }); // pressed "Try again": the focus stays on it
  });
}
if (list) load();

// The picture on the start page is the real page code with fixed answers: no call leaves it.
const shot = document.getElementById('hero-shot');
if (shot) {
  const never = new Promise(() => {});
  signIn(shot, { login: { start: () => never, step: () => never, session: async () => null }, app: 'Kopi Senja', heading: 'h2', focus: false })
    .use({ first_steps: ['identifier_password'], identifiers: ['email'] }).begin();
}
