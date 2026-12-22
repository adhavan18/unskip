const BASE = 'https://sonarcloud.io';

function wait(ms, sleep) {
  return sleep(ms);
}

function retryDelay(response, attempt) {
  const header = response.headers?.get?.('retry-after');
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  return 250 * 2 ** Math.min(attempt, 6);
}

export function createSonar({ fetch: fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), timeoutMs = 15 * 60 * 1000, pollMs = 10000, env = process.env } = {}) {
  class TimeoutError extends Error {}

  async function bounded(operation, deadline) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new TimeoutError();
    let timer;
    try {
      return await Promise.race([operation, new Promise((_, reject) => { timer = setTimeout(() => reject(new TimeoutError()), remaining); })]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function request(path, params, deadline) {
    let attempt = 0;
    while (true) {
      const url = new URL(`${BASE}/${path}`);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
      const headers = env.SONAR_TOKEN ? { authorization: `Bearer ${env.SONAR_TOKEN}` } : {};
      let response;
      try {
        response = await bounded(fetchImpl(url, { headers }), deadline);
      } catch (error) {
        await bounded(wait(Math.min(250 * 2 ** Math.min(attempt++, 6), Math.max(0, deadline - Date.now())), sleep), deadline);
        continue;
      }
      if (response.ok) return bounded(response.json(), deadline);
      if (response.status === 429 || response.status >= 500) {
        await bounded(wait(Math.min(retryDelay(response, attempt++), Math.max(0, deadline - Date.now())), sleep), deadline);
        continue;
      }
      throw new Error(`SonarQube request failed for ${path} (${response.status})`);
    }
  }

  // True as soon as SonarQube has heard of the pull request.
  async function knows({ projectKey, pr }) {
    const deadline = Date.now() + 2 * 60 * 1000;
    try {
      while (Date.now() < deadline) {
        const list = await request('api/project_pull_requests/list', { project: projectKey }, deadline);
        const known = (list.pullRequests ?? []).some((item) => String(item.key) === String(pr));
        await bounded(wait(pollMs, sleep), deadline);
        if (known) return true;
      }
    } catch (error) {
      if (!(error instanceof TimeoutError)) throw error;
    }
    return false;
  }

  // sha may be a list: commits with exactly the same files, of which any may be the scanned one.
  async function result({ projectKey, sha: wanted, pr, main, timeoutMs: patience = timeoutMs }) {
    const accepted = [wanted].flat();
    const deadline = Date.now() + patience;
    try {
    while (Date.now() < deadline) {
      const list = main
        ? await request('api/project_branches/list', { project: projectKey }, deadline)
        : await request('api/project_pull_requests/list', { project: projectKey }, deadline);
      const entry = main
        ? (list.branches ?? []).find((item) => item.isMain === true || item.name === 'main')
        : (list.pullRequests ?? []).find((item) => String(item.key) === String(pr));
      const sha = entry?.commit?.sha;
      if (accepted.includes(sha)) {
        const gateResult = await request('api/qualitygates/project_status', main
          ? { projectKey, branch: entry.name }
          : { projectKey, pullRequest: pr }, deadline);
        const issues = [];
        let page = 1;
        let total = Infinity;
        while ((page - 1) * 100 < total) {
          const data = await request('api/issues/search', main
            ? { componentKeys: projectKey, branch: entry.name, issueStatuses: 'OPEN,CONFIRMED', ps: 100, p: page }
            : { componentKeys: projectKey, pullRequest: pr, issueStatuses: 'OPEN,CONFIRMED', ps: 100, p: page }, deadline);
          for (const item of data.issues ?? []) {
            issues.push({
              rule: item.rule,
              severity: item.severity,
              message: item.message,
              file: item.component?.replace(`${projectKey}:`, '') ?? item.component,
              line: item.line,
            });
          }
          total = Number(data.paging?.total ?? data.issues?.length ?? 0);
          page += 1;
        }
        const latest = main
          ? await request('api/project_branches/list', { project: projectKey }, deadline)
          : await request('api/project_pull_requests/list', { project: projectKey }, deadline);
        const current = main
          ? (latest.branches ?? []).find((item) => item.name === entry.name)
          : (latest.pullRequests ?? []).find((item) => String(item.key) === String(pr));
        if (current?.commit?.sha !== sha) continue;
        const status = gateResult.projectStatus?.status;
        return { sha, gate: status === 'OK' ? 'OK' : status === 'ERROR' ? 'ERROR' : 'NONE', conditions: gateResult.projectStatus?.conditions ?? [], issues };
      }
      await bounded(wait(Math.min(pollMs, Math.max(0, deadline - Date.now())), sleep), deadline);
    }
    } catch (error) {
      if (error instanceof TimeoutError) return { gate: 'TIMEOUT' };
      throw error;
    }
    return { gate: 'TIMEOUT' };
  }

  return {
    knows,
    pullRequestResult: ({ projectKey, pr, sha, timeoutMs: patience }) => result({ projectKey, pr, sha, main: false, timeoutMs: patience }),
    mainResult: ({ projectKey, sha }) => result({ projectKey, sha, main: true }),
  };
}

export const pullRequestResult = (options) => createSonar().pullRequestResult(options);
export const mainResult = (options) => createSonar().mainResult(options);
export { BASE as SONAR_BASE };
