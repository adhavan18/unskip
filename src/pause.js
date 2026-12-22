const LOOK_AGAIN = 15 * 60 * 1000;
const UNITS = { d: 24 * 60 * 60 * 1000, h: 60 * 60 * 1000, m: 60 * 1000, s: 1000 };
const LIMIT = /usage\s+limit|rate\s+limit|too\s+many\s+requests|(?:status|http)\s+429|allowance[^\n]{0,60}used\s+up|out\s+of\s+quota/i;

function resetTime(text, now) {
  const at = /try\s+again\s+at\s+([^\n.;]+)/i.exec(text);
  if (at) return Date.parse(at[1].trim());
  const inside = /resets\s+in\s+((?:\d+\s?[dhms]\s?)+)/i.exec(text);
  if (!inside) return Number.NaN;
  return [...inside[1].matchAll(/(\d+)\s?([dhms])/g)].reduce((sum, [, count, unit]) => sum + count * UNITS[unit], now);
}

// Waits for the reset, but looks again every 15 minutes: another account may be signed in by then.
export function limitFrom(result, now = Date.now) {
  if (!result || result.status === 'completed') return null;
  const text = String(result.tail ?? '');
  if (!LIMIT.test(text)) return null;
  const resets = resetTime(text, now());
  const until = Math.min(Number.isFinite(resets) ? resets : Infinity, now() + LOOK_AGAIN);
  return { reason: text.trim().slice(-600), until };
}

export async function withPauses(fn, { log = () => {}, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now } = {}) {
  while (true) {
    const result = await fn();
    const limit = limitFrom(result, now);
    if (!limit) return result;
    const until = limit.until > now() ? limit.until : now() + LOOK_AGAIN;
    log({ type: 'paused', reason: limit.reason, until });
    await sleep(Math.max(0, until - now()));
    log({ type: 'continued', until });
  }
}
