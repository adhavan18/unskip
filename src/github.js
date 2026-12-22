function checked(result, command) {
  if (result.code !== 0) throw new Error(`${command} failed: ${result.stderr?.trim() || `exit ${result.code}`}`);
  return result.stdout;
}

export function createGitHub({ run, allowed = [] }) {
  async function push({ dir, branch, remote = 'origin' }) {
    if (branch === 'main' || branch === 'master') throw new Error(`Refusing to push protected branch ${branch}`);
    // Somebody may have deleted the branch on GitHub, so look first.
    checked(await run(['git', 'fetch', '--quiet', '--prune', remote], { cwd: dir }), 'git fetch');
    checked(await run(['git', 'push', '--force-with-lease', remote, `${branch}:${branch}`], { cwd: dir }), 'git push');
  }

  async function findMerged({ repo, branch, sha }) {
    if (!allowed.includes(repo)) throw new Error(`Repository is not allowed: ${repo}`);
    const existing = JSON.parse(checked(await run(['gh', 'pr', 'list', '--repo', repo, '--head', branch, '--state', 'merged', '--json', 'number,state,url,headRefOid'], {}), 'gh pr list'));
    const pr = existing.find((item) => item.state === 'MERGED' && item.headRefOid === sha);
    return pr ? { number: pr.number, state: pr.state, url: pr.url } : null;
  }

  async function ensurePullRequest({ repo, branch, base, title, body }) {
    if (!allowed.includes(repo)) throw new Error(`Repository is not allowed: ${repo}`);
    const existing = JSON.parse(checked(await run(['gh', 'pr', 'list', '--repo', repo, '--head', branch, '--state', 'open', '--json', 'number,state,url'], {}), 'gh pr list'));
    let pr = existing.find((item) => item.state === 'OPEN');
    if (!pr) {
      const output = checked(await run(['gh', 'pr', 'create', '--repo', repo, '--head', branch, '--base', base, '--title', title, '--body', body], {}), 'gh pr create');
      const url = output.trim();
      const match = url.match(/\/pull\/(\d+)(?:\D|$)/);
      if (!match) throw new Error('gh pr create did not return a pull request URL');
      pr = { number: Number(match[1]), state: 'OPEN', url };
    }
    return { number: pr.number, state: pr.state, url: pr.url };
  }

  async function mergeExact({ repo, number, sha }) {
    const output = await run(['gh', 'pr', 'merge', String(number), '--repo', repo, '--squash', '--match-head-commit', sha], {});
    if (output.code === 0) return { merged: true, stdout: output.stdout };
    const details = await run(['gh', 'pr', 'view', String(number), '--repo', repo, '--json', 'number,state,url,headRefOid'], {});
    if (details.code === 0) {
      const pr = JSON.parse(details.stdout);
      if (pr.state === 'MERGED') return { merged: true, number: pr.number, state: pr.state, url: pr.url };
    }
    throw new Error(`gh pr merge failed: ${output.stderr?.trim() || `exit ${output.code}`}`);
  }

  async function comment({ repo, number, marker, body }) {
    const list = JSON.parse(checked(await run(['gh', 'api', `repos/${repo}/issues/${number}/comments`, '--paginate'], {}), 'gh api comments'));
    const old = (list ?? []).find((item) => item.body?.includes(marker));
    if (old) {
      checked(await run(['gh', 'api', `repos/${repo}/issues/comments/${old.id}`, '--method', 'PATCH', '-f', `body=${marker}\n${body}`], {}), 'gh api comment');
      return;
    }
    checked(await run(['gh', 'pr', 'comment', String(number), '--repo', repo, '--body', `${marker}\n${body}`], {}), 'gh pr comment');
  }

  return { push, findMerged, ensurePullRequest, mergeExact, comment };
}
