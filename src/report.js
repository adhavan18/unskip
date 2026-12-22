const missing = 'not recorded';
const escapeHtml = (value) => String(value ?? missing).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const value = (item) => item === undefined || item === null || item === '' ? missing : item;
const sentence = (...parts) => parts.join(' ');
const link = (url, label) => url ? `[${label}](${url})` : label;

function eventLine(event) {
  const location = event.file ? `${event.file}${event.line ? `:${event.line}` : ''}` : missing;
  const reason = event.why ?? event.reason ?? missing;
  return `${event.title ?? event.id ?? event.type}: ${reason} (${location})`;
}

export function buildReport({ events = [], target = {}, timeZone = 'UTC' } = {}) {
  const list = Array.isArray(events) ? events : [];
  const of = (type) => list.filter((event) => event.type === type);
  const last = (type) => of(type).at(-1);
  const merged = of('merged');
  const ran = of('ran');
  const bugChecks = of('bug-check');
  const fixed = merged.filter((event) => event.mode === 'fix').length;
  const onlyCaught = bugChecks.filter((event) => event.caught === true && event.onlyThisTest === true).length;
  const guarded = new Set(merged.map((event) => event.id).filter(Boolean)).size;
  const firstStart = of('night-start')[0];
  const ending = last('night-end');
  const needs = [];
  for (const pr of of('pull-request')) {
    if (!merged.some((entry) => entry.id === pr.id)) needs.push({ text: `PR ${value(pr.number)} needs review. What should happen next?`, href: pr.url });
  }
  for (const judged of of('judged').filter((event) => event.verdict === 'wrong test')) {
    const related = ran.find((event) => event.id === judged.id) ?? judged;
    needs.push({ text: `Expected value may be wrong: ${eventLine({ ...related, why: judged.why })}. Is this expectation correct?`, file: related.file, line: related.line });
  }
  for (const judged of of('judged').filter((event) => event.verdict === 'unfinished')) {
    const related = ran.find((event) => event.id === judged.id) ?? judged;
    needs.push({ text: `Feature is unfinished: ${eventLine({ ...related, why: judged.why })}. Should this feature be built?`, file: related.file, line: related.line });
  }
  const duty = merged.map((entry) => {
    const run = ran.find((event) => event.id === entry.id);
    const check = bugChecks.find((event) => event.id === entry.id);
    const pr = of('pull-request').find((event) => event.id === entry.id);
    return `${run?.title ?? entry.id ?? missing}: ${run ? `${run.file ?? missing}:${value(run.line)} — ${run.title}` : missing}; bug check ${check ? `${check.caught ? 'caught' : 'not caught'}${check.onlyThisTest ? ', only revived test caught it' : ''}` : missing}; ${pr?.url ? link(pr.url, `PR ${value(pr.number)}`) : missing}`;
  });
  const wrong = of('refused').map((event) => `${event.id ?? missing}: refused by ${value(event.by)} — ${(event.reasons ?? []).join('; ') || missing}`);
  const sonar = of('sonar').filter((event) => event.gate && !['OK', 'GREEN', 'PASSED', 'PASS'].includes(String(event.gate).toUpperCase())).map((event) => {
    const next = list.find((candidate) => candidate.id === event.id && ['fix-started', 'merged', 'error'].includes(candidate.type));
    return `${event.id ?? missing}: gate ${event.gate}, ${event.issues ?? missing} issues; next ${next?.type ?? 'not recorded'}`;
  });
  const errors = of('error').map((event) => `${event.id ?? missing} at ${value(event.step)}: ${value(event.message)}`);
  const starts = of('process-start');
  const stops = [];
  let lastEvent;
  for (const event of list) {
    if (event.type === 'night-end') lastEvent = null;
    else if (event.type === 'process-start' && event.resumed === true && lastEvent) {
      stops.push(`Stopped ${lastEvent.at ?? missing}; restarted ${event.at ?? missing}`);
      lastEvent = null;
    } else lastEvent = event;
  }
  const hollow = of('finished').filter((event) => event.verdict === 'hollow').length;
  const flaky = of('finished').filter((event) => event.verdict === 'flaky').length;
  const unfinished = of('finished').filter((event) => event.verdict === 'unfinished').length;
  const unproven = of('finished').filter((event) => event.verdict === 'unproven').length;
  const leftOff = of('finished').filter((event) => ['hollow', 'flaky', 'unfinished', 'unproven'].includes(event.verdict));
  const startAt = firstStart?.at ?? missing;
  const endAt = ending?.at ?? missing;
  const duration = firstStart?.at && ending?.at ? `${Math.max(0, Date.parse(ending.at) - Date.parse(firstStart.at))} ms` : missing;
  const data = {
    target, guarded, realBugsFixed: fixed, onlyRevivedTestsCatch: onlyCaught, needsYou: needs, backOnDuty: duty,
    wentWrong: [...wrong, ...sonar, ...errors, ...stops], counts: { hollow, flaky, unfinished, unproven },
    leftOff, start: startAt, end: endAt, awake: duration, stops, commit: firstStart?.commit ?? missing,
    modelSpend: last('model-spend')?.amount ?? missing,
    processStarts: starts.length,
  };
  const needsText = needs.length ? needs.map((item) => `- ${item.text}${item.href ? ` ${link(item.href, 'link')}` : ''}${item.file ? ` (${item.file}${item.line ? `:${item.line}` : ''})` : ''}`).join('\n') : '- None.';
  const md = [
    `Again, ${guarded} tests are on guard, ${fixed} real bugs were fixed, and ${onlyCaught} bugs can only be caught by revived tests.`,
    '## Needs you', needsText,
    '## Back on duty', duty.length ? duty.map((item) => `- ${item}`).join('\n') : '- None.',
    '## Went wrong', data.wentWrong.length ? data.wentWrong.map((item) => `- ${item}`).join('\n') : '- Nothing recorded.',
    '## Left off', `Hollow ${hollow}; flaky ${flaky}; unfinished ${unfinished}; unproven ${unproven}.`,
    '<details><summary>Items</summary>', leftOff.length ? leftOff.map((event) => `- ${event.id ?? missing}: ${event.verdict} — ${event.reason ?? missing}`).join('\n') : 'None.', '</details>',
    '## Small print', `Start ${startAt}; end ${endAt}; awake ${duration}; stops ${stops.length}; commit ${value(data.commit)}; model spend ${value(data.modelSpend)}.`,
  ].join('\n\n');
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Overnight report</title><style>:root{color-scheme:light dark;font:16px/1.6 system-ui,sans-serif;--accent:#176b62}body{max-width:54rem;margin:0 auto;padding:2rem 1.25rem;color:CanvasText;background:Canvas}h1,h2{line-height:1.2}h2{margin-top:2rem;color:var(--accent)}a{color:var(--accent);overflow-wrap:anywhere}li{margin:.65rem 0}details{margin-top:1rem}summary{cursor:pointer}p{max-width:70ch}</style><body><main><h1>Overnight report</h1><p>${escapeHtml(`Again, ${guarded} tests are on guard, ${fixed} real bugs were fixed, and ${onlyCaught} bugs can only be caught by revived tests.`)}</p><h2>Needs you</h2>${needs.length ? `<ul>${needs.map((item) => `<li>${escapeHtml(item.text)}${item.href ? ` <a href="${escapeHtml(item.href)}">link</a>` : ''}${item.file ? ` <a href="${escapeHtml(item.file)}">${escapeHtml(`${item.file}${item.line ? `:${item.line}` : ''}`)}</a>` : ''}</li>`).join('')}</ul>` : '<p>None.</p>'}<h2>Back on duty</h2>${duty.length ? `<ul>${duty.map((item, index) => `<li>${escapeHtml(item).replace(/&amp;#91;/g, '[')}${of('pull-request').find((pr) => pr.id === merged[index]?.id)?.url ? ` <a href="${escapeHtml(of('pull-request').find((pr) => pr.id === merged[index]?.id).url)}">pull request</a>` : ''}</li>`).join('')}</ul>` : '<p>None.</p>'}<h2>Went wrong</h2>${data.wentWrong.length ? `<ul>${data.wentWrong.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : '<p>Nothing recorded.</p>'}<h2>Left off</h2><p>Hollow ${hollow}; flaky ${flaky}; unfinished ${unfinished}; unproven ${unproven}.</p><details><summary>Items</summary>${leftOff.length ? `<ul>${leftOff.map((event) => `<li>${escapeHtml(`${event.id ?? missing}: ${event.verdict} — ${event.reason ?? missing}`)}</li>`).join('')}</ul>` : '<p>None.</p>'}</details><h2>Small print</h2><p>Start ${escapeHtml(startAt)}; end ${escapeHtml(endAt)}; awake ${escapeHtml(duration)}; stops ${stops.length}; commit ${escapeHtml(value(data.commit))}; model spend ${escapeHtml(value(data.modelSpend))}.</p></main></body></html>`;
  return { data, markdown: md, html };
}
