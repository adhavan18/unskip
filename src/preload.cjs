const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { syncBuiltinESMExports } = Module;

const file = process.env.UNSKIP_FILE;
const from = Number(process.env.UNSKIP_FROM);
const to = Number(process.env.UNSKIP_TO);
const output = process.env.UNSKIP_OUT;
let count = Number(fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : 0) || 0;

function inTarget() {
  if (!file || !output) return false;
  return new Error().stack.split('\n').some((line) => {
    const match = line.match(/\((.*):(\d+):(\d+)\)$/) || line.match(/at (.*):(\d+):(\d+)$/);
    if (!match) return false;
    const frame = match[1].startsWith('file://') ? decodeURIComponent(new URL(match[1]).pathname) : match[1];
    return path.resolve(frame) === path.resolve(file) && Number(match[2]) >= from && Number(match[2]) <= to;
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

if (typeof globalThis.expect === 'function') {
  const originalExpect = globalThis.expect;
  globalThis.expect = function (...args) {
    const result = Reflect.apply(originalExpect, this, args);
    for (const key of Reflect.ownKeys(result)) {
      if (typeof result[key] === 'function') result[key] = counted(result[key]);
    }
    return result;
  };
}
