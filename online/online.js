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
      if (error) reject(Error('Check your filters or reload to restart the browser engine.'));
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
let practiceReady;
function startPractice() {
  if (!practiceReady)
    practiceReady = engineCall('practice').catch((error) => {
      practiceReady = null;
      throw error;
    });
  return practiceReady;
}
window.caliperOnline = async (path, options) => {
  const snap = await snapshot;
  if (path === '/api/drugs') return snap.drugs;
  await ready;
  if (!loaded) {
    if (path === '/api/overview') return snap.overview;
    if (path === '/api/verify-study') return { ...snap.verify, saved: true };
    if (path === '/api/study') return { ...snap.searches[0].result, source: 'official-report' };
    if (['/api/cohort', '/api/plan', '/api/practice-check'].includes(path)) {
      await startPractice();
      const result = await engineCall(
        path === '/api/practice-check' ? '/api/verify-study' : path,
        options?.body,
      );
      return { ...result, source: 'practice-v1' };
    }
  }
  if (path === '/api/study') return engineCall('/api/cohort', JSON.stringify(preset));
  return engineCall(path, options?.body);
};
function practiceMode() {
  $('mode').textContent = 'Ready to explore';
  $('source-note').textContent =
    'The study and cleaning report show official results. Build a search to try your own rules on generated examples.';
  $('practice-note').hidden = false;
  $('result-label').textContent = 'LIVE RESULT - GENERATED EXAMPLES';
  $('verify-study').textContent = 'View saved verification';
  $('import').hidden = false;
  $('practice-check').onclick = async () => {
    const button = $('practice-check');
    button.disabled = true;
    $('practice-status').textContent = 'Comparing the study rules in SQL and Python...';
    try {
      const r = await window.caliperOnline('/api/practice-check');
      $('practice-status').textContent =
        r.status === 'match'
          ? 'Both methods found the same ' + r.sql + ' example patients using the study rules.'
          : 'No matching result could be released.';
    } catch (e) {
      $('practice-status').textContent = e.message;
    } finally {
      button.disabled = false;
    }
  };
}
function imported() {
  loaded = true;
  $('practice-note').hidden = true;
  $('result-label').textContent = 'YOUR RESULT - IMPORTED STUDY';
  $('source-note').textContent = 'Searches and verification now run on your imported files.';
  $('import').hidden = false;
  document.getElementById('mode').textContent = 'Your study is saved in this browser';
  document.getElementById('openZip').hidden = true;
  document.getElementById('erase').hidden = false;
  document.getElementById('verify-study').textContent = 'Verify study';
}
const ready = Promise.all([
  engineCall('restore'),
  new Promise((resolve) => window.addEventListener('DOMContentLoaded', resolve, { once: true })),
])
  .then(([found]) => {
    if (found) imported();
    else practiceMode();
    $('openZip').disabled = false;
  })
  .catch(async () => {
    if (document.readyState !== 'complete')
      await new Promise((resolve) => window.addEventListener('load', resolve, { once: true }));
    practiceMode();
    $('mode').textContent = 'Practice mode - browser storage unavailable';
    $('erase').hidden = false;
  });
document.getElementById('erase').onclick = async () => {
  if (!confirm('Delete this browser’s study, saved filters and query history?')) return;
  try {
    await engineCall('erase');
    localStorage.removeItem('caliper.form');
    localStorage.removeItem('caliper.controls');
    localStorage.removeItem('caliper.example');
    localStorage.removeItem('caliper.history.imported');
    localStorage.removeItem('caliper.history.practice-v1');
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
    await startPractice();
    await engineCall('import', null, file);
    clearInterval(timer);
    imported();
    localStorage.removeItem('caliper.form');
    localStorage.removeItem('caliper.history.imported');
    document.getElementById('crosscheck').hidden = true;
    document.getElementById('answer').textContent = 'Checking…';
    studyReceipt = null;
    document.getElementById('download').hidden = true;
    for (const id of ['sources', 'metrics', 'quality-story']) $(id).replaceChildren();
    document.getElementById('ledger').replaceChildren(element('summary', 'Compare all four files'));
    document.getElementById('receipt-import-status').textContent = '';
    await overview();
    showStudy(await window.caliperOnline('/api/study'));
    await openWorkspace();
  } catch (e) {
    document.getElementById('mode').textContent = e.message + ' Saved demo still active.';
    document.getElementById('openZip').disabled = false;
  } finally {
    clearInterval(timer);
  }
};
