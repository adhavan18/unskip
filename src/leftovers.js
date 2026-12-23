// Tirion indexes the code of every folder it works in and keeps the index: about 160 MB for each test, enough
// to fill a disk in one night. Once a test is finished its index is of no use. Tirion removes it by itself only
// after a week. The sessions stay, so that everything the crew did can still be read.
export async function dropTirionCache({ dir, run }) {
  const listed = await run(['tirion', 'workspaces', 'list', '--json']);
  if (listed.code !== 0) throw new Error(listed.stderr.trim() || 'Tirion did not list its workspaces.');
  const workspace = JSON.parse(listed.stdout).data.find((item) => item.paths.includes(dir));
  if (!workspace) return false;
  const cleaned = await run(['tirion', 'storage', 'clean', '--class', 'derived', '--workspace', workspace.id, '--yes']);
  if (cleaned.code !== 0) throw new Error(cleaned.stderr.trim() || 'Tirion did not remove its cache.');
  return true;
}
