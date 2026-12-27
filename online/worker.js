importScripts('/engine/pyodide.js');
const engine = (async () => {
  const py = await loadPyodide({ indexURL: '/engine/' });
  await py.loadPackage('sqlite3');
  for (const name of ['caliper.py', 'checks.py', 'vocabulary.json', 'runtime.py']) {
    const data = await fetch('/' + name);
    if (!data.ok) throw Error(name);
    py.FS.writeFile(name, await data.text());
  }
  py.runPython('from runtime import dispatch, json');
  return py;
})();

// Only the cleaned database and partition labels survive a reload. The input
// archive and import key are never written to browser storage.
const storage = new Promise((resolve, reject) => {
  const req = indexedDB.open('caliper-workspace', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('state');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
async function record(key, value) {
  const db = await storage;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('state', value === undefined ? 'readonly' : 'readwrite');
    const store = tx.objectStore('state');
    const op =
      value === undefined ? store.get(key) : value === null ? store.clear() : store.put(value, key);
    tx.oncomplete = () => resolve(op.result);
    tx.onabort = () => reject(tx.error);
  });
}
let generation;
let practice = false;
async function handle({ path, body, file }) {
  if (path === 'erase') return record('workspace', null);
  if (path === 'restore' && !(await record('history'))) return false;
  const py = await engine;
  function call(route, payload = '{}') {
    py.globals.set('route', route);
    py.globals.set('payload', payload);
    return JSON.parse(py.runPython('json.dumps(dispatch(route,json.loads(payload)))'));
  }
  if (path === 'practice') {
    call('practice');
    practice = true;
    return true;
  }
  if (path === 'restore') {
    const history = await record('history');
    const blob = await record('database');
    if (!blob || !history) throw Error('Incomplete workspace');
    const stream = py.FS.open('study.sqlite', 'w');
    try {
      for (let i = 0; i < blob.size; i += 8388608) {
        const chunk = new Uint8Array(await blob.slice(i, i + 8388608).arrayBuffer());
        py.FS.write(stream, chunk, 0, chunk.length);
      }
    } finally {
      py.FS.close(stream);
    }
    generation = history.id;
    return call('restore', JSON.stringify(history.groups));
  }
  if (path === 'import') {
    if (await record('history')) throw Error('Workspace exists');
    py.FS.writeFile('input.zip', new Uint8Array(await file.arrayBuffer()));
    try {
      call('import');
    } finally {
      py.FS.unlink('input.zip');
    }
    const node = py.FS.lookupPath('study.sqlite').node;
    const blob = new Blob([node.contents.subarray(0, node.usedBytes)]);
    generation = crypto.randomUUID();
    await record('database', blob);
    await record('history', { id: generation, groups: call('groups') });
    practice = false;
    return true;
  }
  if (path === '/api/cohort' || path === '/api/verify-study') {
    if (practice) {
      const groups = await record('practice-v1').catch(() => null);
      if (groups) call('restore', JSON.stringify(groups));
      const result = call(path, body);
      await record('practice-v1', call('groups')).catch(() => {});
      return result;
    }
    const history = await record('history');
    if (!history || history.id !== generation) throw Error('Workspace changed');
    call('restore', JSON.stringify(history.groups));
    const result = call(path, body);
    await record('history', { id: generation, groups: call('groups') });
    return result;
  }
  return call(path, body);
}
self.onmessage = async ({ data }) => {
  try {
    const value = navigator.locks
      ? await navigator.locks.request('caliper-workspace', () => handle(data))
      : await handle(data);
    postMessage({ id: data.id, value });
  } catch (e) {
    postMessage({ id: data.id, error: true });
  }
};
