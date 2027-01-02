// Writes docs/e2e.md from the results of test/tour.mjs: one part for each call or module, every check with its video.
//   ENGINE='main 31890c7' node test/tour-doc.mjs results.json [more.json] > docs/e2e.md
import { readFileSync } from 'node:fs';
const all = process.argv.slice(2).flatMap((f) => JSON.parse(readFileSync(f, 'utf8')));
const videos = all.filter((r) => r.scenario).sort((a, b) => a.video.localeCompare(b.video));
const checks = all.filter((r) => !r.scenario);
const parts = [
  ['The login API', ['GET /v1/login/options', 'POST /v1/login', 'POST /v1/login/setup', 'POST /v1/login/step']],
  ['The session', ['GET /v1/session']],
  ['Messages', ['Messages']],
  ['The sign-in page', ['Sign-in page']],
  ['The console', ['GET /api/me', 'GET /api/admin/dashboard', 'Activity', 'GET /api/admin/overview', 'POST /api/admin/people/find', 'POST /api/admin/people', 'POST /api/admin/people/:id/unlock', 'POST /api/admin/people/:id/reset-mfa', 'GET /api/admin/config', 'POST /api/admin/config', 'Console']],
  ['The showcase', ['GET /api/app', 'GET /api/showcase', 'POST /api/showcase/person', 'Design']],
];
const known = parts.flatMap((p) => p[1]);
const rest = [...new Set(checks.map((c) => c.api))].filter((a) => !known.includes(a));
if (rest.length) parts.push(['Other', rest]);
const passed = checks.filter((c) => c.ok).length;
const out = [];
out.push('# End-to-end test', '',
  `Every feature used once in a real browser, as a person would, against a real engine, database and mail server. Each run is filmed: the videos have an id, and every result below names the video that shows it.`, '',
  `**Result: ${passed} of ${checks.length} checks passed** in ${videos.length} videos${process.env.ENGINE ? `, with the engine at ${process.env.ENGINE}` : ''}${process.env.DAY ? `, on ${process.env.DAY}` : ''}. Browser: Chromium. Not covered: Firefox, Safari, real phones, screen readers.`, '',
  'Run it again: `TOUR=/some/folder PLAYWRIGHT=… CHROME=… test/run.sh`, then `node test/tour-doc.mjs /some/folder/results.json > docs/e2e.md`. The script is [test/tour.mjs](../test/tour.mjs). The videos are not kept in the repository: the run writes them into the folder, as `V01-first-sign-in.mp4` and so on.', '',
  '## Videos', '', '| Id | Shows | Result |', '|---|---|---|',
  ...videos.map((v) => `| ${v.video} | ${v.title} | ${v.ok ? 'passed' : `**failed**: ${v.error}`} |`), '');
for (const [title, apis] of parts) {
  const here = apis.filter((a) => checks.some((c) => c.api === a));
  if (!here.length) continue;
  out.push(`## ${title}`, '');
  for (const api of here) {
    const list = checks.filter((c) => c.api === api);
    const bad = list.filter((c) => !c.ok).length;
    out.push(`### ${/^(GET|POST) /.test(api) ? `\`${api}\`` : api}`, '',
      `${bad ? `**${bad} of ${list.length} checks failed.**` : list.length === 1 ? 'Passed.' : `All ${list.length} checks passed.`}`, '',
      ...list.map((c) => `- ${c.ok ? '' : '**Failed:** '}${c.what}${c.ok ? '' : ` (${c.error})`} (${c.video})`), '');
  }
}
console.log(out.join('\n'));
