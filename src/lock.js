// Lets so many operations run at the same time, the others wait in line.
export function atMost(count) {
  const waiting = [];
  let running = 0;
  const next = () => {
    if (running >= count || !waiting.length) return;
    running += 1;
    waiting.shift()();
  };
  return async (operation) => {
    await new Promise((resolve) => { waiting.push(resolve); next(); });
    try { return await operation(); } finally { running -= 1; next(); }
  };
}

export const oneAtATime = () => atMost(1);
