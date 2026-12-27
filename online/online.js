const snapshot = fetch('/results.json').then((r) => r.json());
let worker,
  loaded = false,
  next = 0;
const pending = new Map();
function engineCall(path, body, file) {
  if (!worker) {
    worker = new Worker('/worker.js');
    worker.onmessage = ({ data: { id, value, error } }) => {
      const { resolve, reject } = pending.get(id);
      pending.delete(id);
      if (error) reject(Error('Check the official ZIP, browser memory or query fields.'));
      else resolve(value);
    };
    worker.onerror = () => {
      for (const x of pending.values())
        x.reject(Error('Browser engine unavailable. Try a desktop browser.'));
      pending.clear();
      worker = null;
    };
  }
  return new Promise((resolve, reject) => {
    pending.set(++next, { resolve, reject });
    worker.postMessage({ id: next, path, body, file });
  });
}
window.caliperOnline = async (path, options) => {
  const snap = await snapshot;
  if (path !== '/api/drugs') await ready;
  if (path === '/api/drugs') return snap.drugs;
  if (!loaded) {
    if (path === '/api/overview') return snap.overview;
    if (path === '/api/verify-study') return snap.verify;
    if (path === '/api/cohort' || path === '/api/plan') {
      const key = JSON.parse(options.body);
      const result = snap.searches.find((x) =>
        Object.keys({ ...key, ...x.query }).every((k) => key[k] === x.query[k]),
      );
      if (!result)
        throw Error(
          'Import the official ZIP above to run custom filters. The study and three shortcuts work without it.',
        );
      return path === '/api/plan' ? result.plan : result.result;
    }
  }
  return engineCall(path, options?.body);
};
function imported() {
  loaded = true;
  document.getElementById('mode').textContent = 'Your study is saved in this browser';
  document.getElementById('openZip').hidden = true;
  document.getElementById('erase').hidden = false;
  document.getElementById('verify-study').textContent = 'Verify study';
}
const ready = engineCall('restore')
  .then((found) => {
    if (found) imported();
    else
      document.getElementById('mode').textContent = 'Explore the sample study or import your own copy';
    document.getElementById('openZip').disabled = false;
  })
  .catch(() => {
    document.getElementById('mode').textContent =
      'Storage unavailable. Showing sample results only. Reload to retry.';
    document.getElementById('erase').hidden = false;
  });
document.getElementById('erase').onclick = async () => {
  if (!confirm('Delete this browser’s study, saved filters and query history?')) return;
  try {
    await engineCall('erase');
    localStorage.removeItem('caliper.form');
    localStorage.removeItem('caliper.controls');
    localStorage.removeItem('caliper.example');
    location.reload();
  } catch {
    document.getElementById('mode').textContent = 'Could not clear storage. Check site permissions.';
  }
};
document.getElementById('openZip').onclick = () => document.getElementById('zip').click();
document.getElementById('zip').onchange = async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = '';
  if (file.size > 85000000) {
    document.getElementById('mode').textContent = 'Choose the original Dumroo ZIP under 85 MB.';
    return;
  }
  document.getElementById('openZip').disabled = true;
  const start = Date.now();
  const timer = setInterval(() => {
    document.getElementById('mode').textContent =
      'Building SQLite in this tab · ' +
      Math.floor((Date.now() - start) / 1000) +
      ' seconds. Keep this tab open.';
  }, 500);
  try {
    await engineCall('import', null, file);
    imported();
    localStorage.removeItem('caliper.form');
    document.getElementById('crosscheck').hidden = true;
    document.getElementById('answer').textContent = 'Checking…';
    studyReceipt = null;
    document.getElementById('download').hidden = true;
    for (const id of ['sources', 'metrics', 'quality-story']) $(id).replaceChildren();
    document.getElementById('ledger').replaceChildren(element('summary', 'Compare all four files'));
    document.getElementById('receipt-import-status').textContent = '';
    await overview();
    applyPreset();
  } catch (e) {
    document.getElementById('mode').textContent = e.message + ' Saved demo still active.';
    document.getElementById('openZip').disabled = false;
  } finally {
    clearInterval(timer);
  }
};
