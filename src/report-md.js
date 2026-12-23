import { countWords, reportHistory, shortReason, verdictHeading } from './report.js';

const missing = 'not recorded';
const safe = (value) => String(value ?? missing).replace(/[<>]/g, '');
const number = (value) => typeof value === 'number' ? new Intl.NumberFormat('en-US').format(value) : value;
const legacyCode = (value) => `\`${String(value ?? missing).replaceAll('`', '\\\\`')}\``;
const code = (value) => {
  const text = String(value ?? missing);
  const fence = '`'.repeat(Math.max(1, ...[...text.matchAll(/`+/g)].map(([run]) => run.length + 1)));
  return `${fence}${text}${fence}`;
};
const phrase = (count, singular, plural = `${singular}s`) => countWords(number(count), singular, plural);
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
  const realFixes = data.fixCount ? ` ${phrase(data.fixCount, 'of them after a repair', 'of them after repairs')}.` : '';
  const uniqueCatches = data.uniqueCatchCount
    ? ` ${phrase(data.uniqueCatchCount, 'of them catches', 'of them catch')} planted bugs that no other test notices.` : '';
  const alone = data.alone ? `${phrase(data.alone, 'of them guards', 'of them guard')} code that no other test runs.` : '';
  const headline = data.merged.length
    ? `${phrase(data.merged.length, 'test is', 'tests are')} back at work.` +
      (realFixes || uniqueCatches)
    : `Nothing was merged tonight.${data.commonVerdict
      ? ` Most finished tests were ${data.commonVerdict.replaceAll('-', ' ')}.` : ''}`;
  const callRows = data.decisions.map((item) => {
    const pr = url(item.event.url);
    const quote = item.event.quote ? `\n   ${code(item.event.quote)}` : '';
    const link = pr ? ` [PR ${safe(item.event.number)}](${pr})` : '';
    const answers = item.kind === 'contested' && Array.isArray(item.event.answers)
      ? `\n   ${item.event.answers.map(safe).join('\n   ')}` : '';
    const others = item.tests > 1 ? `, the same for ${phrase(item.tests - 1, 'more test')} in this file` : '';
    return `1. **${name(item)}** · ${location(item.run)}${others}\n   ${safe(item.question)}${answers}${quote}${link}`;
  });
  const calls = callRows.slice(0, 5);
  if (callRows.length > 5) {
    calls.push(`\n<details><summary>${phrase(callRows.length - 5, 'more decision')}</summary>\n\n${callRows.slice(5).join('\n')}\n\n</details>`);
  }
  const clock = (ms) => ms === undefined ? missing : new Intl.DateTimeFormat('en', {
    timeZone: data.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(ms);
  const strength = (item) => {
    if (item.realFix) return 3;
    if (item.check?.onlyThisTest > 0) return 2;
    return item.check?.caught > 0 ? 1 : 0;
  };
  const ordered = [...data.merged].sort((a, b) => strength(b) - strength(a));
  const shownDiffs = new Set();
  const backRows = (items, offset = 0) => {
    const groups = new Map();
    items.forEach((item, index) => {
      const pr = url(item.pr?.url);
      const historySentence = reportHistory(item.history);
      const history = historySentence ? ` ${safe(historySentence)}` : '';
      const proof = item.check?.scope === 'repair' ? `Repaired. Without the repair this test fails, and none of the other ${number(item.check.suiteSize ?? 0)} tests noticed the bug.` : item.check?.onlyThisTest > 0
        ? `Noticed ${number(item.check.caught)} of ${number(item.check.tried ?? missing)} planted bugs, and no other test noticed it.`
        : item.check ? `Noticed ${number(item.check.caught ?? missing)} of ${number(item.check.tried ?? missing)} planted bugs.`
          : item.realFix ? 'The product bug was repaired.' : 'Bug check not recorded.';
      const reach = item.check?.reach > 0 ? `Runs ${number(item.check.reach)} lines that no other test runs.` : '';
      const exampleLocation = Boolean(item.example?.file) && item.example.file === data.target?.builtFile
        ? 'in the built parser' : `${item.example?.file ?? item.run?.file ?? missing}:${item.example?.line ?? item.run?.line ?? missing}`;
      const shortBuiltLine = Boolean(item.example?.file) && item.example.file === data.target?.builtFile && Math.min(String(item.example?.before ?? '').trim().length, String(item.example?.after ?? '').trim().length) < 25;
      const showDiff = Boolean(item.example) && !shortBuiltLine && offset + index < 3 && !shownDiffs.has(exampleLocation);
      if (showDiff) shownDiffs.add(exampleLocation);
      const example = item.example ? ` ${safe(exampleLocation)}` +
        (showDiff ? `\n  - ${safe(item.example.before)}\n  + ${safe(item.example.after)}` : '') : '';
      const prLink = pr ? ` [PR ${safe(item.pr.number)}](${pr})` : '';
      const wrong = item.realFix ? safe(item.judged?.why) : '';
      const line = `- ${name(item)} (line ${number(item.run?.line ?? missing)})${prLink}\n  ${proof}` +
        `${reach ? `\n  ${reach}` : ''}${history ? `\n  ${history.trim()}` : ''}` +
        `${example ? `\n  ${example.trimStart()}` : ''}${wrong ? `\n  ${wrong}` : ''}`;
      const file = item.run?.file ?? missing;
      groups.set(file, [...(groups.get(file) ?? []), line]);
    });
    return [...groups].map(([file, lines]) =>
      `### ${safe(file)}\n${lines.join('\n')}`).join('\n');
  };
  const back = backRows(ordered.slice(0, 6));
  const extra = ordered.length > 6 ? `<details><summary>${phrase(ordered.length - 6, 'more test')}</summary>\n\n${backRows(ordered.slice(6), 6)}\n\n</details>` : '';
  const wrong = [
    ...data.refusals.map((item) => `- Sent back ${phrase(item.count, 'change')}: ${safe(item.reason)}.`),
    ...data.sonarOutcomes.map(({ title, said, merged }) => {
      const outcome = merged ? 'Fixed and merged.' : 'Not merged.';
      return `- SonarQube refused ${safe(title)}: ${safe(said)}. ${outcome}`;
    }),
    ...data.waits.map((item) => `- Waited from ${clock(item.start)} to ${clock(item.end)}: ${safe(item.reason)}.`),
    ...data.stops.map((item) => `- Stopped at ${clock(item.start)}, back at ${clock(item.end)}.`),
    ...data.errors.map((item) => `- Error during ${safe(item.step)} with ${safe(item.message)}.`),
  ];
  const counts = data.left.map((row) => {
    const details = row.items.slice(0, 5).map((item) => {
      const run = data.events.filter((event) => event.type === 'ran' && event.id === item.id).at(-1);
      const why = item.reason ?? (item.verdict === 'contested' ? 'The judges read it in two ways.' : '');
      return `- ${name({ run, id: item.id })} (${location(run)})${why ? `: ${shortReason(why)}` : ''}`;
    });
    if (row.items.length > 8) details.push(`- and ${phrase(row.items.length - 5, 'more', 'more')} in the log`);
    return `### ${verdictHeading(row.verdict)}\n${details.join('\n')}`;
  }).join('\n');
  return [
    `${safe(data.project)} · ${safe(data.date)} · night shift report`, '', `# ${headline}`,
    ...(alone ? ['', alone] : []),
    ...(data.allSonarPassed ? ['', 'SonarQube passed every merged change.'] : []),
    ...(data.branchSaid ? ['', `SonarQube does not pass the branch as a whole: ${safe(data.branchSaid)}.`] : []),
    '', '## Your call', calls.length ? calls.join('\n') : 'Nothing needs a decision.',
    '', '## Back at work', back || 'Nothing merged.', extra,
    '', '## What went wrong', wrong.length ? wrong.join('\n') : 'Nothing recorded.',
    '', '## Still off', counts || 'Nothing recorded.',
    '', '## Small print',
    `${typeof data.modelAnswers === 'number' ? `${phrase(data.modelAnswers, 'model answer')} used.` : `Model answers used ${data.modelAnswers}.`}${data.tirionChanges ? ` Tirion wrote ${phrase(data.tirionChanges, 'change')}.` : ''}${data.watch ? ` Kept watch from ${safe(data.watch.from)} to ${safe(data.watch.to)}, looked ${number(data.watch.looks)} times.` : ''}`,
  ].join('\n');
}
