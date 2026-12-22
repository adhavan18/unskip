const preferredKinds = new Set(['negate-condition', 'comparison', 'logical', 'return-undefined', 'delete-statement']);

function lineOrder(lines, max) {
  const ordered = [];
  const available = [...lines].sort((a, b) => a - b);
  while (available.length && ordered.length < max) {
    let bestIndex = 0;
    let bestDistance = -1;
    for (let index = 0; index < available.length; index += 1) {
      const line = available[index];
      const distance = ordered.length
        ? Math.min(...ordered.map((chosen) => Math.abs(chosen - line)))
        : Math.min(line - available[0], available.at(-1) - line);
      if (distance > bestDistance) {
        bestIndex = index;
        bestDistance = distance;
      }
    }
    ordered.push(available.splice(bestIndex, 1)[0]);
  }
  ordered.push(...available);
  return new Map(ordered.map((line, index) => [line, index]));
}

function spread(candidates, max) {
  const remaining = [...candidates];
  const selected = [];
  const lineCounts = new Map();
  const kindCounts = new Map();
  const positions = lineOrder(new Set(remaining.map(({ line }) => line)), max);
  while (selected.length < max && remaining.length) {
    let bestIndex = 0;
    let bestScore = Infinity;
    for (let index = 0; index < remaining.length; index += 1) {
      const mutant = remaining[index];
      const lineCount = lineCounts.get(mutant.line) ?? 0;
      const kindCount = kindCounts.get(mutant.kind) ?? 0;
      const score = Math.max(lineCount, kindCount) * 2 + lineCount + kindCount;
      const best = remaining[bestIndex];
      const bestLineCount = lineCounts.get(best.line) ?? 0;
      const bestKindCount = kindCounts.get(best.kind) ?? 0;
      const bestKindRank = preferredKinds.has(best.kind) ? 0 : 1;
      const kindRank = preferredKinds.has(mutant.kind) ? 0 : 1;
      if (score < bestScore || score === bestScore && (
        positions.get(mutant.line) < positions.get(best.line) ||
        positions.get(mutant.line) === positions.get(best.line) && (
          kindCount < bestKindCount || kindCount === bestKindCount && kindRank < bestKindRank
        )
      )) {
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

export async function bugCheck({ candidates, runTest, runSuite, max = 12, wanted = 1, firstCatch = false }) {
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
    if (onlyThisTest >= wanted || firstCatch && caught) break;
  }

  return { tried: results.length, caught, inconclusive, onlyThisTest, tooStrongToTell, results, proven: caught >= 1 };
}
