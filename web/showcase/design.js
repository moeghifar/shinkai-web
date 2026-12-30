// The design sheet: one template, drawn in light and in dark, with the contrast of each colour pair measured from the real tokens.
import { h } from './signin.js';

// fore, ground, what it is used for, and the contrast it needs
const pairs = [
  ['ink', 'surface', 'Text on panels', 4.5],
  ['ink', 'ground', 'Text on the page', 4.5],
  ['ink-2', 'surface', 'Quiet text on panels', 4.5],
  ['ink-2', 'ground', 'Quiet text on the page', 4.5],
  ['ink-2', 'sunken', 'Quiet text on sunken parts', 4.5],
  ['gold-text', 'surface', 'Links', 4.5],
  ['on-gold', 'gold-deep', 'Label of the gold button, at its foot', 4.5],
  ['on-gold', 'gold', 'Label of the gold button, at its top edge', 3],
  ['red', 'surface', 'Error text', 4.5],
  ['red', 'red-tint', 'Text on a red notice', 4.5],
  ['green', 'green-tint', 'Text on a green badge', 4.5],
  ['field-line', 'field', 'Border of a field', 3],
  ['gold', 'surface', 'Focus ring and step marks', 3],
  ['red-line', 'surface', 'Border of a wrong field', 3],
];

const light = (c) => { // relative luminance of an rgb() text
  const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const hex = (c) => `#${c.match(/[\d.]+/g).slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

for (const scheme of ['light', 'dark']) {
  const sheet = h('section', { class: `sheet ${scheme}`, 'aria-label': `${scheme} theme` });
  sheet.append(document.getElementById('sheet').content.cloneNode(true));
  document.getElementById('sheets').append(sheet);
  sheet.querySelector('[data-name]').textContent = scheme === 'light' ? 'Light' : 'Dark';

  const probe = sheet.appendChild(h('i', { hidden: true }));
  const colour = (token) => { probe.style.setProperty('color', `var(--${token})`); return getComputedStyle(probe).color; };
  sheet.querySelector('[data-pairs]').append(...pairs.map(([fore, ground, use, needs]) => {
    const f = colour(fore), g = colour(ground);
    const [hi, lo] = [light(f), light(g)].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    const chip = h('span', { class: 'chip', 'aria-hidden': 'true' }, 'Aa');
    chip.style.setProperty('color', f);
    chip.style.setProperty('background', g);
    return h('tr', {}, h('td', {}, chip), h('td', {}, use, h('small', {}, `${fore} ${hex(f)} on ${ground} ${hex(g)}`)),
      h('td', { class: ratio < needs ? 'fails' : '' }, `${(Math.floor(ratio * 100) / 100).toFixed(2)} : 1`, h('small', {}, ratio < needs ? `below ${needs}` : `needs ${needs}`)));
  }));
  probe.remove();

  const bar = (n) => { const i = h('i'); i.style.setProperty('width', `${n}px`); return h('div', {}, i, String(n)); };
  sheet.querySelector('[data-space]').append(...[4, 6, 8, 12, 16, 20, 24, 32, 40].map(bar));
  const corner = (n, what) => { const i = h('i'); i.style.setProperty('border-radius', `${n}px`); return h('div', {}, i, `${n} ${what}`); };
  sheet.querySelector('[data-radii]').append(corner(6, 'badge'), corner(10, 'control'), corner(14, 'box'), corner(18, 'panel'));
}
