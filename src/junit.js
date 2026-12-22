function decodeXml(value = '') {
  let result = '';
  for (let index = 0; index < value.length;) {
    if (value[index] !== '&') { result += value[index++]; continue; }
    const end = value.indexOf(';', index + 1);
    if (end < 0) { result += value[index++]; continue; }
    const key = value.slice(index + 1, end);
    const lower = key.toLowerCase();
    let decoded;
    if (key.startsWith('#x') || key.startsWith('#X')) decoded = Number.parseInt(key.slice(2), 16);
    else if (key.startsWith('#')) decoded = Number(key.slice(1));
    else decoded = ({ amp: '&', lt: '<', gt: '>', quot: '\"', apos: "'" })[lower];
    if (decoded === undefined || (key.startsWith('#') && !isNumericEntity(key))) {
      result += value[index++];
    } else {
      result += key.startsWith('#') ? String.fromCodePoint(decoded) : decoded;
      index = end + 1;
    }
  }
  return result;
}

function isNameCharacter(character) {
  if (!character) return false;
  const code = character.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || character === '_' || character === ':' || character === '-';
}

function isSpace(character) {
  const code = character.charCodeAt(0);
  return code === 32 || code === 9 || code === 10 || code === 13;
}

function attributes(text) {
  const result = {};
  let index = 0;
  while (index < text.length) {
    while (index < text.length && isSpace(text[index])) index += 1;
    const start = index;
    while (index < text.length && isNameCharacter(text[index])) index += 1;
    if (index === start) { index += 1; continue; }
    const name = text.slice(start, index);
    while (index < text.length && isSpace(text[index])) index += 1;
    if (text[index] !== '=') continue;
    index += 1;
    while (index < text.length && isSpace(text[index])) index += 1;
    const quote = text[index];
    if (quote !== '\"' && quote !== "'") continue;
    const valueStart = ++index;
    const end = text.indexOf(quote, valueStart);
    if (end < 0) break;
    result[name] = decodeXml(text.slice(valueStart, end));
    index = end + 1;
  }
  return result;
}

function textContent(text) {
  let result = '';
  for (let index = 0; index < text.length;) {
    if (text.startsWith('<![CDATA[', index)) {
      const end = text.indexOf(']]>', index + 9);
      if (end < 0) break;
      result += text.slice(index + 9, end);
      index = end + 3;
    } else if (text[index] === '<') {
      const end = text.indexOf('>', index + 1);
      if (end < 0) break;
      index = end + 1;
    } else {
      const end = text.indexOf('<', index);
      result += decodeXml(text.slice(index, end < 0 ? text.length : end));
      index = end < 0 ? text.length : end;
    }
  }
  return result;
}

function tagEnd(xml, start) {
  let quote = '';
  for (let index = start + 1; index < xml.length; index += 1) {
    const character = xml[index];
    if (quote) {
      if (character === quote) quote = '';
    } else if (character === '\"' || character === "'") quote = character;
    else if (character === '>') return index;
  }
  return -1;
}

function tagName(value, start = 1) {
  let end = start;
  while (end < value.length && isNameCharacter(value[end])) end += 1;
  return value.slice(start, end);
}

function completeDocument(xml) {
  const suffix = xml.trimEnd();
  const closing = '</testsuites';
  const index = suffix.toLowerCase().lastIndexOf(closing);
  if (index < 0 || suffix[suffix.length - 1] !== '>') return false;
  const between = suffix.slice(index + closing.length, -1);
  return !between.trim();
}

function selfClosing(value) {
  let index = value.length - 2;
  while (index >= 0 && isSpace(value[index])) index -= 1;
  return value[index] === '/';
}

function closingName(value) {
  let index = 2;
  while (index < value.length && isSpace(value[index])) index += 1;
  return tagName(value, index);
}

function tokens(xml) {
  const result = [];
  for (let index = 0; index < xml.length;) {
    if (xml[index] !== '<') {
      const end = xml.indexOf('<', index);
      const next = end < 0 ? xml.length : end;
      result.push(xml.slice(index, next));
      index = next;
      continue;
    }
    let end;
    if (xml.startsWith('<!--', index)) end = xml.indexOf('-->', index + 4) + 2;
    else if (xml.startsWith('<![CDATA[', index)) end = xml.indexOf(']]>', index + 9) + 2;
    else if (xml.startsWith('<?', index)) end = xml.indexOf('?>', index + 2) + 1;
    else end = tagEnd(xml, index);
    if (end < 0) { result.push(xml.slice(index)); break; }
    result.push(xml.slice(index, end + 1));
    index = end + 1;
  }
  return result;
}

function isNumericEntity(key) {
  if (!key.startsWith('#')) return true;
  if (key[1] === 'x' || key[1] === 'X') {
    if (key.length < 3) return false;
    for (let index = 2; index < key.length; index += 1) {
      const code = key.charCodeAt(index);
      if (!((code >= 48 && code <= 57) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102))) return false;
    }
    return true;
  }
  if (key.length < 2) return false;
  for (let index = 1; index < key.length; index += 1) if (key[index] < '0' || key[index] > '9') return false;
  return true;
}


export function readCases(xml) {
  if (typeof xml !== 'string') throw new TypeError('JUnit XML must be text');
  if (!completeDocument(xml)) throw new Error('JUnit XML is cut off (missing closing </testsuites>)');
  const cases = [];
  const suites = [];
  let current = null;
  let failure = null;
  for (const value of tokens(xml)) {
    if (value.startsWith('<!--') || value.startsWith('<?')) continue;
    if (value.startsWith('<![CDATA[')) {
      if (failure) failure.text += value.slice(9, -3).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      continue;
    }
    if (value.startsWith('</')) {
      const name = closingName(value);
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
    const selfClosed = selfClosing(value);
    const name = tagName(value);
    const attrs = attributes(value.slice(name.length + 1, selfClosed ? value.lastIndexOf('/') : -1));
    if (name === 'testsuite') {
      if (attrs.file && attrs.name !== attrs.file) suites.push(attrs.name ?? '');
      else suites.push(null);
      if (selfClosed) suites.pop();
    } else if (name === 'testcase') {
      current = { file: attrs.file ?? '', line: Number(attrs.line) || 0, parents: suites.filter(Boolean), title: attrs.name ?? '', status: 'passed', message: '', ms: Number(attrs.time ?? 0) * 1000 };
      if (selfClosed) { cases.push(current); current = null; }
    } else if (name === 'skipped' && current) current.status = 'skipped';
    else if ((name === 'failure' || name === 'error') && current) {
      current.status = 'failed';
      failure = { text: '', message: attrs.message ? decodeXml(attrs.message) : '' };
    }
  }
  return cases;
}
