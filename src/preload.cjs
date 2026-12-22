const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { syncBuiltinESMExports } = Module;

const file = process.env.UNSKIP_FILE;
const from = Number(process.env.UNSKIP_FROM);
const to = Number(process.env.UNSKIP_TO);
const output = process.env.UNSKIP_OUT;
Error.stackTraceLimit = Math.max(Error.stackTraceLimit ?? 0, 32);
let count = Number(fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : 0) || 0;

function inTarget() {
  if (!file || !output) return false;
  return new Error().stack.split('\n').some((line) => {
    let frame = line;
    if (frame.endsWith(')')) {
      const open = frame.lastIndexOf('(');
      if (open < 0) return false;
      frame = frame.slice(open + 1, -1);
    } else {
      const marker = frame.lastIndexOf('at ');
      if (marker < 0) return false;
      frame = frame.slice(marker + 3);
    }
    const lastColon = frame.lastIndexOf(':');
    const previousColon = frame.lastIndexOf(':', lastColon - 1);
    if (lastColon < 0 || previousColon < 0) return false;
    const lineNumber = Number(frame.slice(previousColon + 1, lastColon));
    const columnNumber = Number(frame.slice(lastColon + 1));
    if (!Number.isInteger(lineNumber) || !Number.isInteger(columnNumber)) return false;
    const source = frame.slice(0, previousColon);
    const resolved = source.startsWith('file://') ? decodeURIComponent(new URL(source).pathname) : source;
    return path.resolve(resolved) === path.resolve(file) && lineNumber >= from && lineNumber <= to;
  });
}

function counted(fn) {
  return function (...args) {
    if (inTarget()) {
      count += 1;
      fs.writeFileSync(output, String(count));
    }
    return Reflect.apply(fn, this, args);
  };
}

function wrapNamespace(namespace) {
  for (const key of Reflect.ownKeys(namespace)) {
    const value = namespace[key];
    if (key === 'AssertionError' || typeof value !== 'function') continue;
    namespace[key] = counted(value);
  }
}

const originalStrict = assert.strict;
wrapNamespace(assert);
wrapNamespace(originalStrict);
assert.strict = originalStrict;
const callableAssert = counted(assert);
for (const key of Reflect.ownKeys(assert)) {
  if (key !== 'length' && key !== 'name' && key !== 'prototype') {
    Object.defineProperty(callableAssert, key, Object.getOwnPropertyDescriptor(assert, key));
  }
}
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  const loaded = Reflect.apply(originalLoad, this, [request, parent, isMain]);
  if (request === 'assert' || request === 'node:assert') return callableAssert;
  if (request === 'assert/strict' || request === 'node:assert/strict') return originalStrict;
  return loaded;
};
require('node:assert/strict');
require('assert/strict');
syncBuiltinESMExports();


