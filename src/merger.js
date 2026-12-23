const TWINS = 6;
const TWIN_WAIT = 2 * 60 * 1000;

// What the gate refused, in the form the report understands.
export const failedConditions = ({ conditions = [] }) => conditions
  .filter((condition) => condition.status === 'ERROR')
  .map((condition) => `${condition.metricKey} ${condition.actualValue}, limit ${condition.errorThreshold}`);

export async function gateAndMerge({ change, sonar, github, fixAgain, recheck, maxRounds = 2, log = () => {} }) {
  const rounds = [];
  const mergedPr = await github.findMerged({ repo: change.repo, branch: change.branch, sha: change.sha });
  if (mergedPr) {
    log('merged', { number: mergedPr.number, url: mergedPr.url, sha: change.sha });
    return { merged: true, number: mergedPr.number, url: mergedPr.url, sha: change.sha, rounds, reason: null };
  }
  await github.push({ dir: change.dir, branch: change.branch, remote: change.remote });
  const pr = await github.ensurePullRequest({ repo: change.repo, branch: change.branch, base: change.base, title: change.title, body: change.body, sha: change.sha });
  const fail = async (sha, reason) => {
    await github.comment({ repo: change.repo, number: pr.number, marker: '<!-- unskip-merger -->', body: reason });
    return { merged: false, number: pr.number, url: pr.url, sha, rounds, reason };
  };
  if (pr.state === 'MERGED') {
    log('merged', { number: pr.number, url: pr.url, sha: change.sha });
    return { merged: true, number: pr.number, url: pr.url, sha: change.sha, rounds, reason: null };
  }
  log('pull-request', { number: pr.number, url: pr.url });
  let sha = change.sha;
  // In a fork SonarQube scans on every push the commit that was there before it. So the change is pushed
  // again as a twin: another commit with exactly the same files. The scan of one counts for the other.
  const scan = async () => {
    const where = { projectKey: change.projectKey, pr: pr.number };
    if (!change.twin) return sonar.pullRequestResult({ ...where, sha });
    const same = [sha];
    let result = { gate: 'TIMEOUT' };
    for (let turn = 0; turn < TWINS && result.gate === 'TIMEOUT'; turn += 1) {
      await sonar.knows(where);
      sha = await change.twin();
      same.push(sha);
      await github.push({ dir: change.dir, branch: change.branch, remote: change.remote });
      result = await sonar.pullRequestResult({ ...where, sha: same, timeoutMs: TWIN_WAIT });
    }
    return result;
  };
  for (let round = 0; round <= maxRounds; round += 1) {
    if (round > 0) await github.push({ dir: change.dir, branch: change.branch, remote: change.remote });
    const result = await scan();
    const roundResult = { sha, ...(result.sha && result.sha !== sha ? { scanned: result.sha } : {}), gate: result.gate, issues: result.issues ?? [] };
    const failed = failedConditions(result);
    if (failed.length) roundResult.failed = failed;
    rounds.push(roundResult);
    log('sonar', { number: pr.number, ...roundResult });
    if (result.gate === 'TIMEOUT' || result.gate === 'NONE') {
      const reason = result.gate === 'TIMEOUT' ? 'SonarQube timed out' : 'SonarQube returned no quality gate';
      return fail(sha, reason);
    }
    if (result.gate === 'OK' && !(result.issues?.length)) {
      const confirmed = await recheck();
      if (confirmed === false || confirmed?.ok === false) {
        const reason = 'Referee recheck failed';
        return fail(sha, reason);
      }
      try {
        await github.mergeExact({ repo: change.repo, number: pr.number, sha });
        log('merged', { number: pr.number, url: pr.url, sha });
        return { merged: true, number: pr.number, url: pr.url, sha, rounds, reason: null };
      } catch (error) {
        const reason = `Exact-commit merge refused: ${error.message}`;
        return fail(sha, reason);
      }
    }
    if (round === maxRounds) break;
    const next = await fixAgain({ conditions: result.conditions ?? [], issues: result.issues ?? [], gate: result.gate, sha });
    if (!next) {
      const reason = 'Fixer returned no new commit';
      return fail(sha, reason);
    }
    sha = typeof next === 'string' ? next : next.sha;
  }
  const reason = 'Maximum fix rounds reached';
  return fail(sha, reason);
}
