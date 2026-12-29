import { mkdir, readFile, open, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

// All reads/mutations go through the same queue. Only a successfully committed
// snapshot becomes visible. A temporary file is flushed before atomic rename.
export async function createStore(file, seed) {
  await mkdir(dirname(file), {recursive:true});
  async function commit(value) {
    const temp = file + '.' + randomUUID() + '.tmp';
    let handle;
    try {
      handle = await open(temp, 'wx', 0o600);
      await handle.writeFile(JSON.stringify(value, null, 2) + '\n');
      await handle.sync();
      await handle.close();
      handle = undefined;
      await rename(temp, file);
      // Flush the parent directory where supported.
      try {
        const dir = await open(dirname(file), 'r');
        try { await dir.sync(); } finally { await dir.close(); }
      } catch (error) {
        if (!['EINVAL','EPERM','EISDIR','ENOTSUP','EBADF','EACCES'].includes(error.code)) {
          // Rename already committed; don't leave memory stale.
          process.stderr.write('Storage directory sync unavailable.\n');
        }
      }
    } finally {
      if (handle) await handle.close().catch(()=>{});
      await unlink(temp).catch(()=>{});
    }
  }
  let state;
  try {
    state = JSON.parse(await readFile(file, 'utf8'));
  } catch(error) {
    if (error.code !== 'ENOENT') throw new Error('Order store is unreadable; refusing to overwrite it.', {cause:error});
    state = structuredClone(seed);
    await commit(state);
  }
  if (state.schemaVersion !== 1 || !Array.isArray(state.orders)) {
    throw new Error('Unsupported or invalid order storage schema.');
  }
  let queue = Promise.resolve();
  function serialized(fn) {
    const result = queue.then(fn);
    queue = result.catch(()=>{});
    return result;
  }
  return {
    read: fn => serialized(() => structuredClone(fn(state))),
    mutate: fn => serialized(async () => {
      const draft = structuredClone(state);
      const result = fn(draft);
      await commit(draft);
      state = draft;
      return structuredClone(result);
    })
  };
}
