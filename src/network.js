const LOOK_AGAIN = 15 * 1000;
const BLIP = /could not resolve|network|connection|couldn.t reach|timed out|ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|TLS|unexpected EOF/i;

export async function isOnline() {
  try {
    await fetch('https://github.com', { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000) });
    return true;
  } catch { return false; }
}

// Runs a step that needs the network. When it fails while we are offline, that says nothing about the step:
// wait for the network and do it again. A drop that is already over is tried again twice.
export async function overNetwork(step, { failed, text, log = () => {}, online = isOnline, sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
  let blips = 0;
  while (true) {
    const result = await step();
    if (!failed(result)) return result;
    if (await online()) {
      blips += 1;
      if (blips > 2 || !BLIP.test(text(result))) return result;
      await sleep(LOOK_AGAIN);
      continue;
    }
    log({ type: 'offline' });
    do { await sleep(LOOK_AGAIN); } while (!await online());
    log({ type: 'online' });
  }
}
