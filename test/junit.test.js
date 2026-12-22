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
