function decodeXml(value = '') {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (entity, key) => {
    if (key[0] === '#') return String.fromCodePoint(key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1)));
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[key.toLowerCase()];
  });
}

function attributes(text) {
  const result = {};
  for (const match of text.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) result[match[1]] = decodeXml(match[2] ?? match[3]);
  return result;
}

function textContent(text) {
  return text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, '').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, key) => decodeXml(`&${key};`));
}

export function readCases(xml) {
  if (typeof xml !== 'string') throw new TypeError('JUnit XML must be text');
  if (!/<\/testsuites\s*>\s*$/i.test(xml)) throw new Error('JUnit XML is cut off (missing closing </testsuites>)');
  const cases = [];
  const suites = [];
  let current = null;
  let failure = null;
  for (const token of xml.matchAll(/<!--[\s\S]*?-->|<\?[^>]*\?>|<!\[CDATA\[[\s\S]*?\]\]>|<[^>]+>|[^<]+/g)) {
    const value = token[0];
    if (value.startsWith('<!--') || value.startsWith('<?')) continue;
    if (value.startsWith('<![CDATA[')) {
      if (failure) failure.text += value.slice(9, -3).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      continue;
    }
    if (value.startsWith('</')) {
      const name = value.slice(2, -1).trim().split(/\s/)[0];
      if (name === 'failure' || name === 'error') {
        if (current && failure) current.message = textContent(failure.text) || failure.message;
        failure = null;
      } else if (name === 'testcase') {
        if (current) cases.push(current);
        current = null;
        failure = null;
      } else if (name === 'testsuite') suites.pop();
      continue;
    }
    if (value[0] !== '<') {
      if (failure) failure.text += value;
      continue;
    }
    const selfClosing = /\/>$/.test(value);
    const name = value.slice(1).match(/^([\w:-]+)/)?.[1];
    const attrs = attributes(value.slice(name?.length + 1, selfClosing ? -2 : -1));
    if (name === 'testsuite') {
      if (attrs.file && attrs.name !== attrs.file) suites.push(attrs.name ?? '');
      else suites.push(null);
      if (selfClosing) suites.pop();
    } else if (name === 'testcase') {
      current = { file: attrs.file ?? '', line: Number(attrs.line) || 0, parents: suites.filter(Boolean), title: attrs.name ?? '', status: 'passed', message: '', ms: Number(attrs.time ?? 0) * 1000 };
      if (selfClosing) { cases.push(current); current = null; }
    } else if (name === 'skipped' && current) current.status = 'skipped';
    else if ((name === 'failure' || name === 'error') && current) {
      current.status = 'failed';
      failure = { text: '', message: attrs.message ? decodeXml(attrs.message) : '' };
    }
  }
  return cases;
}
