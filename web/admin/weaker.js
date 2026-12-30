// Is a changed setting weaker than before? true, false, or null if only a person can tell.
// The engine sends the old and the new value of every changed setting, with the defaults filled in.

export function seconds(go) {
  let s = 0, any = false;
  for (const [, n, u] of String(go).matchAll(/([\d.]+)(ms|h|m|s)/g)) { s += n * { h: 3600, m: 60, s: 1, ms: 0.001 }[u]; any = true; }
  return any ? Math.round(s * 1000) / 1000 : NaN;
}

function size(v) {
  if (typeof v === 'number') return v;
  const rate = /^(\d+)\/(.+)$/.exec(v);
  return rate ? rate[1] / seconds(rate[2]) : seconds(v);
}

// The end of a path, and what is weaker there.
const HIGHER = /(\.tries_per_delay|\.tries_per_code|\.new_logins|_otp\.(ttl|per_day)|\.ticket_ttl|^session\.(access_ttl|max_age|retry_window|device_clock_skew|aal2_max_age|max_devices\.\w+)|^cache\.session_ttl|\.period|\.skew_steps\.(back|ahead)|^rate_limit\.\w+|\.grace_(days|logins))$/;
const LOWER = /(\.min_len|\.min_length|\.digits|\.hash\.(iterations|ln|p)|\.delays|\.resend_after|\.reset_after|\.final\.wait|\.min_answer_time)$/;
const HARMLESS = /^(service_name|i18n|cache\.session_max|notices\.(repeat_after|per_day))(\.|$)|\.(max_len|max_length|max_parallel|max_wait)$/;

export function looser(path, from, to) {
  if (HARMLESS.test(path)) return false;
  if (/^notices\.send\./.test(path)) return from !== false && to === false;
  if (path.endsWith('.lock_after')) return from !== 0 && (to === 0 || to > from); // 0 = never
  if (path.endsWith('.final.action')) return from === 'lock' && to === 'wait';
  if (path.endsWith('.blocklist')) return (from ?? []).some((x) => !(to ?? []).includes(x));
  if (path === 'mfa.migration') return from == null || (to == null ? false : null);
  const higher = HIGHER.test(path);
  if (!higher && !LOWER.test(path)) return null;
  const a = [from].flat().map(size), b = [to].flat().map(size);
  if ([...a, ...b].some(Number.isNaN)) return null;
  if (higher) return b[0] > a[0];
  return b.length < a.length || b.some((x, i) => x < (a[i] ?? 0));
}
