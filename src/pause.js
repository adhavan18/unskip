const LOOK_AGAIN = 15 * 60 * 1000;
const UNITS = { d: 24 * 60 * 60 * 1000, h: 60 * 60 * 1000, m: 60 * 1000, s: 1000 };
// What Tirion and the providers say when the work cannot go on now but can later.
const LATER = [
  /usage limit|rate limit|too many requests|(?:status|http) 429/i,
  /allowance.{0,60}used up|out of quota|quota exhausted|at capacity/i,
  /(?:plan's|weekly|hour|session) limit(?: is)? reached|hit your (?:\w+ )?limit/i,
  /isn't signed in|sign-in has expired|being updated/i,
];
const STREAK = 3;
const LONGEST_STREAK_WAIT = 8;

function resetTime(text, now) {
  const at = /try again at ([^\n.;]+)/i.exec(text);
  if (at) return Date.parse(at[1].trim());
  const inside = /resets in ([\d dhms]+)/i.exec(text);
  if (!inside) return Number.NaN;
  return [...inside[1].matchAll(/(\d{1,4}) ?([dhms])/g)].reduce((sum, [, count, unit]) => sum + count * UNITS[unit], now);
}

// Waits for the reset, but looks again every 15 minutes: another account may be signed in by then.
export function limitFrom(result, now = Date.now) {
  if (!result || result.status === 'completed') return null;
  const text = String(result.tail ?? '');
  const line = text.replaceAll('\u2019', "'").replace(/\s+/g, ' ');
  if (!LATER.some((words) => words.test(line))) return null;
  const resets = resetTime(text, now());
  const until = Math.min(Number.isFinite(resets) ? resets : Infinity, now() + LOOK_AGAIN);
  return { reason: text.trim().slice(-600), until };
}

// Tirion also says "failed" when a test it ran failed. Somebody was there all the same.
export const answered = (result) => result?.status === 'completed' || Boolean(result?.asked || result?.finalText);

// One failed call says something about that call. Three in a row, on different work, say that nobody is
// answering, whatever the words are. Then waiting is better than writing off test after test.
function nobodyAnswers(result, streak, waits, now) {
  if (answered(result)) { streak.count = 0; return null; }
  streak.count += 1;
  if (streak.count < STREAK || waits >= LONGEST_STREAK_WAIT) return null;
  return { reason: `${streak.count} calls in a row failed: ${String(result?.tail ?? '').trim().slice(-600)}`, until: now() + LOOK_AGAIN };
}

export async function withPauses(fn, { streak = { count: 0 }, log = () => {}, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now } = {}) {
  for (let waits = 0; ; waits += 1) {
    const result = await fn();
    const limit = limitFrom(result, now) ?? nobodyAnswers(result, streak, waits, now);
    if (!limit) return result;
    const until = limit.until > now() ? limit.until : now() + LOOK_AGAIN;
    log({ type: 'paused', reason: limit.reason, until });
    await sleep(Math.max(0, until - now()));
    log({ type: 'continued', until });
  }
}
