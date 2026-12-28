const preset = {
  diagnosis: '44054006',
  drug: 'metformin',
  age: 18,
  lab: '4548-4',
  threshold: 5.7,
  timing: 'after',
};
const $ = (id) => document.getElementById(id);
const fmt = (number) => (number === null ? 'Withheld' : new Intl.NumberFormat().format(number));
request('/api/drugs')
  .then((names) => {
    $('medications').replaceChildren(...names.map((name) => element('option', name)));
  })
  .catch(() => {
    $('medications').replaceChildren();
  });
const fields = $('filters').elements;
const labels = {
  patients: 'Patients',
  conditions: 'Diagnoses',
  medications: 'Prescriptions',
  observations: 'Observations',
};
function saveState(key, value) {
  try {
    localStorage.setItem('caliper.' + key, JSON.stringify(value));
  } catch {}
}
function readState(key) {
  try {
    return JSON.parse(localStorage.getItem('caliper.' + key));
  } catch {
    return null;
  }
}
function rememberForm(applied) {
  const values = Object.fromEntries(new FormData($('filters')));
  saveState('form', { values, applied });
}
let sequence = 0;
let replaySequence = 0;
let receipt;
let studyReceipt;
const historyLabels = {
  diagnosis: 'Diagnosis', drug: 'Medication', age: 'Minimum age',
  lab: 'Lab test', threshold: 'Lab result above', timing: 'Lab timing',
};
const historySources = {
  'practice-v1': 'Practice dataset',
  imported: 'Imported dataset',
  local: 'Local dataset',
};
let historySource = 'local';
let localHistory = [];
let selectedRun = -1;

function getHistory() {
  if (historySource === 'local') return localHistory;
  const saved = readState('history.' + historySource);
  return Array.isArray(saved) ? saved : [];
}

function describeFilter(key, value) {
  if (value === undefined) return 'Any';
  if (key === 'diagnosis' && value === '44054006') return 'Type 2 diabetes';
  if (key === 'lab' && value === '4548-4') return 'HbA1c';
  if (key === 'timing') return value === 'after' ? 'After first dose' : 'Any date';
  return String(value);
}

function renderHistory() {
  const history = getHistory();
  $('history-source').textContent = historySources[historySource];
  $('history-empty').hidden = history.length > 0;
  $('history-caption').hidden = history.length === 0;
  const max = Math.max(1, ...history.map((entry) => entry.count ?? 0));
  $('history-bars').replaceChildren(...history.map((entry, i) => {
    const item = element('li');
    const count = entry.count === null ? 'Withheld' : fmt(entry.count);
    const button = element('button', undefined, 'history-bar');
    button.type = 'button';
    button.setAttribute('aria-label', 'Search ' + entry.number + ', ' + count);
    button.setAttribute('aria-pressed', String(i === selectedRun));
    const track = element('span', undefined, 'history-track');
    const fill = element('span', entry.count === null ? '–' : '', 'history-fill');
    fill.dataset.withheld = String(entry.count === null);
    // The native meter supplies a proportional position without inline CSS.
    if (entry.count !== null) {
      const meter = element('meter');
      meter.max = max;
      meter.value = entry.count;
      meter.setAttribute('aria-hidden', 'true');
      fill.append(meter);
    }
    track.append(fill);
    button.append(element('strong', entry.count === null ? '–' : count), track,
      element('span', '#' + entry.number));
    button.onclick = () => {
      selectedRun = i;
      renderHistory();
      $('history-bars').children[i].firstElementChild.focus();
    };
    item.append(button);
    return item;
  }));
  const entry = history[selectedRun];
  $('history-run-title').textContent = entry ? 'Search ' + entry.number : 'Select a search';
  $('history-result').textContent = entry
    ? (entry.count === null ? 'Count withheld by privacy rules' : fmt(entry.count) + ' patients')
    : '';
  $('history-filters').replaceChildren();
  $('history-changes').textContent = '';
  $('history-replay').hidden = !entry;
  $('history-reference-label').hidden = !entry || history.length < 2;
  if (!entry) return;
  for (const [key, value] of Object.entries(entry.filters)) {
    if (Object.hasOwn(historyLabels, key)) {
      $('history-filters').append(element('li', historyLabels[key] + ' · ' + describeFilter(key, value)));
    }
  }
  const reference = $('history-reference');
  reference.replaceChildren(...history.flatMap((run, i) => {
    if (i === selectedRun) return [];
    const option = element('option', 'Search ' + run.number);
    option.value = i;
    return [option];
  }));
  reference.value = String(selectedRun > 0 ? selectedRun - 1 : 1);
  function describeComparison() {
    const previous = history[Number(reference.value)];
    if (!reference.value || !previous) return;
    const changed = Object.keys(historyLabels).filter((key) => entry.filters[key] !== previous.filters[key]);
    const detail = changed.length
      ? 'Changed since search ' + previous.number + ' · ' + changed.map((key) =>
        historyLabels[key] + ' from ' + describeFilter(key, previous.filters[key]) +
        ' to ' + describeFilter(key, entry.filters[key])).join(', ')
      : 'Same filters as search ' + previous.number;
    let delta = '';
    if (entry.count !== null && previous.count !== null) {
      const difference = entry.count - previous.count;
      delta = difference === 0 ? ' Same total.' : ' ' + fmt(Math.abs(difference)) +
        (difference > 0 ? ' more' : ' fewer') + ' patients.';
    }
    $('history-changes').textContent = detail + '.' + delta;
  }
  reference.onchange = describeComparison;
  describeComparison();
  $('history-replay').onclick = () => {
    for (const key of Object.keys(preset)) {
      fields.namedItem(key).value = entry.filters[key] ?? (key === 'timing' ? 'any' : '');
    }
    $('filters').dispatchEvent(new Event('input'));
    $('builder-title').scrollIntoView({ block: 'start' });
    $('run').focus({ preventScroll: true });
  };
}

function recordRun(result, filters, remember) {
  historySource = result.source === 'practice-v1' ? result.source : window.caliperOnline ? 'imported' : 'local';
  const history = getHistory();
  if (remember || history.length === 0) {
    history.push({
      number: (history.at(-1)?.number ?? 0) + 1,
      count: result.suppressed ? null : result.count,
      filters,
    });
    history.splice(0, Math.max(0, history.length - 8));
    if (historySource !== 'local') saveState('history.' + historySource, history);
    else localHistory = history;
  }
  selectedRun = history.length - 1;
  renderHistory();
}
function element(tag, text, klass) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (klass) node.className = klass;
  return node;
}
async function request(path, options) {
  if (window.caliperOnline) return window.caliperOnline(path, options);
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The request failed.');
  return data;
}
function methodStep(title, detail) {
  const step = element('li');
  step.append(element('strong', title), element('span', detail));
  return step;
}
function showMethod(result, filters) {
  const steps = [];
  if (filters.diagnosis) {
    const name =
      filters.diagnosis === '44054006' ? 'type 2 diabetes' : 'diagnosis code ' + filters.diagnosis;
    steps.push(
      methodStep('Look for a diagnosis', 'Include anyone diagnosed with ' + name + ' at any time.'),
    );
  }
  if (filters.drug)
    steps.push(
      methodStep(
        'Find the first prescription',
        'Use the earliest day each person started ' + filters.drug + '.',
      ),
    );
  if (filters.age !== undefined)
    steps.push(methodStep('Check age', 'They must have been at least ' + filters.age + ' on that day.'));
  if (filters.lab) {
    const name = filters.lab === '4548-4' ? 'HbA1c' : 'test ' + filters.lab;
    const limit =
      filters.threshold === undefined
        ? ''
        : ' above ' + filters.threshold + (filters.lab === '4548-4' ? '%' : '');
    const timing =
      filters.timing === 'after' ? ' on a later day than the first prescription' : ' on any date';
    steps.push(
      methodStep(
        'Check the test result',
        'Look for at least one ' + name + ' result' + limit + timing + '.',
      ),
    );
  }
  steps.push(
    methodStep(
      'Count each person once',
      result.suppressed
        ? 'Withheld. This count could expose a group of fewer than 10, alone or alongside earlier results.'
        : fmt(result.count) + ' people matched. Repeated tests count only once.',
    ),
  );
  $('rules').replaceChildren(...steps);
  $('method-status').textContent = 'Here’s how we counted.';
}
function showStudy(result) {
  $('answer').replaceChildren(
    element(
      'strong',
      result.suppressed ? 'Withheld' : fmt(result.count),
      result.suppressed ? 'count withheld' : 'count',
    ),
    element('span', result.suppressed ? 'Privacy protection enabled' : result.measure),
  );

  studyReceipt = { schema: 'caliper-receipt/1', ...result, filters: { ...preset } };
  $('download').hidden = false;
}
async function run(remember = true) {
  const current = ++sequence;
  const query = {};
  for (const name of Object.keys(preset)) {
    const value = fields.namedItem(name).value.trim();
    if (value !== '') query[name] = ['age', 'threshold'].includes(name) ? Number(value) : value;
  }
  $('custom-result').textContent = 'Checking…';
  $('run').disabled = true;
  $('history-example').disabled = true;
  $('rules').replaceChildren();
  $('plan').hidden = true;
  $('method-status').textContent = 'Counting people who match…';

  $('save-custom').disabled = true;
  try {
    const result = await request('/api/cohort', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(query),
    });
    if (current !== sequence) return;
    const isStudy = Object.keys(preset).every((key) => query[key] === preset[key]);
    if (isStudy && !window.caliperOnline) showStudy(result);
    $('custom-result').textContent = result.suppressed ? 'Withheld' : fmt(result.count) + ' patients';
    if (remember) rememberForm(true);
    recordRun(result, query, remember);
    showMethod(result, query);
    request('/api/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(query),
    })
      .then((plan) => {
        if (current !== sequence) return;
        $('bindings').replaceChildren(
          ...Object.entries(plan.bindings).map(([k, v]) => element('span', k + ' = ' + v)),
        );
        $('statement').textContent = plan.statement.replace(
          / (from patients|join \(select|where exists|and exists|group by)/gi,
          '\n$1',
        );
        $('plan').hidden = false;
      })
      .catch(() => {
        if (current === sequence) $('plan').hidden = true;
      });
    receipt = { schema: 'caliper-receipt/1', ...result, filters: query };

    $('save-custom').disabled = false;
    $('study-question').textContent = result.suppressed
      ? 'Try removing a filter to include more people.'
      : '';
    $('download').hidden = !studyReceipt;
    return result;
  } catch (error) {
    if (current === sequence) {
      $('custom-result').textContent = 'Check filters';
      $('study-question').textContent = '';
      $('method-status').textContent = error.message;
    }
  } finally {
    if (current === sequence) {
      $('run').disabled = false;
      $('history-example').disabled = false;
    }
  }
}
$('history-example').onclick = () => {
  for (const [key, value] of Object.entries(preset)) fields.namedItem(key).value = value;
  fields.threshold.value = 6.5;
  run();
};
function applyPreset(remember = true) {
  for (const [name, value] of Object.entries(preset)) fields.namedItem(name).value = value;
  return run(remember);
}
$('preset').addEventListener('click', () => {
  $('receipt-import-status').textContent = '';
  applyPreset();
});
$('filters').addEventListener('submit', (event) => {
  event.preventDefault();
  $('receipt-import-status').textContent = '';
  run();
});
$('filters').addEventListener('input', () => {
  rememberForm(false);
  ++sequence;
  $('run').disabled = false;
  $('history-example').disabled = false;
  $('custom-result').textContent = '';
  $('rules').replaceChildren();
  $('plan').hidden = true;
  $('receipt-import-status').textContent = '';
  $('study-question').textContent = '';
  $('save-custom').disabled = true;
  $('method-status').textContent = 'Filters edited. Run the cohort to apply them.';
});
const caseButtons = [...document.querySelectorAll('[data-case]')];
const sliders = [$('age-slider'), $('day-slider'), $('lab-slider')];
const presets = { later: [18, 1, 61], same: [18, 0, 61], equal: [18, 1, 57], underage: [17, 1, 61] };
let replayTimer;
function setExample(values) {
  sliders.forEach((slider, i) => (slider.value = values[i]));
  updateExample();
}
function updateExample() {
  saveState(
    'example',
    sliders.map((input) => input.value),
  );
  const current = ++replaySequence;
  const [age, days, tenths] = sliders.map((slider) => Number(slider.value));
  const calendar = new Date(Date.UTC(2018, 4, 2 + days));
  $('age-readout').textContent = age + ' years';
  $('day-readout').textContent = calendar.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  $('lab-readout').textContent = (tenths / 10).toFixed(1) + '%';
  sliders.forEach((slider) =>
    slider.setAttribute(
      'aria-valuetext',
      slider.previousElementSibling.querySelector('output').textContent,
    ),
  );
  caseButtons.forEach((button) =>
    button.setAttribute(
      'aria-pressed',
      String(presets[button.dataset.case].join() === [age, days, tenths].join()),
    ),
  );
  const panel = document.querySelector('.case-sheet');
  panel.setAttribute('aria-busy', 'true');
  $('case-badge').textContent = 'Checking…';
  $('fix-example').hidden = true;
  $('case-title').textContent = 'Age ' + age + ' at first prescription';
  $('case-dose').textContent = 'May 2';
  $('case-lab').textContent = $('day-readout').textContent;
  $('case-value').textContent = $('lab-readout').textContent + ' HbA1c';
  panel.classList.toggle('same-day', days === 0);
  panel.classList.toggle('before-day', days < 0);
  $('case-gap').textContent =
    days === 0
      ? 'Same day'
      : Math.abs(days) +
        (Math.abs(days) === 1 ? ' day' : ' days') +
        (days > 0 ? ' after' : ' before') +
        ' the first prescription';
  $('case-message').textContent = '';
  $('case-proof').textContent = '';
  clearTimeout(replayTimer);
  replayTimer = setTimeout(async () => {
    try {
      const result = await request('/api/example/' + [age, days, tenths].join('/'));
      if (current !== replaySequence) return;
      if (!result.passed) throw Error('The two checks disagree. Please rerun this example.');
      $('case-badge').textContent = result.included ? 'Included' : 'Excluded';
      $('case-badge').classList.toggle('excluded', !result.included);
      $('case-message').textContent = result.explanation;
      $('case-proof').textContent = 'Checked twice. Shifting all dates kept the same result.';
      $('fix-example').hidden = result.included;
      $('fix-example').onclick = () => setExample([result.fix.age, result.fix.days, result.fix.tenths]);
    } catch (error) {
      if (current === replaySequence) {
        $('case-message').textContent = error.message;
        $('case-badge').textContent = 'Unavailable';
      }
    } finally {
      if (current === replaySequence) panel.setAttribute('aria-busy', 'false');
    }
  }, 95);
}
sliders.forEach((slider) => slider.addEventListener('input', updateExample));
caseButtons.forEach((button) =>
  button.addEventListener('click', () => setExample(presets[button.dataset.case])),
);
setExample(readState('example') || presets.later);
function table(headers, rows) {
  const result = element('table');
  const head = result.createTHead().insertRow();
  headers.forEach((header) => head.append(element('th', header)));
  const body = result.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    row.forEach((value) => (tr.insertCell().textContent = value));
  }
  return result;
}
const explanations = {
  'categorical observation excluded': 'The result used words. This study compares numbers.',
  'incompatible lab unit': 'The units could not be compared safely.',
  'duplicate normalized row': 'The same record appeared more than once.',
  'stop before start': 'The end date came before the start date.',
  'drug names standardized': 'Different forms of a medicine were grouped by ingredient.',
  'optional stop date blank': 'An optional end date was missing. We kept the record.',
  'timestamps reduced to calendar day': 'We used the date on the record, ignoring the time of day.',
  'lab units converted': 'We converted the measurement to a common unit.',
  'unknown patient': 'The patient was missing from the patient list.',
  'blank row': 'The row was empty.',
  'invalid calendar date': 'The date did not exist.',
};
const numberFields = ['rows', 'kept', 'removed'];
function describeFile(data, key) {
  const sources = Object.entries(data.files).filter(([name]) => key === 'all' || name === key);
  const story = $('quality-story');
  story.replaceChildren();
  if (sources.some(([, stats]) => stats.rows === null)) {
    story.append(element('p', 'File totals are hidden to protect a small group.'));
    return;
  }
  const totals = {};
  for (const field of numberFields) totals[field] = sources.reduce((sum, [, s]) => sum + s[field], 0);
  const percent = totals.rows ? (totals.kept / totals.rows) * 100 : 0;
  const visual = element('div', undefined, 'distribution');
  const ring = element('div', undefined, 'donut');
  const chart = element('canvas');
  chart.width = chart.height = 440;
  chart.setAttribute('aria-hidden', 'true');
  ring.append(
    chart,
    element(
      'strong',
      totals.rows ? percent.toLocaleString('en-US', { maximumFractionDigits: 2 }) + '%' : '—',
    ),
    element('span', 'kept for research'),
  );
  const context = chart.getContext('2d');
  let start;
  function arc(now) {
    if (!chart.isConnected) return;
    start ??= now;
    const t = matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 1
      : Math.min(1, (now - start) / 760);
    context.clearRect(0, 0, 440, 440);
    for (const [amount, color] of [
      [1, totals.rows ? '#dfb578' : '#dae3ea'],
      [(percent / 100) * (1 - (1 - t) ** 3), '#295581'],
    ]) {
      context.beginPath();
      context.arc(220, 220, 192, -Math.PI / 2, Math.PI * 2 * amount - Math.PI / 2);
      context.lineWidth = 36;
      context.strokeStyle = color;
      context.stroke();
    }
    if (t < 1) requestAnimationFrame(arc);
  }
  visual.append(ring);
  const legend = element('div', undefined, 'legend');
  for (const [index, field] of numberFields.entries()) {
    const row = element('div');
    row.append(
      element('span', ['Records read', 'Kept', 'Left out'][index]),
      element('strong', fmt(totals[field])),
    );
    legend.append(row);
  }
  visual.append(legend);
  story.append(visual);
  const revealChart = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      revealChart.disconnect();
      start = undefined;
      requestAnimationFrame(arc);
    }
  });
  if (ring.getBoundingClientRect().top >= innerHeight) {
    start = performance.now() - 1000;
    arc(performance.now());
    revealChart.observe(ring);
  } else requestAnimationFrame(arc);
  const notes = element('div', undefined, 'reasons');
  const reasons = {};
  for (const [, stats] of sources) {
    for (const [reason, count] of Object.entries(stats)) {
      if (!numberFields.includes(reason)) reasons[reason] = (reasons[reason] || 0) + count;
    }
  }
  notes.append(
    element(
      'h3',
      totals.removed
        ? 'Why records were left out'
        : totals.rows
          ? 'Every record was kept'
          : 'This file was empty',
    ),
  );
  const rankedReasons = Object.entries(reasons).sort((a, b) => b[1] - a[1]);
  for (const [reason, count] of rankedReasons) {
    const line = element('div', undefined, 'reason');
    line.append(element('strong', fmt(count)), element('span', explanations[reason] || reason));
    const meter = element('meter', undefined, 'reason-meter');
    meter.max = rankedReasons[0][1];
    meter.value = count;
    meter.setAttribute('aria-hidden', 'true');
    line.append(meter);
    notes.append(line);
  }
  const changes = data.normalizations.filter(([source]) => key === 'all' || source === key);
  if (changes.length) {
    const transformations = element('details');
    transformations.append(
      element('summary', 'See how we cleaned the records'),
      element('p', 'A record can have more than one change.'),
    );
    for (const [source, reason, count] of changes) {
      transformations.append(
        element('p', labels[source] + ' · ' + fmt(count) + ' — ' + (explanations[reason] || reason)),
      );
    }
    notes.append(transformations);
  }
  story.append(notes);
}
async function overview() {
  try {
    const data = await request('/api/overview');
    $('linked').textContent = fmt(data.files.patients.kept);
    $('offset').textContent = data.shifted ? 'On' : 'Off';
    const entries = Object.entries(data.files);
    for (const [name, stats] of entries) {
      const card = element('div', undefined, 'metric');
      card.append(element('strong', fmt(stats.rows)), element('span', labels[name] + ' read'));
      $('metrics').append(card);
    }
    for (const key of ['all', ...Object.keys(data.files)]) {
      const choice = element('button', key === 'all' ? 'All records' : labels[key]);
      choice.dataset.source = key;
      choice.setAttribute('aria-pressed', String(key === 'all'));
      choice.onclick = () => {
        for (const button of $('sources').children)
          button.setAttribute('aria-pressed', String(choice === button));
        describeFile(data, key);
      };
      $('sources').append(choice);
    }
    describeFile(data, 'all');
    $('ledger').append(
      table(
        ['File', 'Read', 'Kept', 'Left out'],
        entries.map(([name, s]) => [labels[name], fmt(s.rows), fmt(s.kept), fmt(s.removed)]),
      ),
      element(
        'p',
        data.shifted
          ? 'For privacy, we moved each person’s dates by the same number of days. The gaps between events stay the same.'
          : 'Dates use the calendar day written in each file.',
      ),
    );
  } catch (error) {
    $('quality-story').textContent = error.message;
  }
}
const scenarios = {
  'Wrong lab unit': [
    'HbA1c entered in mg/dL',
    'Caliper set the record aside. The study needs a percentage, so the two values cannot be compared directly.',
  ],
  'Impossible date': [
    'February 30',
    'Caliper caught the date and left the record out. February has at most 29 days.',
  ],
  'Unknown patient': [
    'A test with no matching patient',
    'Caliper set the test aside because it could not link it to anyone on the patient list.',
  ],
  'Duplicate observation': [
    'Two identical lab results',
    'Caliper kept one copy and recorded why it removed the other.',
  ],
  'Overlapping queries': [
    '30 people, then 29',
    'Caliper hid the second answer. Comparing the two answers could single out one person.',
  ],
  'Date shifting': [
    'Does moving dates change the answer?',
    'The same number of fictional patients qualified before and after shifting each person’s dates together.',
  ],
};
const testButtons = [...document.querySelectorAll('[data-test]')];
const plainChecks = {
  'Row reconciliation': [
    'Every row accounted for',
    'The number kept plus the number left out equals the number read.',
  ],
  'Identifier replacement': [
    'Patient IDs replaced',
    'The original patient numbers were replaced with private codes.',
  ],
  'Calendar rules': [
    'Dates and ages checked',
    'The study excludes same-day tests, results of exactly 5.7% and people under 18 at the start.',
  ],
  'Date shifting': [
    'Privacy dates checked',
    'Moving each person’s dates together gave the same answer.',
  ],
  'Small cohort': ['Small group protected', 'Caliper hid a result below ten people.'],
  'Three-query inference': [
    'Three searches checked together',
    'Caliper blocked a third answer that could reveal a small group.',
  ],
  'Minimum group size': [
    'Minimum size enforced',
    'In this example, Caliper hid counts of zero and nine and allowed ten.',
  ],
};
async function checkSafety(button) {
  const single = button.dataset.test;
  const output = single ? $('response') : $('testSummary');
  [...testButtons, $('verify')].forEach((item) => (item.disabled = true));
  if (single) testButtons.forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
  else $('checkResults').replaceChildren();
  output.textContent = 'Checking the example data…';
  output.setAttribute('aria-busy', 'true');
  try {
    const checks = await request('/api/checks');
    if (single) {
      const result = checks.find((item) => item.title === single);
      if (!result) throw Error('This check was unavailable.');
      const [title, detail] = scenarios[single];
      output.replaceChildren(
        element('div', undefined, 'photo-medallion'),
        element('p', result.passed ? '✓ PROTECTION WORKED' : 'CHECK FAILED', 'eyebrow'),
        element('h3', title),
        element(
          'p',
          result.passed
            ? detail
            : 'The expected protection failed. Review this test before using the result.',
        ),
      );
      if (single === 'Date shifting' && result.passed) {
        const comparison = element('div', undefined, 'shift-results');
        for (const [label, count] of [['Original dates', result.before], ['Shifted dates', result.after]]) {
          const side = element('div');
          side.append(element('span', label), element('strong', fmt(count)));
          comparison.append(side);
        }
        output.append(comparison);
      }
    } else {
      const passed = checks.filter((item) => item.passed).length;
      output.textContent = passed + ' of ' + checks.length + ' safety tests passed';
      $('checkResults').replaceChildren(
        ...checks.map((item) => {
          const [title, detail] = scenarios[item.title] ||
            plainChecks[item.title] || [item.title, item.detail];
          const card = element('article', undefined, 'check');
          card.append(
            element('strong', item.passed ? '✓ Passed' : 'Failed', item.passed ? '' : 'fail'),
            element('h3', title),
            element('p', item.passed ? detail : 'This example gave an unexpected result.'),
          );
          return card;
        }),
      );
      output.scrollIntoView({ block: 'start' });
    }
  } catch (error) {
    output.textContent = error.message;
  } finally {
    output.setAttribute('aria-busy', 'false');
    [...testButtons, $('verify')].forEach((item) => (item.disabled = false));
  }
}
for (const button of [...testButtons, $('verify')]) button.onclick = () => checkSafety(button);
for (const button of document.querySelectorAll('[data-start]')) {
  button.onclick = () => {
    $('filters').reset();
    fields.namedItem(button.dataset.start).value = preset[button.dataset.start];
    if (button.dataset.start === 'lab') fields.threshold.value = 5.7;
    $('receipt-import-status').textContent = '';
    run();
  };
}
async function openWorkspace() {
  const saved = readState('form');
  const requestNumber = sequence + 1;
  await applyPreset(false);
  if (sequence !== requestNumber || !saved?.values) return;
  for (const key of Object.keys(preset)) {
    const value = saved.values[key];
    if (typeof value === 'string') fields.namedItem(key).value = value;
  }
  if (saved.applied) await run(false);
  else $('filters').dispatchEvent(new Event('input'));
}
overview();
if (window.caliperOnline) {
  request('/api/study')
    .then(showStudy)
    .catch(() => {
      $('answer').textContent = 'Study unavailable. Please reload.';
    });
}
openWorkspace();

function saveReceipt(receipt) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' }),
  );
  const link = element('a');
  link.href = url;
  link.download = 'caliper-query-receipt.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('download').onclick = () => saveReceipt(studyReceipt);
$('save-custom').onclick = () => saveReceipt(receipt);
$('clear').onclick = () => {
  $('filters').reset();
  $('filters').dispatchEvent(new Event('input'));
  fields.diagnosis.focus();
};

$('verify-study').addEventListener('click', async () => {
  const panel = $('crosscheck');
  panel.hidden = false;
  panel.dataset.state = 'running';
  $('verify-study').disabled = true;
  $('crosscheck-title').textContent = 'Running verification';
  $('crosscheck-detail').textContent = 'Recomputing the fixed Dumroo study two ways.';
  $('sql-total').textContent = $('scan-total').textContent = '—';
  try {
    const outcome = await request('/api/verify-study');
    $('sql-total').textContent = outcome.sql === null ? 'Withheld' : fmt(outcome.sql);
    $('scan-total').textContent = outcome.scan === null ? 'Withheld' : fmt(outcome.scan);
    panel.dataset.state = outcome.status;
    $('crosscheck-title').textContent = {
      match: 'Both methods agree',
      mismatch: 'Membership differs',
      withheld: 'Counts withheld',
    }[outcome.status];
    $('crosscheck-detail').textContent = outcome.saved
      ? 'Saved verification from the official run. Try the live comparison under Build a search.'
      : outcome.status === 'match'
        ? 'Two different methods found exactly the same people. Their identities stay private.'
        : 'The verification did not release a matching result.';
  } catch (error) {
    panel.dataset.state = 'error';
    $('crosscheck-title').textContent = 'Verification unavailable';
    $('crosscheck-detail').textContent = error.message;
  } finally {
    $('verify-study').disabled = false;
  }
});

const receiptFile = $('receipt-file');
$('load-receipt').addEventListener('click', () => receiptFile.click());
receiptFile.addEventListener('change', async () => {
  const file = receiptFile.files[0];
  receiptFile.value = '';
  if (!file) return;
  const status = $('receipt-import-status');
  status.textContent = 'Reading the receipt…';
  try {
    if (file.size > 16384) throw Error('Receipt is larger than 16 KB.');
    const data = JSON.parse(await file.text());
    const filters = data?.filters;
    if (
      data?.schema !== 'caliper-receipt/1' ||
      !filters ||
      Array.isArray(filters) ||
      typeof filters !== 'object' ||
      !(data.count === null || (Number.isSafeInteger(data.count) && data.count >= 10))
    ) {
      throw Error('Choose a receipt exported by Caliper.');
    }
    for (const [key, value] of Object.entries(filters)) {
      if (
        !Object.hasOwn(preset, key) ||
        typeof value !== typeof preset[key] ||
        (typeof value === 'string' && value.length > 100) ||
        (key === 'timing' && !['any', 'after'].includes(value))
      ) {
        throw Error('The receipt contains an unsupported filter.');
      }
    }
    if (
      !Object.keys(filters).length ||
      (filters.timing && !['any', 'after'].includes(filters.timing)) ||
      Object.values(filters).some((value) => typeof value === 'number' && !Number.isFinite(value))
    ) {
      throw Error('Check the saved filters.');
    }
    for (const key of Object.keys(preset))
      fields.namedItem(key).value = filters[key] ?? (key === 'timing' ? 'any' : '');
    const result = await run();
    if (
      result &&
      data.source !== result.source &&
      (data.source === 'practice-v1' || result.source === 'practice-v1')
    ) {
      status.textContent = 'Rules applied to a different dataset. The two counts cannot be compared.';
      return;
    }
    if (!result) {
      status.textContent = 'The saved query could not be rerun.';
      return;
    }
    status.textContent =
      result.suppressed || data.count === null
        ? 'Query rerun locally. A withheld count cannot be compared.'
        : result.count === data.count
          ? 'Receipt rerun locally. Both runs returned ' + fmt(result.count) + ' patients.'
          : 'Receipt rerun locally. Saved count ' +
            fmt(data.count) +
            '; current count ' +
            fmt(result.count) +
            '.';
  } catch (error) {
    status.textContent =
      error instanceof SyntaxError ? 'The selected file is not valid JSON.' : error.message;
  }
});

const guesses = document.querySelectorAll('[data-guess]');
async function blindTest() {
  guesses.forEach((button) => (button.disabled = true));
  $('reveal').hidden = true;
  try {
    const result = await request('/api/challenge');
    if (result.withheld || !result.verified) throw Error('Fixture check unavailable');
    $('reference').textContent = result.reference;
    $('alternate').textContent = result.alternate;
    guesses.forEach((button) => {
      button.disabled = false;
      button.onclick = () => {
        const correct = (button.dataset.guess === 'yes') === result.sameMembers;
        $('verdict').textContent = correct ? 'Correct. Different groups.' : 'The groups differ.';
        $('reveal').hidden = false;
        guesses.forEach((item) => (item.disabled = true));
      };
    });
  } catch (error) {
    $('reference').textContent = error.message;
  }
}
$('retry').onclick = blindTest;
blindTest();

function showDiscovery(anchor, id, message) {
  let note = $(id);
  if (!note) {
    note = element('p', '', 'discovery-note');
    note.id = id;
    note.setAttribute('role', 'status');
    anchor.after(note);
  }
  note.textContent = message;
  note.hidden = false;
}

$('rule-b').addEventListener('click', () => {
  $('lens-caption').classList.add('discovery-note');
  $('lens-caption').textContent = 'Swap found. Same-day 6.1% joins. Next-day 5.9% leaves. Still 11.';
});
$('rule-a').addEventListener('click', () => {
  $('lens-caption').classList.remove('discovery-note');
});
$('fold').addEventListener('click', () => {
  $('lens-caption').classList.remove('discovery-note');
});

function showPrivacy() {
  const n = Number($('subset').value);
  saveState('controls', n);
  const gap = 30 - n;
  $('size').textContent = n + ' of 30';
  const blocked = n < 10 || (gap > 0 && gap < 10);
  $('decision').dataset.blocked = String(blocked);
  $('decision').textContent =
    n < 10
      ? 'Withheld. The new group has fewer than 10 people.'
      : blocked
        ? 'Withheld. Comparing the counts would isolate ' + gap + (gap === 1 ? ' person.' : ' people.')
        : gap
          ? 'Shareable. Both groups have at least 10 people.'
          : 'Shareable. The group has not changed.';
  [...$('dots').children].forEach((dot, i) => dot.classList.toggle('left-out', i >= n));
  if (n === 15) {
    showDiscovery($('decision'), 'balance-discovery', 'Perfect split. Fifteen inside, fifteen outside.');
  } else if ($('balance-discovery')) {
    $('balance-discovery').hidden = true;
  }
}
$('dots').replaceChildren(...Array.from({ length: 30 }, () => element('i')));
$('subset').value = readState('controls') ?? 29;
$('subset').oninput = showPrivacy;
showPrivacy();
