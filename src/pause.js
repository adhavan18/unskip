const MAX_PAUSE = 15 * 60 * 1000;
const MAX_UNTIL = 6 * 60 * 60 * 1000;

export function limitFrom(result, now = Date.now) {
  if (result?.status === 'completed') return null;
  const text = [result?.tail?.stderr, result?.tail?.stdout].filter(Boolean).join('\n');
  if (!/usage\s+limit|rate\s+limit|too\s+many\s+requests|(?:status|http)\s+429/i.test(text)) return null;
  const match = text.match(/try\s+again\s+at\s+([^\n.;]+)/i);
  const requested = match ? Date.parse(match[1].trim()) : Number.NaN;
  const current = now();
  const until = Number.isFinite(requested) ? Math.min(requested, current + MAX_UNTIL) : current + MAX_PAUSE;
  return { reason: text.slice(-1000), until };
}

export async function withPauses(fn, { log = () => {}, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now } = {}) {
  while (true) {
    const result = await fn();
    const limit = limitFrom(result, now);
    if (!limit) return result;
    const until = limit.until > now() ? limit.until : now() + MAX_PAUSE;
    log({ type: 'paused', reason: limit.reason, until });
    await sleep(Math.max(0, until - now()));
    log({ type: 'continued', until });
  }
}
