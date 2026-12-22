const missing = 'not recorded';
const safe = (value) => String(value ?? missing).replace(/[\[\]<>]/g, '');
const location = (run) => {
  if (!run?.file) return missing;
  return `${safe(run.file)}${run.line === undefined ? '' : `:${safe(run.line)}`}`;
};
const name = (item) => safe(item.run?.title ?? missing);
const url = (value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && ['github.com', 'sonarcloud.io'].includes(parsed.hostname)
      ? parsed.href : undefined;
  } catch {
    return undefined;
  }
};

export function renderMarkdown(data) {
  const realFixes = data.fixCount ? ` ${data.fixCount} of them exposed a real bug, now fixed.` : '';
  const uniqueCatches = data.uniqueCatchCount
    ? ` ${data.uniqueCatchCount} of them catch bugs no other test catches.` : '';
  const headline = data.merged.length
    ? `${data.merged.length} test${data.merged.length === 1 ? ' is' : 's are'} back at work.` +
      (realFixes || uniqueCatches)
    : `Nothing was merged tonight.${data.commonVerdict
      ? ` Most finished tests were ${data.commonVerdict.replaceAll('-', ' ')}.` : ''}`;
  const calls = data.decisions.slice(0, 5).map((item, i) => {
    const pr = url(item.event.url);
    const quote = item.event.quote ? ` “${safe(item.event.quote)}”` : '';
    const link = pr ? ` [PR ${safe(item.event.number)}](${pr})` : '';
    return `${i + 1}. ${safe(item.question)} ${name(item)} (${location(item.run)})${quote}${link}`;
  });
  const strength = (item) => {
    if (item.realFix) return 3;
    if (item.check?.onlyThisTest > 0) return 2;
    return item.check?.caught > 0 ? 1 : 0;
  };
  const ordered = [...data.merged].sort((a, b) => strength(b) - strength(a));
  const backRows = (items) => {
    const groups = new Map();
    for (const item of items) {
      const pr = url(item.pr?.url);
      const history = item.history?.sentence ? ` ${safe(item.history.sentence)}` : '';
      const off = item.history?.offSince
        ? ` Off since ${new Intl.DateTimeFormat('en', {
          month: 'long', year: 'numeric', timeZone: 'UTC',
        }).format(new Date(`${item.history.offSince}-01T00:00:00Z`))}.`
        : '';
      const proof = item.realFix ? 'Real bug exposed and fixed.' : item.check?.onlyThisTest > 0
        ? `${item.check.onlyThisTest} planted bug${item.check.onlyThisTest === 1 ? '' : 's'} caught only by this test.`
        : `Caught ${item.check?.caught ?? missing} of ${item.check?.tried ?? missing} planted bugs.`;
      const suite = item.check?.suiteSize === undefined
        ? 'The rest of the suite stayed green.' : `${safe(item.check.suiteSize)} other tests stayed green.`;
      const example = item.example
        ? `\n  ${suite}` +
          `\n  ${safe(item.example.file ?? item.run?.file)}:` +
          `${safe(item.example.line ?? item.run?.line)}\n  - ${safe(item.example.before)}` +
          `\n  + ${safe(item.example.after)}`
        : '';
      const prLink = pr ? ` [PR ${safe(item.pr.number)}](${pr})` : '';
      const wrong = item.realFix ? `. What was wrong: ${safe(item.judged?.why)}` : '';
      const line = `- ${name(item)} (${location(item.run)})${prLink}: ` +
        `${proof}${history}${off}${wrong}${example}`;
      const file = item.run?.file ?? missing;
      groups.set(file, [...(groups.get(file) ?? []), line]);
    }
    return [...groups].map(([file, lines]) =>
      `### ${safe(file)}\n${lines.join('\n')}`).join('\n');
  };
  const back = backRows(ordered.slice(0, 6));
  const extra = ordered.length > 6 ? `<details><summary>${ordered.length - 6} more tests</summary>\n\n${backRows(ordered.slice(6))}\n\n</details>` : '';
  const wrong = [
    ...data.refusals.map((item) => `- Changes refused for ${safe(item.reason)} (${item.count}).`),
    ...data.sonarOutcomes.map(({ event, title, merged }) => {
      const issueCount = event.issues ?? 1;
      const outcome = merged ? 'Fixed and merged.' : 'Not merged.';
      return `- SonarQube refused ${safe(title)}: ${safe(issueCount)} new ` +
        `issue${issueCount === 1 ? '' : 's'}. ${outcome}`;
    }),
    ...data.pauses.map((item) => `- Paused for ${safe(item.reason)}${item.until ? ` until ${safe(item.until)}` : ''}.`),
    ...data.stops.map(() => '- The process stopped and resumed.'),
    ...data.errors.map((item) => `- Error during ${safe(item.step)} with ${safe(item.message)}.`),
  ];
  const counts = data.left.map((row) => {
    const details = row.items.map((item) => {
      const run = data.events.filter((event) => event.type === 'ran' && event.id === item.id).at(-1);
      return `${name({ run, id: item.id })} (${location(run)})`;
    });
    return `${row.verdict} ${row.items.length} (${row.explanation.toLowerCase()}): ${details.join(', ')}`;
  }).join('\n');
  return [
    `${safe(data.project)} · ${safe(data.date)} · night shift report`, '', `# ${headline}`,
    ...(data.allSonarPassed ? ['', 'SonarQube passed every merged change.'] : []),
    '', '## Your call', calls.length ? calls.join('\n') : 'Nothing needs a decision.',
    '', '## Back at work', back || 'Nothing merged.', extra,
    '', '## What went wrong', wrong.length ? wrong.join('\n') : 'Nothing recorded.',
    '', '## Still off', counts || 'Nothing recorded.',
  ].join('\n');
}
