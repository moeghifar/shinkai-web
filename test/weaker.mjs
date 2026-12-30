// Which changes the console calls weaker. Needs only node.
import assert from 'node:assert/strict';
import { looser } from '../web/admin/weaker.js';

const pw = 'methods.identifier_password';
const weaker = [
  [`${pw}.min_len`, 15, 8], [`${pw}.blocklist`, ['a', 'b'], ['a']], [`${pw}.blocklist`, ['a'], null],
  [`${pw}.hash.iterations`, 600000, 1000], [`${pw}.throttle.lock_after`, 10, 0], [`${pw}.throttle.lock_after`, 10, 50],
  [`${pw}.throttle.delays`, ['10m0s', '1h0m0s'], ['10m0s']], [`${pw}.throttle.delays`, ['10m0s'], ['1s']],
  [`${pw}.throttle.final.action`, 'lock', 'wait'], ['methods.email_otp.digits', 6, 4], ['methods.email_otp.ttl', '10m0s', '1h0m0s'],
  ['methods.pin.min_length', 6, 4], ['methods.mfa_authenticator.skew_steps.back', 1, 9],
  ['rate_limit.login_per_ip', '60/1m0s', '1000/1m0s'], ['rate_limit.login_per_ip', '60/1m0s', '60/1s'],
  ['session.max_age', '24h0m0s', '720h0m0s'], ['notices.send.pin_changed', true, false], ['mfa.migration', null, { grace_days: 30 }],
];
for (const [p, a, b] of weaker) {
  assert.equal(looser(p, a, b), true, `${p}: ${a} to ${b} is weaker`);
  if (p !== 'mfa.migration') assert.equal(looser(p, b, a), false, `${p}: ${b} to ${a} is not weaker`);
}
assert.equal(looser('service_name', 'A', 'B'), false);
for (const p of [`${pw}.hash.algorithm`, 'mfa.methods', 'mfa.confirm', 'methods.something_new.level']) assert.equal(looser(p, 'a', 'b'), null, `${p}: nobody can tell`);
console.log('weaker ok');
