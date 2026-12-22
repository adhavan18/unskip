import { countWords, reportHistory, shortReason, verdictHeading } from './report.js';

const esc = (value) => String(value ?? 'not recorded').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const href = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['github.com', 'sonarcloud.io'].includes(url.hostname)
      ? url.href : undefined;
  } catch {
    return undefined;
  }
};
const link = (url, label) => href(url) ? `<a href="${esc(href(url))}">${esc(label)}</a>` : esc(label);
const location = (run) => run?.file ? `${run.file}${run.line === undefined ? '' : `:${run.line}`}` : 'not recorded';
const name = (item) => item.run?.title ?? 'not recorded';
const number = (value) => typeof value === 'number' ? new Intl.NumberFormat('en-US').format(value) : value;
const phrase = (count, singular, plural = `${singular}s`) => countWords(number(count), singular, plural);
const proof = (item) => {
  const history = item.history;
  const historySentence = reportHistory(history);
  const historyText = historySentence ? ` ${esc(historySentence)}` : '';
  const reach = item.check?.reach > 0 ? ` Runs ${number(item.check.reach)} lines that no other test runs.` : '';
  const result = item.check?.scope === 'repair' ? `Repaired. Without the repair this test fails, and none of the other ${number(item.check.suiteSize ?? 0)} tests noticed the bug.` : item.check?.onlyThisTest > 0
    ? `Noticed ${number(item.check.caught)} of ${number(item.check.tried ?? 'not recorded')} planted bugs, and no other test noticed it.`
    : item.check ? `Noticed ${number(item.check.caught ?? 'not recorded')} of ${number(item.check.tried ?? 'not recorded')} planted bugs.`
      : item.realFix ? 'The product bug was repaired.' : 'Bug check not recorded.';
  return [result, reach.trim(), historyText.trim()].filter(Boolean).map(esc).join('<br>');
};
const clock = (ms, zone) => ms === undefined ? 'not recorded' : new Intl.DateTimeFormat('en', {
  timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(ms);

function timeline(data) {
  const valid = data.events
    .map((event) => ({ event, ms: Date.parse(event.at) }))
    .filter((item) => Number.isFinite(item.ms));
  if (!valid.length) return '<p>Timeline not recorded.</p>';
  const min = Math.min(...valid.map((item) => item.ms));
  const max = Math.max(...valid.map((item) => item.ms));
  const span = Math.max(1, max - min);
  const x = (ms) => 24 + (ms - min) / span * 952;
  const merges = valid.filter(({ event }) => event.type === 'merged');
  const marks = valid.map(({ event, ms }) => {
    const px = x(ms);
    if (event.type === 'judged') return `<line x1="${px}" y1="35" x2="${px}" y2="52" stroke="currentColor"/>`;
    if (event.type === 'merged') {
      const close = merges.some(({ event: otherEvent, ms: other }) =>
        otherEvent !== event && Math.abs(x(other) - px) < 9);
      return close
        ? `<line x1="${px}" y1="20" x2="${px}" y2="54" stroke="currentColor" stroke-width="1"/>`
        : `<path d="M${px} 25 l7 7 -7 7 -7 -7z" fill="currentColor"/>`;
    }
    if (event.type === 'refused') return `<path d="M${px} 24 l8 15 h-16z" fill="none" stroke="currentColor"/>`;
    return '';
  }).join('');
  const pauses = data.pauses.map((pause) => {
    const a = Date.parse(pause.at);
    const next = data.events.slice(data.events.indexOf(pause) + 1)
      .find((event) => event.type === 'continued' || event.type === 'night-end');
    const b = Date.parse(next?.at);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return '';
    return `<rect x="${x(a)}" y="8" width="${Math.max(2, x(b) - x(a))}" height="36" fill="currentColor" opacity=".12"/>`;
  }).join('');
  const stopLabels = data.stops.map((stop) =>
    `<text x="${x(stop.start ?? min)}" y="14">stopped ${esc(clock(stop.start, data.timeZone))}, ` +
    `back ${esc(clock(stop.end, data.timeZone))}</text>`).join('');
  const segments = [];
  let cursor = 24;
  for (const stop of data.stops) {
    const left = x(stop.start ?? min);
    const right = x(stop.end ?? max);
    if (left > cursor) {
      segments.push(`<line x1="${cursor}" y1="32" x2="${left}" y2="32" stroke="currentColor"/>`);
    }
    cursor = Math.max(cursor, right);
  }
  if (cursor < 976) {
    segments.push(`<line x1="${cursor}" y1="32" x2="976" y2="32" stroke="currentColor"/>`);
  }
  const hourMarks = [];
  for (let ms = Math.ceil(min / 3600000) * 3600000; ms <= max; ms += 3600000) {
    const hour = new Intl.DateTimeFormat('en', { timeZone: data.timeZone, hour: '2-digit', hourCycle: 'h23' }).format(ms);
    hourMarks.push(
      `<line x1="${x(ms)}" y1="32" x2="${x(ms)}" y2="39" stroke="currentColor"/>` +
      `<text x="${x(ms)}" y="72">${esc(hour)}:00</text>`,
    );
  }
  const legendItems = [];
  if (valid.some(({ event }) => event.type === 'judged')) legendItems.push('Ticks: judged tests.');
  if (merges.length) legendItems.push('Diamonds: merges.');
  if (valid.some(({ event }) => event.type === 'refused')) legendItems.push('Triangles: refusals.');
  if (pauses) legendItems.push('Shading: pauses.');
  const legend = legendItems.length
    ? `<p class="legend">${esc(legendItems.join(' '))}</p>` : '';
  return `<div class="timeline-scroll">
    <svg class="timeline" viewBox="0 0 1000 82" role="img"
      aria-labelledby="timeline-title timeline-desc">
      <title id="timeline-title">Night timeline</title>
      <desc id="timeline-desc">${esc(legendItems.join(' '))}</desc>
      ${pauses}${segments.join('')}${marks}${hourMarks.join('')}${stopLabels}
    </svg>
  </div>${legend}`;
}

export function renderHtml(data) {
  const title = `${data.project} - night shift report`;
  const count = number(data.merged.length);
  const realFixes = data.fixCount ? ` ${phrase(data.fixCount, 'of them after a repair', 'of them after repairs')}.` : '';
  const uniqueCatches = data.uniqueCatchCount
    ? ` ${phrase(data.uniqueCatchCount, 'of them catches', 'of them catch')} planted bugs that no other test notices.` : '';
  const headline = count
    ? `${phrase(data.merged.length, 'test is', 'tests are')} back at work.${realFixes || uniqueCatches}`
    : `Nothing was merged tonight.${data.commonVerdict ? ` Most finished tests were ${data.commonVerdict.replaceAll('-', ' ')}.` : ''}`;
  const alone = data.alone ? `<p>${phrase(data.alone, 'of them guards', 'of them guard')} code that no other test runs.</p>` : '';
  const callItems = data.decisions.map((item, index) => {
    const quote = item.event.quote ? ` “${esc(item.event.quote)}”` : '';
    const pr = item.kind === 'pull-request'
      ? ` ${link(item.event.url, `PR ${item.event.number ?? 'not recorded'}`)}` : '';
    const answers = item.kind === 'contested' && Array.isArray(item.event.answers)
      ? item.event.answers.map((answer) => `<br>${esc(answer)}`).join('') : '';
    return `<li><strong>${esc(name(item))} · ${esc(location(item.run))}</strong><br>` +
      `${esc(item.question)}` + answers +
      (quote ? `<br><code>${esc(item.event.quote)}</code>` : '') + `${pr ? `<br>${pr}` : ''}</li>`;
  });
  const calls = callItems.length
    ? `<ol>${callItems.slice(0, 8).join('')}</ol>` +
      (callItems.length > 8
        ? `<details><summary>${callItems.length - 8} more decisions</summary>` +
          `<ol start="9">${callItems.slice(8).join('')}</ol></details>` : '')
    : '<p>Nothing needs a decision.</p>';
  const strength = (item) => {
    if (item.realFix) return 3;
    if (item.check?.onlyThisTest > 0) return 2;
    return item.check?.caught > 0 ? 1 : 0;
  };
  const ordered = [...data.merged].sort((a, b) => strength(b) - strength(a));
  const shownDiffs = new Set();
  const row = (item, index) => {
    const exampleLocation = Boolean(item.example?.file) && item.example.file === data.target?.builtFile
      ? 'in the built parser' : `${item.example?.file ?? item.run?.file ?? 'not recorded'}:${item.example?.line ?? item.run?.line ?? 'not recorded'}`;
    const shortBuiltLine = Boolean(item.example?.file) && item.example.file === data.target?.builtFile && Math.min(String(item.example?.before ?? '').trim().length, String(item.example?.after ?? '').trim().length) < 25;
    const showDiff = Boolean(item.example) && !shortBuiltLine && index < 3 && !shownDiffs.has(exampleLocation);
    if (showDiff) shownDiffs.add(exampleLocation);
    const example = showDiff
      ? `<p class="small">${esc(exampleLocation)}</p>` +
        `<pre><code>- ${esc(item.example.before)}\n+ ${esc(item.example.after)}</code></pre>`
      : '';
    const pr = link(item.pr?.url, `PR ${item.pr?.number ?? 'not recorded'}`);
    const reason = item.realFix
      ? `<br>${esc(item.judged?.why ?? 'The judge found a product bug.')}` : '';
    const line = item.run?.line === undefined ? '' : `line ${number(item.run.line)}`;
    return `<li><strong>${esc(name(item))}</strong> · ${esc(line)} · ${pr}` +
      `<br>${proof(item)}${item.example ? `<br>${esc(exampleLocation)}` : ''}${example}${reason}</li>`;
  };
  const groupedRows = (items, offset = 0) => {
    const groups = new Map();
    items.forEach((item, index) => {
      const file = item.run?.file ?? 'not recorded';
      groups.set(file, [...(groups.get(file) ?? []), row(item, offset + index)]);
    });
    return [...groups].map(([file, rows]) => `<h3 class="small">${esc(file)}</h3><ul>${rows.join('')}</ul>`).join('');
  };
  const back = groupedRows(ordered.slice(0, 6));
  const extra = ordered.length > 6
    ? `<details><summary>${phrase(ordered.length - 6, 'more test')}</summary>` +
      `${groupedRows(ordered.slice(6), 6)}</details>` : '';
  const wrong = [
    ...data.refusals.map((item) => `Sent back ${phrase(item.count, 'change')}: ${esc(item.reason)}.`),
    ...data.sonarOutcomes.map(({ event, title, merged }) => {
      const issueCount = event.issues ?? 1;
      const outcome = merged ? 'Fixed and merged.' : 'Not merged.';
      return `SonarQube refused ${esc(title)}: ${phrase(issueCount, 'new issue')}. ${outcome}`;
    }),
    ...data.pauses.map((item) => `Paused for ${esc(item.reason)}${item.until ? ` until ${esc(item.until)}` : ''}.`),
    ...data.stops.map((item) =>
      `Stopped ${esc(clock(item.start, data.timeZone))} and resumed ` +
      `${esc(clock(item.end, data.timeZone))}.`),
    ...data.errors.map((item) => `Error during ${esc(item.step)} with ${esc(item.message)}.`),
  ];
  const left = data.left.map((row) => {
    const shown = row.items.slice(0, 5);
    const items = shown.map((item) => {
      const run = data.events.filter((entry) => entry.type === 'ran' && entry.id === item.id).at(-1);
      return `<li>${esc(run?.title ?? 'not recorded')} · ${esc(location(run))}: ` +
        `${esc(shortReason(item.reason ?? (item.verdict === 'contested' ? 'The judges read it in two ways.' : 'Not enough proof yet.')))}</li>`;
    });
    if (row.items.length > 8) items.push(`<li>and ${phrase(row.items.length - 5, 'more', 'more')} in the log</li>`);
    return `<h3>${esc(verdictHeading(row.verdict))}</h3><ul>${items.join('')}</ul>`;
  }).join('');
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
:root {
  color-scheme: light dark;
  --ink: #202522;
  --soft: #555d58;
  --accent: #075e52;
  --page: #fff;
  font: 1rem/1.55 system-ui, sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root { --ink: #f0f2ef; --soft: #c0c7c2; --accent: #75d4c0; --page: #151917; }
}
body { max-width: 44rem; margin: 0 auto; padding: 2rem 1.25rem; color: var(--ink); background: var(--page); }
h1 { font-size: clamp(1.9rem, 6vw, 3.1rem); font-weight: 650; line-height: 1.08; letter-spacing: -.02em; }
h2 { margin-top: 3rem; border-top: 1px solid var(--soft); padding-top: 1rem; }
p { margin: 1rem 0; }
a { color: var(--accent); text-decoration: underline; overflow-wrap: anywhere; }
.timeline-scroll { overflow-x: auto; }
.timeline { width: 100%; min-width: 600px; height: auto; color: var(--ink); }
.timeline text { fill: currentColor; }
.legend { color: var(--soft); }
li { padding: .25rem 0; }
pre { white-space: pre-wrap; }
summary { cursor: pointer; }
.small { font-size: .9rem; color: var(--soft); }
@media print {
  body { max-width: none; color: #000; background: #fff; }
  a { color: #000; }
}
</style>
<body>
<main>
  <p class="small">${esc(data.project)} · ${esc(data.date)} · night shift report</p>
  <h1>${esc(headline)}</h1>
  ${alone}
  ${data.allSonarPassed ? '<p>SonarQube passed every merged change.</p>' : ''}
  <h2>The night</h2>
  ${timeline(data)}
  <h2>Your call</h2>
  ${calls || '<p>Nothing needs a decision.</p>'}
  <h2>Back at work</h2>
  ${back || '<p>Nothing merged.</p>'}${extra}
  <h2>What went wrong</h2>
  ${wrong.length ? `<ul>${wrong.map((line) => `<li>${line}</li>`).join('')}</ul>` : '<p>Nothing recorded.</p>'}
  <h2>Still off</h2>
  ${left || '<p>Nothing recorded.</p>'}
  <h2>Small print</h2>
  <p class="small">Started ${esc(data.startTime)} · ended ${esc(data.endTime)} · awake ${esc(data.awake)} ·
    stops ${data.stops.length} · commit ${esc(data.commit)} · ${typeof data.modelAnswers === 'number' ? `${phrase(data.modelAnswers, 'model answer')} used.` : `Model answers used ${data.modelAnswers}.`}
    ${data.tirionChanges ? ` Tirion wrote ${phrase(data.tirionChanges, 'change')}.` : ''}
    ${data.watch ? ` Kept watch from ${esc(data.watch.from)} to ${esc(data.watch.to)}, looked ${number(data.watch.looks)} times.` : ''}</p>
</main>
</body>
</html>`;
}
