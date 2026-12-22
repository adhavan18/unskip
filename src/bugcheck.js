function spread(candidates, max) {
  const remaining = [...candidates];
  const selected = [];
  const lineCounts = new Map();
  const kindCounts = new Map();
  while (selected.length < max && remaining.length) {
    let bestIndex = 0;
    let bestScore = Infinity;
    for (let index = 0; index < remaining.length; index += 1) {
      const mutant = remaining[index];
      const lineCount = lineCounts.get(mutant.line) ?? 0;
      const kindCount = kindCounts.get(mutant.kind) ?? 0;
      const score = Math.max(lineCount, kindCount) * 2 + lineCount + kindCount;
      if (score < bestScore) {
        bestIndex = index;
        bestScore = score;
      }
    }
    const [mutant] = remaining.splice(bestIndex, 1);
    selected.push(mutant);
    lineCounts.set(mutant.line, (lineCounts.get(mutant.line) ?? 0) + 1);
    kindCounts.set(mutant.kind, (kindCounts.get(mutant.kind) ?? 0) + 1);
  }
  return selected;
}

export async function bugCheck({ candidates, runTest, runSuite, max = 12, wanted = 1 }) {
  const triedMutants = spread(candidates, Math.max(0, max));
  const results = [];
  let caught = 0;
  let inconclusive = 0;
  let onlyThisTest = 0;
  let tooStrongToTell = 0;

  for (const mutant of triedMutants) {
    const test = await runTest(mutant);
    let suite = null;
    if (test === 'fail') {
      caught += 1;
      suite = await runSuite(mutant);
      if (suite === 'pass') onlyThisTest += 1;
      else if (suite === 'timeout' || suite === 'error') tooStrongToTell += 1;
    } else if (test === 'timeout' || test === 'error') {
      inconclusive += 1;
    }
    results.push({ mutant, test, suite });
    if (onlyThisTest >= wanted) break;
  }

  return { tried: results.length, caught, inconclusive, onlyThisTest, tooStrongToTell, results, proven: caught >= wanted };
}
