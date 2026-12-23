const missing = 'not recorded';
export const countWords = (count, singular, plural = `${singular}s`) => `${count} ${Number(count) === 1 ? singular : plural}`;
export const verdictHeading = (verdict) => ({
  unproven: 'Not enough proof',
  'wrong-test': 'The test itself looks wrong',
  contested: 'The judges read it in two ways',
  hollow: 'Checks nothing',
  unreachable: 'Cannot run here',
  unfinished: 'Never finished',
  fails: 'Does not pass',
  flaky: 'Results vary',
  'whole-block': 'Needs the whole block',
  'breaks-neighbour': 'Breaks a neighbouring test',
}[verdict] ?? verdict.replaceAll('-', ' '));
export const reportHistory = (history) => {
  if (history?.shape === 'never-passed') return 'Failed in every old release we tried.';
  const label = (release) => {
    if (!release?.version) return '';
    const date = release.date ? new Date(release.date) : undefined;
    const month = date && !Number.isNaN(date.getTime())
      ? ` (${new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date)})` : '';
    return `${release.version}${month}`;
  };
  if (history?.shape === 'always-passed' && history.since) {
    return `Passed in every old release we tried, back to ${label(history.since)}.`;
  }
  if (history?.shape === 'started-passing' && history.since && history.lastBad) {
    return `Failed in ${label(history.lastBad)}, then passed in every old release we tried from ${label(history.since)}.`;
  }
  if (history?.shape === 'stopped-passing' && history.lastGood && history.firstBad) {
    return `Passed up to ${label(history.lastGood)}, then failed in every old release we tried from ${label(history.firstBad)}.`;
  }
  return history?.sentence;
};
export const shortReason = (value) => {
  const text = String(value ?? '');
  if (text.length <= 160) return text;
  const prefix = text.slice(0, 159);
  const boundary = prefix.lastIndexOf(' ');
  return `${boundary > 0 ? prefix.slice(0, boundary) : prefix}…`;
};
const verdicts = ['unproven', 'wrong-test', 'contested', 'hollow', 'unreachable', 'unfinished', 'fails', 'flaky', 'whole-block', 'breaks-neighbour'];
const passGates = new Set(['OK', 'GREEN', 'PASSED', 'PASS']);
const rows = {
  hollow: 'Passes, but checks nothing.', unreachable: 'Can never run.', fails: 'Does not pass.', flaky: 'Results vary between runs.',
  'whole-block': 'The whole block needs restoring.', 'breaks-neighbour': 'Breaks a neighbouring test.',
  unproven: 'There is not enough proof yet.', unfinished: 'The feature is unfinished.', 'wrong-test': 'The test expectation may be wrong.',
  contested: 'The judge read it in two ways',
};
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const pick = (events, type) => events.filter((event) => event.type === type);
const lastFor = (events, type, id) => events.filter((event) => event.type === type && event.id === id).at(-1);
const validDate = (date) => Number.isFinite(Date.parse(date));
const eventTime = (event) => validDate(event.at) ? Date.parse(event.at) : undefined;
const time = (ms, zone) => ms === undefined ? missing : new Intl.DateTimeFormat('en', {
  timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(ms);
const length = (ms) => ms === undefined ? missing : `${Math.floor(ms / 3600000)} h ${Math.floor(ms % 3600000 / 60000)} min`;
const dateWords = (ms, zone) => ms === undefined ? missing : new Intl.DateTimeFormat('en', { timeZone: zone, dateStyle: 'long' }).format(ms);

function stopsFor(events) {
  const stops = [];
  let last;
  for (const event of events) {
    if (event.type === 'night-end') last = undefined;
    else if (event.type === 'process-start' && event.resumed === true && last) {
      stops.push({ from: last, to: event, start: eventTime(last), end: eventTime(event) });
      last = undefined;
    } else last = event;
  }
  return stops;
}

// Several crews wait at once and look again every quarter of an hour. For the reader that is one wait.
const CLOSE = 5 * 60 * 1000;
const waitReason = (text) => (/quota|allowance|limit/i.test(text) ? "the model plan's allowance was used up"
  : shortReason(String(text ?? missing).split('\n')[0]));

function waitsFor(events) {
  const waits = [];
  for (const [index, event] of events.entries()) {
    if (event.type !== 'paused') continue;
    const next = events.slice(index + 1).find((item) => item.type === 'continued' || item.type === 'night-end');
    const start = eventTime(event);
    const end = typeof event.until === 'number' ? event.until : eventTime(next ?? {});
    const reason = waitReason(event.reason);
    const last = waits.at(-1);
    if (last?.reason === reason && start - last.end <= CLOSE) last.end = Math.max(last.end, end ?? last.end);
    else waits.push({ reason, start, end });
  }
  return waits;
}

const REFUSALS = [
  ['The test itself: hollow', 'the test passes but checks nothing'],
  ['The test itself', 'the test still did not pass'],
  ['Regressions', 'other tests broke'],
  ['Only enabling the named skip', 'it changed more of the test file than allowed'],
  ['It noticed none', 'the test noticed none of the planted bugs'],
  ['Build failed', 'the project no longer built'],
];

const GATE = {
  new_duplicated_lines_density: 'copied lines in percent',
  new_reliability_rating: 'reliability rating',
  new_security_rating: 'security rating',
  new_maintainability_rating: 'maintainability rating',
};

function sonarSaid({ issues, failed = [], gate }) {
  const count = Array.isArray(issues) ? issues.length : issues ?? 0;
  const parts = failed.map((text) => {
    const [metric, ...rest] = String(text).split(' ');
    return `${GATE[metric] ?? metric} ${rest.join(' ')}`;
  });
  if (count) parts.push(count === 1 ? '1 new issue' : `${count} new issues`);
  return parts.join(', ') || `the gate said ${gate}`;
}

export function refusalKind(by, reason) {
  if (by === 'reviewer') return 'the reviewer did not trust the change';
  const known = REFUSALS.find(([start]) => reason.startsWith(start));
  if (known) return known[1];
  const line = reason.split('\n')[0].trim().slice(0, 160);
  return line.endsWith('.') ? line.slice(0, -1) : line;
}

export function facts({ events = [], target = {}, timeZone = 'UTC' } = {}) {
  const log = Array.isArray(events) ? events : [];
  const merged = pick(log, 'merged'); const ran = pick(log, 'ran');
  const judged = pick(log, 'judged');
  const prs = pick(log, 'pull-request'); const finishes = pick(log, 'finished');
  const latestFinishes = finishes.filter((item, index) => !finishes.slice(index + 1).some((later) => later.id === item.id));
  const stops = stopsFor(log); const start = pick(log, 'night-start')[0];
  const end = pick(log, 'night-end').at(-1);
  const startMs = eventTime(start ?? {}); const endMs = eventTime(end ?? log.at(-1) ?? {});
  const span = startMs !== undefined && endMs !== undefined ? Math.max(0, endMs - startMs) : undefined;
  const pauses = pick(log, 'paused');
  const waits = waitsFor(log);
  const pauseMs = waits.reduce((sum, wait) => sum + (wait.start !== undefined && wait.end !== undefined ? Math.max(0, wait.end - wait.start) : 0), 0);
  const stopMs = stops.reduce((sum, stop) => sum + (stop.start !== undefined && stop.end !== undefined ? Math.max(0, stop.end - stop.start) : 0), 0);
  const tests = merged.map((merge) => {
    const run = ran.filter((item) => item.id === merge.id).at(-1);
    const check = lastFor(log, 'bug-check', merge.id);
    return { ...merge, run, check, pr: prs.find((item) => item.id === merge.id), judged: lastFor(log, 'judged', merge.id), example: check?.example,
      revived: ['revive', 'setup'].includes(merge.mode), realFix: merge.mode === 'fix' };
  });
  const decisions = [];
  const latestJudged = judged.filter((item, index) => !judged.slice(index + 1).some((later) => later.id === item.id));
  for (const item of latestJudged) if (['contested', 'wrong-test', 'unfinished'].includes(item.verdict)) {
    const run = ran.filter((entry) => entry.id === item.id).at(-1);
    const question = item.question ?? (item.verdict === 'contested' ? 'Which reading is right?'
      : item.verdict === 'wrong-test' ? 'Is this expectation correct?' : 'Should this feature be built?');
    decisions.push({ kind: item.verdict, event: item, run, question });
  }
  const latestPrs = prs.filter((item, index) =>
    !prs.slice(index + 1).some((later) => later.id === item.id));
  for (const pr of latestPrs) {
    if (merged.some((item) => item.id === pr.id)) continue;
    const run = ran.filter((item) => item.id === pr.id).at(-1);
    decisions.push({ kind: 'pull-request', event: pr, run, question: `Review pull request ${pr.number ?? missing}.` });
  }
  // Repairs that were given up, but not without a question. Tests of one file mostly ask the same thing.
  const askedFor = new Map();
  for (const { id, verdict, reason } of latestFinishes) {
    const asked = pick(log, 'fix-ended').filter((item) => item.id === id && item.forPerson).at(-1);
    if (verdict !== 'unproven' || !asked || latestPrs.some((pr) => pr.id === id)) continue;
    if (String(reason).startsWith('The test itself: hollow')) continue;
    const run = lastFor(log, 'ran', id);
    const known = askedFor.get(run?.file);
    if (known) known.tests += 1;
    else askedFor.set(run?.file, { kind: 'given-up', event: asked, run, question: capital(asked.forPerson), tests: 1 });
  }
  decisions.unshift(...[...askedFor.values()].sort((a, b) => b.tests - a.tests));
  const left = verdicts.map((verdict) => ({
    verdict,
    explanation: rows[verdict],
    items: latestFinishes.filter((item) => item.verdict === verdict)
      .map((item) => ({ ...item, reason: verdict === 'unproven' && item.reason ? refusalKind('', String(item.reason)) : item.reason })),
  })).filter((row) => row.items.length);
  const sonar = pick(log, 'sonar');
  const sonarFailures = sonar
    .filter((item) => item.gate && !passGates.has(String(item.gate).toUpperCase()))
    .map((event) => ({ event }));
  const mergedSonar = tests.map((item) => sonar.filter((entry) => entry.id === item.id).at(-1));
  const allSonarPassed = tests.length > 0 && mergedSonar.every((item, index) =>
    item && String(item.gate).toUpperCase() === 'OK' && item.sha === tests[index].sha);
  const branch = pick(log, 'branch-gate').at(-1);
  const branchSaid = branch?.gate === 'ERROR' ? sonarSaid(branch) : undefined;
  const refusalGroups = new Map();
  for (const refusal of pick(log, 'refused')) {
    const kinds = new Set((refusal.reasons ?? [missing]).map((reason) => refusalKind(refusal.by, String(reason))));
    for (const kind of kinds) {
      refusalGroups.set(kind, (refusalGroups.get(kind) ?? 0) + 1);
    }
  }
  const first = tests.find((item) => item.example && item.check?.onlyThisTest > 0);
  const modelCallEvents = log.filter((item) => ['judged', 'reviewed'].includes(item.type) && typeof item.modelCalls === 'number');
  const finishedVerdicts = latestFinishes.map((item) => item.verdict).filter((verdict) => verdict && verdict !== 'gone');
  const verdictCounts = [...new Set(finishedVerdicts)].map((verdict) => ({
    verdict,
    count: finishedVerdicts.filter((item) => item === verdict).length,
  }));
  const commonVerdict = verdictCounts.sort((a, b) => b.count - a.count)[0]?.verdict;
  const histories = pick(log, 'history');
  const historyFor = (id) => histories.filter((item) => item.id === id).at(-1);
  const enrichedTests = tests.map((item) => ({ ...item, history: historyFor(item.id) }));
  const suiteCheck = tests.map((item) => item.check).find((item) => typeof item?.suiteSize === 'number');
  const fixCount = tests.filter((item) => item.realFix).length;
  const alone = tests.filter((item) => item.check?.reach > 0).length;
  const watchStart = pick(log, 'watching')[0];
  const watchEnd = pick(log, 'looked').at(-1);
  const lookCount = pick(log, 'looked').length;
  const tirionChanges = pick(log, 'fix-started').filter((item) => item.by === 'tirion').length;
  const uniqueCatchCount = tests.filter((item) => item.check?.onlyThisTest > 0 && item.check.scope !== 'repair').length;
  const sonarOutcomes = sonarFailures.map(({ event }) => {
    const laterMerge = merged.find((item) =>
      item.id === event.id && log.indexOf(item) > log.indexOf(event));
    const title = ran.filter((item) => item.id === event.id).at(-1)?.title ?? missing;
    return { event, title, said: sonarSaid(event), merged: Boolean(laterMerge) };
  });
  return {
    target, project: target.name ?? target.project ?? missing, timeZone, start: start ?? undefined, end: end ?? undefined,
    startTime: time(startMs, timeZone), endTime: time(endMs, timeZone), date: dateWords(startMs, timeZone),
    awake: length(span === undefined ? undefined : Math.max(0, span - pauseMs - stopMs)), stops, pauses, waits, merged: enrichedTests,
    revived: tests.filter((item) => item.revived), fixes: tests.filter((item) => item.realFix), decisions,
    left, allSonarPassed, branchSaid, refusals: [...refusalGroups].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count), sonarFailures,
    errors: pick(log, 'error'), firstExample: first?.example,
    otherTests: suiteCheck?.suiteSize, alone,
    commit: start?.commit ?? missing, modelAnswers: modelCallEvents.length
      ? modelCallEvents.reduce((sum, item) => sum + item.modelCalls, 0) : missing,
    tirionChanges, watch: watchStart && watchEnd ? { from: time(eventTime(watchStart), timeZone), to: time(eventTime(watchEnd), timeZone), looks: lookCount } : undefined,
    commonVerdict, sonarOutcomes, fixCount, uniqueCatchCount, events: log,
    counts: Object.fromEntries(verdicts.map((verdict) => [
      verdict, latestFinishes.filter((item) => item.verdict === verdict).length,
    ])),
  };
}

export { missing };
import { renderHtml } from './report-html.js';
import { renderMarkdown } from './report-md.js';
export { renderHtml } from './report-html.js';
export { renderMarkdown } from './report-md.js';
export function buildReport(options = {}) {
  const data = facts(options);
  return { data, html: renderHtml(data), markdown: renderMarkdown(data) };
}
