import { closeSync, fsyncSync, openSync, readFileSync, readSync, statSync, writeSync } from 'node:fs';

const sensitiveName = /KEY|TOKEN|SECRET|PASSWORD/i;
const hidden = '[hidden]';

function secretValues() {
  return Object.entries(process.env)
    .filter(([name, value]) => sensitiveName.test(name) && value)
    .map(([, value]) => value)
    .sort((a, b) => b.length - a.length);
}

function clean(value, secrets, key = '') {
  if (sensitiveName.test(key)) return hidden;
  if (typeof value === 'string') return secrets.reduce((text, secret) => text.split(secret).join(hidden), value);
  if (Array.isArray(value)) return value.map((entry) => clean(entry, secrets));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, clean(entry, secrets, name)]));
  }
  return value;
}

export function openLog(file) {
  const fd = openSync(file, 'a+');
  const size = statSync(file).size;
  if (size > 0) {
    const last = Buffer.alloc(1);
    readSync(fd, last, 0, 1, size - 1);
    if (last[0] !== 10) {
      writeSync(fd, '\n');
      fsyncSync(fd);
    }
  }
  let closed = false;
  return {
    write(event) {
      if (closed) throw new Error('Log is closed');
      const secrets = secretValues();
      const safe = clean(event, secrets);
      const record = { ...safe, at: new Date().toISOString() };
      const line = `${JSON.stringify(record)}\n`;
      writeSync(fd, line);
      fsyncSync(fd);
      return record;
    },
    close() {
      if (closed) return;
      fsyncSync(fd);
      closeSync(fd);
      closed = true;
    },
  };
}

export function readLog(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { events: [], broken: 0 };
    throw error;
  }
  const events = [];
  let broken = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line);
      if (!event || typeof event !== 'object' || Array.isArray(event)) throw new Error('Not an event object');
      events.push(event);
    } catch {
      broken += 1;
    }
  }
  return { events, broken };
}

export function toText(event) {
  const at = event.at ? new Date(event.at).toISOString().slice(11, 16) : '--:--';
  const type = String(event.type ?? 'event').padEnd(8).slice(0, 8);
  const title = event.title ? ` "${event.title}"` : '';
  const summary = event.verdict ? `${event.verdict}${event.runs != null ? ` ${event.runs}` : ''}` : event.message ?? '';
  const assertions = event.assertions == null ? '' : `, ${event.assertions} checks`;
  return `${at}  ${type} ${event.file ?? ''}${title}${summary ? `: ${summary}${assertions}` : ''}`.trimEnd();
}

export { clean as redact };
