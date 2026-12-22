import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readCases } from '../src/junit.js';

test('readCases reads Bun JUnit file and nested describe cases', async () => {
  const xml = await readFile(new URL('./fixtures/bun-junit.xml', import.meta.url), 'utf8');
  const cases = readCases(xml);
  assert.deepEqual(cases[0], {
    file: 'test/test311.js',
    line: 9,
    parents: ['Test 311 Special SEARCHors'],
    title: '0. Create database ',
    status: 'skipped',
    message: '',
    ms: 0,
  });
  assert.deepEqual(cases[3], {
    file: 'test/test117.js',
    line: 20,
    parents: ['Test 117 - Table name resolution'],
    title: '1. One table',
    status: 'passed',
    message: '',
    ms: 13.741,
  });
});

test('readCases decodes entities, CDATA and multiline failure text and rejects truncated XML', () => {
  const xml = '<testsuites><testsuite name="bun test"><testsuite name="file.js" file="file.js"><testsuite name="outer &amp; more" file="file.js"><testsuite name="inner" file="file.js"><testcase name="bad &quot;case&quot;" file="file.js" line="7" time="0.025"><failure message="failed &amp;" >first line\n<![CDATA[second <line>]]></failure></testcase></testsuite></testsuite></testsuite></testsuites>';
  assert.deepEqual(readCases(xml), [{ file: 'file.js', line: 7, parents: ['outer & more', 'inner'], title: 'bad "case"', status: 'failed', message: 'first line\nsecond <line>', ms: 25 }]);
  assert.throws(() => readCases(xml.slice(0, -12)), /cut off/i);
});

test('readCases scans quoted attributes containing greater-than characters', () => {
  assert.deepEqual(readCases('<testsuites><testcase name="a > b" file="x&amp;y.js"/></testsuites>'), [{
    file: 'x&y.js', line: 0, parents: [], title: 'a > b', status: 'passed', message: '', ms: 0,
  }]);
});

test('readCases handles large unterminated attributes and repeated less-than signs quickly', () => {
  const start = performance.now();
  assert.deepEqual(readCases(`<testsuites><testcase name="${'a'.repeat(200_000)}</testsuites>`), []);
  assert.deepEqual(readCases(`<testsuites>${'<'.repeat(200_000)}</testsuites>`), []);
  assert.ok(performance.now() - start < 1000);
});

test('readCases decodes entity text once', () => {
  const cases = readCases('<testsuites><testcase name="x"><failure>&amp;lt;</failure></testcase></testsuites>');
  assert.equal(cases[0].message, '&lt;');
});
