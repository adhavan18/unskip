import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { runNight } from '../src/night.js';
import { git, plainTest, tinyProject } from './helpers/tiny-project.js';

function setupParts({ verdict = 'passes', referee = async () => ({ ok: true, reasons: [] }), fix = async () => ({ status: 'completed' }), gate = null, history = async () => ({ shape: 'none' }), beforeReferee = null } = {}) {
  let runCount = 0;
  const parts = {
    processes: { stopAll: () => 0 },
    runSkip: async ({ skip }) => {
      runCount += 1;
      const kind = skip.title.includes('hollow') ? 'hollow' : skip.title.includes('fail') ? 'fails' : verdict;
      return { verdict: kind, runs: [{ message: kind === 'fails' ? 'expected fail' : '', assertions: kind === 'hollow' ? 0 : 1 }] };
    },
    runSuite: async () => ({ passed: new Set(['suite']), failed: new Set() }),
    history,
    prepareReleases: async () => [],
    fix,
    referee: async (args) => { if (beforeReferee) await beforeReferee(args); return referee(args); },
    gateAndMerge: async ({ change }) => {
      if (gate) return gate(change);
      await git(change.dir, 'push', '--quiet', change.remote, 'HEAD:main');
      return { merged: true, number: 1, url: 'local', sha: await git(change.dir, 'rev-parse', 'HEAD') };
    },
    get runCount() { return runCount; },
  };
  return parts;
}

function provider(responses = []) {
  let index = 0;
  const calls = [];
  return {
    calls,
    model: () => ({ id: 'fake', supports: ['text'], async generate({ messages }) {
      calls.push(messages);
      const response = responses[index] ?? '{"block":false,"reasons":[]}';
      index += 1;
      return { content: typeof response === 'function' ? response(messages) : response };
    } }),
  };
}

async function events(fixture) {
  const text = await readFile(path.join(fixture.root, 'runs/tiny/night.jsonl'), 'utf8');
  return text.trim().split('\n').map((line) => JSON.parse(line));
}
async function run(fixture, parts, model = () => provider().model()) {
  await runNight({ root: fixture.root, name: 'tiny', target: fixture.target, parts, model });
}

test('a passing skip merges once and removes the skip on remote main', async () => {
  const fixture = await tinyProject();
  try {
    const parts = setupParts();
    await run(fixture, parts);
    const lines = await events(fixture);
    assert.equal(lines.filter((item) => item.type === 'merged').length, 1);
    assert.equal(lines.filter((item) => item.type === 'finished').length, 1);
    assert.doesNotMatch(await fixture.source('test/one.js'), /test\.skip/);
  } finally { await fixture.cleanup(); }
});

test('hollow tests are reported without attempting a fix or merge', async () => {
  const fixture = await tinyProject({ files: { 'test/one.js': plainTest('hollow') } });
  try {
    let fixes = 0;
    const parts = setupParts({ fix: async () => { fixes += 1; return {}; } });
    await run(fixture, parts);
    const lines = await events(fixture);
    assert.equal(lines.filter((item) => item.type === 'finished')[0].verdict, 'hollow');
    assert.equal(lines.some((item) => item.type === 'fix-started' || item.type === 'merged'), false);
    assert.equal(fixes, 0);
  } finally { await fixture.cleanup(); }
});

test('different clear judge verdicts leave a failing test contested', async () => {
  const fixture = await tinyProject({ files: { 'test/one.js': plainTest('fails') } });
  try {
    let fixes = 0;
    const answer = (verdict) => JSON.stringify({ verdict, why: 'reason', quotes: [{ file: 'test/one.js', text: "test.skip('fails'" }], question: '' });
    const responses = [answer('fix'), answer('wrong-test')];
    await run(fixture, setupParts({ fix: async () => { fixes += 1; return {}; } }), () => ({ id: 'fake', supports: ['text'], generate: async () => ({ content: responses.shift() }) }));
    const lines = await events(fixture);
    assert.equal(lines.find((item) => item.type === 'finished').verdict, 'contested');
    assert.equal(lines.some((item) => item.type === 'fix-started'), false);
    assert.equal(fixes, 0);
  } finally { await fixture.cleanup(); }
});

test('disagreement with an unproven judge leaves a failing test unproven', async () => {
  const fixture = await tinyProject({ files: { 'test/one.js': plainTest('fails') } });
  try {
    const answer = (verdict) => JSON.stringify({ verdict, why: 'reason', quotes: [{ file: 'test/one.js', text: "test.skip('fails'" }], question: '' });
    const responses = [answer('fix'), answer('unproven')];
    await run(fixture, setupParts(), () => ({ id: 'fake', supports: ['text'], generate: async () => ({ content: responses.shift() }) }));
    assert.equal((await events(fixture)).find((item) => item.type === 'finished').verdict, 'unproven');
  } finally { await fixture.cleanup(); }
});

test('fixer refusal is carried into the retry and bounded at two attempts', async () => {
  const fixture = await tinyProject({ files: { 'test/one.js': plainTest('fails') } });
  try {
    let checks = 0;
    const prompts = [];
    const responses = [1, 2].map(() => JSON.stringify({ verdict: 'fix', why: 'product issue', quotes: [{ file: 'test/one.js', text: "test.skip('fails'" }], question: '' })).concat(['{"block":false,"reasons":[]}']);
    const parts = setupParts({
      fix: async ({ prompt }) => { prompts.push(prompt); return { status: 'completed' }; },
      referee: async () => ({ ok: ++checks > 1, reasons: checks === 1 ? ['first refusal'] : [] }),
    });
    await run(fixture, parts, () => { let i = 0; return { id: 'fake', supports: ['text'], generate: async () => ({ content: responses[i++] }) }; });
    const lines = await events(fixture);
    assert.equal(lines.filter((item) => item.type === 'fix-started').length, 2);
    assert.match(prompts[1], /first refusal/);
    assert.equal(lines.filter((item) => item.type === 'merged').length, 1);
  } finally { await fixture.cleanup(); }
});

test('what the reviewer says against a repair is given to the next attempt', async () => {
  const fixture = await tinyProject({ files: { 'test/one.js': plainTest('fails') } });
  try {
    const prompts = [];
    let reviews = 0;
    const fix = JSON.stringify({ verdict: 'fix', why: 'product issue', quotes: [{ file: 'test/one.js', text: "test.skip('fails'" }], question: '' });
    await run(fixture, setupParts({ fix: async ({ prompt }) => { prompts.push(prompt); return { status: 'completed' }; } }), () => ({
      id: 'fake', supports: ['text'],
      generate: async ({ messages }) => {
        if (!JSON.stringify(messages).includes('Look at this change')) return { content: fix };
        reviews += 1;
        return { content: JSON.stringify({ block: reviews === 1, reasons: reviews === 1 ? ['works for this one test only'] : [] }) };
      },
    }));
    assert.equal(prompts.length, 2);
    assert.match(prompts[1], /works for this one test only/);
    assert.equal((await events(fixture)).filter((item) => item.type === 'merged').length, 1);
  } finally { await fixture.cleanup(); }
});

test('a test without an answer gets one more look after the product was repaired', async () => {
  const fixture = await tinyProject({ files: { 'test/one.js': plainTest('fail-first'), 'test/two.js': plainTest('fail-second') } });
  try {
    let repaired = false;
    let secondGaveUp;
    const gaveUp = new Promise((resolve) => { secondGaveUp = resolve; });
    let secondTries = 0;
    const parts = setupParts({
      fix: async ({ dir, prompt }) => {
        if (prompt.includes('fail-first')) { await gaveUp; await writeFile(path.join(dir, 'product.js'), 'fixed\n'); }
        return { status: 'completed' };
      },
      referee: async ({ skip }) => {
        if (skip.title === 'fail-first' || repaired) return { ok: true, reasons: [] };
        secondTries += 1;
        if (secondTries === 3) setTimeout(secondGaveUp, 500);
        return { ok: false, reasons: ['not yet'] };
      },
    });
    const { gateAndMerge } = parts;
    parts.gateAndMerge = async (options) => { const result = await gateAndMerge(options); repaired = true; return result; };
    const fix = JSON.stringify({ verdict: 'fix', why: 'product issue', quotes: [{ file: 'test/one.js', text: 'fail-first' }], question: '' });
    await run(fixture, parts, () => ({
      id: 'fake', supports: ['text'],
      generate: async ({ messages }) => ({ content: JSON.stringify(messages).includes('Look at this change') ? '{"block":false,"reasons":[]}' : fix }),
    }));
    const lines = await events(fixture);
    assert.equal(lines.filter((item) => item.type === 'reopened').length, 1);
    assert.equal(lines.filter((item) => item.type === 'merged').length, 2);
    assert.deepEqual(lines.filter((item) => item.type === 'finished').map((item) => item.verdict), ['unproven', 'merged', 'merged']);
  } finally { await fixture.cleanup(); }
});

test('a repair for sonarqube is checked by the referee and tried again when it breaks something', async () => {
  const fixture = await tinyProject({ files: { 'test/one.js': plainTest('fails'), 'product.js': 'broken\n' } });
  try {
    const prompts = [];
    let checks = 0;
    const parts = setupParts({
      fix: async ({ dir, prompt }) => { prompts.push(prompt); await writeFile(path.join(dir, 'product.js'), `version ${prompts.length}\n`); return { status: 'completed' }; },
      referee: async () => { checks += 1; return checks === 2 ? { ok: false, reasons: ['broke the stream test'] } : { ok: true, reasons: [] }; },
    });
    const { gateAndMerge } = parts;
    parts.gateAndMerge = async (options) => {
      const conditions = [{ status: 'ERROR', metricKey: 'new_duplicated_lines_density' }, { status: 'OK', metricKey: 'new_security_rating' }];
      assert.ok(await options.fixAgain({ gate: 'ERROR', conditions, issues: [] }));
      return gateAndMerge(options);
    };
    const fix = JSON.stringify({ verdict: 'fix', why: 'product issue', quotes: [{ file: 'product.js', text: 'broken' }], question: '' });
    await run(fixture, parts, () => provider([fix, fix, '{"block":false,"reasons":[]}']).model());
    assert.equal(prompts.length, 3);
    assert.match(prompts[1], /new_duplicated_lines_density/);
    assert.doesNotMatch(prompts[1], /new_security_rating/);
    assert.match(prompts[2], /broke the stream test/);
    assert.equal(await git(fixture.repo, 'show', 'origin/main:product.js'), 'version 3');
  } finally { await fixture.cleanup(); }
});

test('a refused revive is not tried a second time', async () => {
  const fixture = await tinyProject();
  try {
    let checks = 0;
    const parts = setupParts({ referee: async () => ({ ok: ++checks > 1, reasons: ['unchanged revive'] }) });
    await run(fixture, parts);
    const lines = await events(fixture);
    assert.equal(lines.filter((item) => item.type === 'fix-started').length, 1);
    assert.equal(lines.filter((item) => item.type === 'finished')[0].verdict, 'unproven');
    assert.equal(lines.some((item) => item.type === 'merged'), false);
  } finally { await fixture.cleanup(); }
});

test('two revives in one file both merge against the updated remote, including adjacent skips', async () => {
  for (const separator of ['', '\n']) {
    const fixture = await tinyProject({ files: { 'test/one.js': `${plainTest('first').trimEnd()}${separator}${plainTest('second')}` } });
    try {
      await run(fixture, setupParts());
      const lines = await events(fixture);
      assert.equal(lines.filter((item) => item.type === 'merged').length, 2, JSON.stringify(lines));
      assert.equal(lines.filter((item) => item.type === 'finished').length, 2);
      assert.doesNotMatch(await fixture.source('test/one.js'), /test\.skip/);
    } finally { await fixture.cleanup(); }
  }
});

test('a change written while another crew merged is judged on top of the newest code', async () => {
  const fixture = await tinyProject({ files: { 'test/one.js': plainTest('fail-one'), 'test/two.js': plainTest('pass-two') } });
  try {
    let twoMerged;
    const merged = new Promise((resolve) => { twoMerged = resolve; });
    const judged = [];
    const parts = setupParts({
      fix: async ({ dir }) => { await merged; await writeFile(path.join(dir, 'product.js'), 'fixed\n'); return { status: 'completed' }; },
      referee: async ({ dir, skip, base }) => {
        if (skip.title === 'fail-one') judged.push((await git(dir, 'diff', '--cached', '--name-only', base)).split('\n').sort());
        return { ok: true, reasons: [] };
      },
    });
    const { gateAndMerge } = parts;
    parts.gateAndMerge = async (options) => {
      const result = await gateAndMerge(options);
      if (options.change.title.includes('pass-two')) setTimeout(twoMerged, 1500);
      return result;
    };
    const fix = JSON.stringify({ verdict: 'fix', why: 'product issue', quotes: [{ file: 'test/one.js', text: "test.skip('fail-one'" }], question: '' });
    await run(fixture, parts, () => ({
      id: 'fake', supports: ['text'],
      generate: async ({ messages }) => ({ content: JSON.stringify(messages).includes('Look at this change') ? '{"block":false,"reasons":[]}' : fix }),
    }));
    assert.deepEqual(judged[0], ['product.js', 'test/one.js']);
    assert.equal((await events(fixture)).filter((item) => item.type === 'merged').length, 2);
  } finally { await fixture.cleanup(); }
});

test('a blocking reviewer prevents merge', async () => {
  const fixture = await tinyProject();
  try {
    const model = () => { let i = 0; return { id: 'fake', supports: ['text'], generate: async () => ({ content: i++ === 0 ? '{"block":true,"reasons":["unsafe"]}' : '{"block":true,"reasons":["unsafe"]}' }) }; };
    await run(fixture, setupParts(), model);
    const lines = await events(fixture);
    assert.equal(lines.find((item) => item.type === 'finished').verdict, 'unproven');
    assert.equal(lines.some((item) => item.type === 'merged'), false);
  } finally { await fixture.cleanup(); }
});

test('files left by referee are not included in the commit', async () => {
  const fixture = await tinyProject();
  try {
    const parts = setupParts({ beforeReferee: async ({ dir }) => { await writeFile(path.join(dir, 'junk.db'), 'noise'); } });
    await run(fixture, parts);
    assert.equal((await git(fixture.repo, 'show', 'main:junk.db').catch(() => 'missing')), 'missing');
  } finally { await fixture.cleanup(); }
});

async function childRun(fixture, hangAt = '') {
  return spawn(process.execPath, [new URL('./helpers/night-child.mjs', import.meta.url).pathname], {
    cwd: path.dirname(path.dirname(new URL(import.meta.url).pathname)),
    env: { ...process.env, TINY_ROOT: fixture.root, TINY_TARGET: JSON.stringify(fixture.target), HANG_AT: hangAt, HANG_MARKER: path.join(fixture.root, 'hang.marker') },
    stdio: 'ignore',
  });
}
async function until(check, timeout = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { if (await check()) return; await delay(30); }
  throw new Error('Timed out waiting for child state');
}

test('a killed run resumes completed work and emits one terminal event per skip', async () => {
  for (const hangAt of ['fix', 'referee', 'gateAndMerge']) {
    const fixture = await tinyProject({ files: { 'test/one.js': `${plainTest('fail-first')}${plainTest('fail-second')}` } });
    let child;
    try {
      child = await childRun(fixture, hangAt);
      await until(async () => { try { await readFile(path.join(fixture.root, 'hang.marker')); return true; } catch { return false; } });
      child.kill('SIGKILL');
      await new Promise((resolve) => child.once('exit', resolve));
      child = await childRun(fixture);
      await new Promise((resolve, reject) => { child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`child exit ${code}`))); child.once('error', reject); });
      const lines = await events(fixture);
      const ids = new Set(lines.filter((item) => item.type === 'finished').map((item) => item.id));
      assert.equal(ids.size, 2);
      assert.equal(lines.filter((item) => item.type === 'finished').length, 2);
      for (const id of ids) {
        assert.equal(lines.filter((item) => item.type === 'ran' && item.id === id).length, 1);
        assert.ok(lines.filter((item) => item.type === 'merged' && item.id === id).length <= 1);
      }
      assert.equal(lines.some((item) => item.type === 'process-start' && item.resumed), true);
    } finally { if (child && child.exitCode === null) child.kill('SIGKILL'); await fixture.cleanup(); }
  }
});

test('a second night refuses while the first process owns the lock', async () => {
  const fixture = await tinyProject({ files: { 'test/one.js': plainTest('fail-one') } });
  let child;
  try {
    child = await childRun(fixture, 'referee');
    await until(async () => { try { return (await readFile(path.join(fixture.root, 'state/lock.json'), 'utf8')).length > 0; } catch { return false; } });
    await assert.rejects(runNight({ root: fixture.root, name: 'tiny', target: fixture.target, parts: setupParts(), model: () => provider().model() }), /Another night is running/);
  } finally { if (child && child.exitCode === null) { child.kill('SIGKILL'); await new Promise((resolve) => child.once('exit', resolve)); } await fixture.cleanup(); }
});

test('SIGTERM stops a night promptly and the following night resumes', async () => {
  const fixture = await tinyProject({ files: { 'test/one.js': plainTest('fail-one') } });
  let child;
  try {
    child = await childRun(fixture, 'referee');
    await until(async () => { try { return (await events(fixture)).some((item) => item.type === 'process-start'); } catch { return false; } });
    child.kill('SIGTERM');
    const exit = await Promise.race([new Promise((resolve) => child.once('exit', resolve)), delay(5000).then(() => 'timeout')]);
    assert.notEqual(exit, 'timeout');
    child = await childRun(fixture);
    await new Promise((resolve, reject) => { child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`child exit ${code}`))); child.once('error', reject); });
    assert.equal((await events(fixture)).some((item) => item.type === 'process-start' && item.resumed), true);
  } finally { if (child && child.exitCode === null) child.kill('SIGKILL'); await fixture.cleanup(); }
});

test('a change that github merged just before a stop is known as merged', async () => {
  const fixture = await tinyProject();
  try {
    let gates = 0;
    const parts = setupParts({ gate: async () => { gates += 1; return { merged: false, reason: 'must not be asked' }; } });
    parts.findMerged = async ({ sha }) => ({ number: 7, url: 'local', sha });
    await run(fixture, parts);
    const lines = await events(fixture);
    assert.equal(gates, 0);
    assert.equal(lines.find((item) => item.type === 'merged').number, 7);
    assert.equal(lines.find((item) => item.type === 'finished').verdict, 'merged');
  } finally { await fixture.cleanup(); }
});

test('a merge stays a merge when the project cannot be built after it', async () => {
  const fixture = await tinyProject();
  try {
    let broken = false;
    const parts = setupParts();
    const { gateAndMerge } = parts;
    parts.gateAndMerge = async (options) => {
      const result = await gateAndMerge(options);
      broken = true;
      return result;
    };
    parts.patiently = (step) => { if (broken) throw new Error('no build today'); return step(); };
    await run(fixture, parts);
    const lines = await events(fixture);
    assert.equal(lines.find((item) => item.type === 'finished').verdict, 'merged');
    assert.match(lines.find((item) => item.step === 'refresh').message, /no build today/);
  } finally { await fixture.cleanup(); }
});

test('the reviewer does not see files that test runs left behind', async () => {
  const fixture = await tinyProject();
  try {
    const seen = [];
    const parts = setupParts({ referee: async ({ dir }) => { await writeFile(path.join(dir, 'left.db'), 'x'); return { ok: true, reasons: [] }; } });
    await run(fixture, parts, () => ({ id: 'fake', supports: ['text'], generate: async ({ messages }) => { seen.push(JSON.stringify(messages)); return { content: '{"block":false,"reasons":[]}' }; } }));
    assert.equal(seen.length, 1);
    assert.doesNotMatch(seen[0], /left\.db/);
  } finally { await fixture.cleanup(); }
});

test('the leftovers of a finished test are cleaned up, and a failed clean-up changes nothing', async () => {
  const fixture = await tinyProject();
  try {
    const cleaned = [];
    const parts = { ...setupParts(), cleanUp: async (dir) => { cleaned.push(path.basename(dir)); throw new Error('in use'); } };
    await run(fixture, parts);
    const lines = await events(fixture);
    const finished = lines.filter((item) => item.type === 'finished');
    assert.deepEqual(cleaned, finished.map((item) => item.id));
    assert.equal(finished[0].verdict, 'merged');
    assert.equal(lines.find((item) => item.step === 'clean-up').message, 'in use');
  } finally { await fixture.cleanup(); }
});

test('a repaired test that checks nothing is not tried again', async () => {
  const fixture = await tinyProject({ files: { 'test/one.js': plainTest('fail-one') } });
  try {
    let fixes = 0;
    const setup = JSON.stringify({ verdict: 'setup', why: 'rows are missing', quotes: [{ file: 'test/one.js', text: "test.skip('fail-one'" }], question: '' });
    const parts = setupParts({
      referee: async () => ({ ok: false, reasons: ['The test itself: hollow.'] }),
      fix: async () => { fixes += 1; return { status: 'completed' }; },
    });
    await run(fixture, parts, () => provider([setup, setup]).model());
    assert.equal(fixes, 1);
    assert.equal((await events(fixture)).find((item) => item.type === 'finished').verdict, 'hollow');
  } finally { await fixture.cleanup(); }
});

test('the branch as a whole is checked after the merges, and never stops the night', async () => {
  const fixture = await tinyProject();
  try {
    const failed = ['new_duplicated_lines_density 5.2, limit 3'];
    const asked = [];
    await run(fixture, { ...setupParts(), branchGate: async (sha) => { asked.push(sha); return { gate: 'ERROR', failed }; } });
    const lines = await events(fixture);
    const gate = lines.find((item) => item.type === 'branch-gate');
    assert.deepEqual(gate.failed, failed);
    assert.deepEqual(asked, [gate.commit]);
    assert.equal(lines.at(-1).type, 'night-end');
  } finally { await fixture.cleanup(); }
});
