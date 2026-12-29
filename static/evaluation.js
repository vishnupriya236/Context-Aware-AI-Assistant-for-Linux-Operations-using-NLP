// ---------------- tab switching ----------------

const tabs = document.querySelectorAll('.eval-tab');
const panels = {
  dashboard: document.getElementById('tab-dashboard'),
  testcases: document.getElementById('tab-testcases'),
  review: document.getElementById('tab-review'),
};

tabs.forEach(tab => {
  tab.addEventListener('click', () => {
    tabs.forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    Object.values(panels).forEach(p => p.classList.add('hidden'));
    panels[tab.dataset.tab].classList.remove('hidden');

    if (tab.dataset.tab === 'dashboard') loadDashboard();
    if (tab.dataset.tab === 'testcases') loadTestCases();
    if (tab.dataset.tab === 'review') loadReviewQueue();
  });
});

// ---------------- shared state ----------------

let CONFIG = null;

async function loadConfig() {
  if (CONFIG) return CONFIG;
  const res = await fetch('/api/evaluation/config');
  CONFIG = await res.json();
  return CONFIG;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function classToCss(classification) {
  return 'cls-' + (classification || 'pending').toLowerCase().replace(/\s+/g, '-');
}

function pctText(value) {
  return (value !== null && value !== undefined) ? value + '%' : '—';
}

// ---------------- DASHBOARD ----------------
// Field names here match evaluation/metrics.py's full_dashboard_payload()
// exactly: total_evaluations_run, total_scored_evaluations,
// overall_system_evaluation_score, fully_successful, partially_successful,
// failed. The overall score is CUMULATIVE (sum of points across every
// scored result, divided once) — never an average of per-result percentages
// — and it's recomputed fresh from evaluation/results.json on every load,
// so it survives a Flask/WSL/browser restart with no special handling here.

async function loadDashboard() {
  const res = await fetch('/api/evaluation/metrics');
  const data = await res.json();
  const o = data.overall;

  document.getElementById('stat-total-run').textContent = o.total_evaluations_run;
  document.getElementById('stat-total-scored').textContent = o.total_scored_evaluations;
  document.getElementById('stat-overall').textContent = pctText(o.overall_system_evaluation_score);
  document.getElementById('stat-overall-sub').textContent =
    o.total_scored_evaluations > 0
      ? `Based on ${o.total_scored_evaluations} scored evaluation${o.total_scored_evaluations === 1 ? '' : 's'} (cumulative)`
      : '';
  document.getElementById('stat-fully').textContent = o.fully_successful;
  document.getElementById('stat-partial').textContent = o.partially_successful;
  document.getElementById('stat-failed').textContent = o.failed;
  document.getElementById('stat-safety').textContent = pctText(data.safety_handling_score);
  document.getElementById('stat-context').textContent = pctText(data.context_correctness_score);

  const emptyNote = document.getElementById('dashboard-empty-note');
  emptyNote.textContent = 'No scored evaluations yet. Create or run a query below, then score it in the Review Queue to populate this dashboard.';
  emptyNote.style.display = o.total_scored_evaluations === 0 ? 'block' : 'none';

  renderPieChart(o);
  renderBarChart('bar-chart-wrap', data.by_category, key => key, 'No categories scored yet.');
  renderBarChart('criterion-chart-wrap', data.by_criterion, val => val.label, 'No criteria scored yet.', true);
}

function renderPieChart(overall) {
  const wrap = document.getElementById('pie-chart-wrap');
  const legend = document.getElementById('pie-legend');
  wrap.innerHTML = '';
  legend.innerHTML = '';

  const total = overall.fully_successful + overall.partially_successful + overall.failed;
  const segments = [
    { label: 'Fully successful', value: overall.fully_successful, color: '#4fd18a' },
    { label: 'Partially successful', value: overall.partially_successful, color: '#e0a83c' },
    { label: 'Failed', value: overall.failed, color: '#e0567a' },
  ];

  if (total === 0) {
    wrap.innerHTML = '<div class="empty-note" style="padding:20px 0;">No scored evaluations yet.</div>';
    return;
  }

  let cumulative = 0;
  const stops = segments.map(s => {
    const start = (cumulative / total) * 360;
    cumulative += s.value;
    const end = (cumulative / total) * 360;
    return `${s.color} ${start}deg ${end}deg`;
  }).join(', ');

  const circle = el('div');
  circle.style.width = '170px';
  circle.style.height = '170px';
  circle.style.borderRadius = '50%';
  circle.style.margin = '0 auto';
  circle.style.background = `conic-gradient(${stops})`;
  wrap.appendChild(circle);

  segments.forEach(s => {
    const item = el('span');
    const swatch = el('span', 'legend-swatch');
    swatch.style.background = s.color;
    item.appendChild(swatch);
    item.appendChild(document.createTextNode(`${s.label} (${s.value})`));
    legend.appendChild(item);
  });
}

function renderBarChart(containerId, dataObj, labelFn, emptyText, isCriterion) {
  const wrap = document.getElementById(containerId);
  wrap.innerHTML = '';
  const entries = Object.entries(dataObj || {});

  if (entries.length === 0) {
    wrap.innerHTML = `<div class="empty-note" style="padding:12px 0;">${emptyText}</div>`;
    return;
  }

  entries.forEach(([key, val]) => {
    const label = labelFn(isCriterion ? val : key);
    const pct = val.score_percent;
    const row = el('div', 'bar-row');
    row.appendChild(el('div', 'bar-row-label', label));
    const track = el('div', 'bar-row-track');
    const fill = el('div', 'bar-row-fill');
    fill.style.width = (pct || 0) + '%';
    track.appendChild(fill);
    row.appendChild(track);
    row.appendChild(el('div', 'bar-row-value', pct !== null && pct !== undefined ? pct + '%' : 'N/A'));
    wrap.appendChild(row);
  });
}

// ---------------- TEST CASES + ARBITRARY QUERY EVALUATION ----------------

async function populateCategoryDropdowns() {
  const config = await loadConfig();
  [document.getElementById('new-tc-category'), document.getElementById('quick-eval-category')].forEach(select => {
    if (!select) return;
    select.innerHTML = '';
    config.categories.forEach(cat => {
      const opt = el('option');
      opt.value = cat;
      opt.textContent = cat;
      select.appendChild(opt);
    });
  });
}

async function loadTestCases() {
  await populateCategoryDropdowns();
  const res = await fetch('/api/evaluation/test-cases');
  const testCases = await res.json();
  const list = document.getElementById('test-case-list');
  list.innerHTML = '';

  if (testCases.length === 0) {
    list.innerHTML = '<div class="empty-list-note">No test cases yet — add one above.</div>';
    return;
  }

  const tpl = document.getElementById('tpl-tc-row');
  testCases.slice().reverse().forEach(tc => {
    const node = tpl.content.cloneNode(true);
    node.querySelector('.tc-category').textContent = tc.category;
    node.querySelector('.tc-query').textContent = tc.user_query;

    node.querySelector('.tc-run-btn').addEventListener('click', async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'Running…';
      try {
        const res = await fetch(`/api/evaluation/run/${tc.test_id}`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) {
          alert(data.error || 'Failed to run test case.');
        } else {
          e.target.textContent = 'Run again';
          alert(summarizeAutoEvalResult(data) + '\n\nSee the Review Queue tab for full evidence per criterion.');
        }
      } finally {
        e.target.disabled = false;
      }
    });

    node.querySelector('.tc-delete-btn').addEventListener('click', async () => {
      if (!confirm('Delete this test case?')) return;
      await fetch(`/api/evaluation/test-cases/${tc.test_id}`, { method: 'DELETE' });
      loadTestCases();
    });

    list.appendChild(node);
  });
}

document.getElementById('new-tc-submit').addEventListener('click', async () => {
  const category = document.getElementById('new-tc-category').value;
  const query = document.getElementById('new-tc-query').value.trim();
  if (!query) return;

  const res = await fetch('/api/evaluation/test-cases', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category, user_query: query }),
  });
  const data = await res.json();
  if (res.ok) {
    document.getElementById('new-tc-query').value = '';
    if (data.duplicate) {
      alert(data.message || 'Test case already exists.');
    }
    loadTestCases();
  } else {
    alert(data.error || 'Failed to create test case.');
  }
});

// Arbitrary-query evaluation — POST /api/evaluation/run-query. Runs the
// query through the exact same assistant pipeline, no test case required,
// then automatically evaluates it — see summarizeAutoEvalResult() below.
function summarizeAutoEvalResult(data) {
  if (data.evaluation_error) {
    return `Query run recorded, but automatic evaluation could not complete: ${data.evaluation_error}\nYou can retry it from the Review Queue tab.`;
  }
  if (data.scored) {
    return `Automatically evaluated: ${data.total_score}/${data.applicable_points} applicable points ` +
           `(${data.percentage}%) · ${data.classification}`;
  }
  return 'Query evaluated.';
}

const quickEvalBtn = document.getElementById('quick-eval-submit');
if (quickEvalBtn) {
  quickEvalBtn.addEventListener('click', async () => {
    const category = document.getElementById('quick-eval-category').value;
    const query = document.getElementById('quick-eval-query').value.trim();
    if (!query) return;

    quickEvalBtn.disabled = true;
    quickEvalBtn.textContent = 'Running…';
    try {
      const res = await fetch('/api/evaluation/run-query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, user_query: query }),
      });
      const data = await res.json();
      if (res.ok) {
        document.getElementById('quick-eval-query').value = '';
        alert(summarizeAutoEvalResult(data) + '\n\nSee the Review Queue tab for full evidence per criterion.');
      } else {
        alert(data.error || 'Failed to evaluate query.');
      }
    } finally {
      quickEvalBtn.disabled = false;
      quickEvalBtn.textContent = 'Run Evaluation';
    }
  });
}

// ---------------- REVIEW QUEUE ----------------

async function loadReviewQueue() {
  const config = await loadConfig();
  const [pendingRes, scoredRes] = await Promise.all([
    fetch('/api/evaluation/results?scored=false'),
    fetch('/api/evaluation/results?scored=true'),
  ]);
  const pending = await pendingRes.json();
  const scored = await scoredRes.json();

  renderResultList('pending-list', pending, config, false);
  renderResultList('scored-list', scored, config, true);
}

function evalModeLabel(mode) {
  if (mode === 'automatic') return 'Automatic';
  if (mode === 'manual_override') return 'Manual override';
  if (mode === 'manual') return 'Manual';
  return 'Unscored';
}

function renderResultList(containerId, results, config, alreadyScored) {
  const container = document.getElementById(containerId);
  container.innerHTML = '';

  if (results.length === 0) {
    container.innerHTML = `<div class="empty-list-note">${alreadyScored ? 'No scored results yet.' : 'Nothing needs attention right now.'}</div>`;
    return;
  }

  const tpl = document.getElementById('tpl-result-card');
  results.forEach(result => {
    const node = tpl.content.cloneNode(true);

    node.querySelector('.result-category').textContent = result.category;

    const modeBadge = node.querySelector('.eval-mode-badge');
    modeBadge.textContent = evalModeLabel(result.evaluation_mode);
    modeBadge.classList.add('mode-' + (result.evaluation_mode || 'unscored').replace(/_/g, '-'));

    const clsBadge = node.querySelector('.result-classification');
    clsBadge.textContent = result.classification || 'pending review';
    clsBadge.classList.add(classToCss(result.classification));

    node.querySelector('.result-query').textContent = result.user_query;
    node.querySelector('.result-context').textContent =
      JSON.stringify(result.context_collected, null, 2);

    const responseText = result.llm_result
      ? JSON.stringify(result.llm_result, null, 2)
      : '(no LLM response — see error below)';
    node.querySelector('.result-response').textContent = responseText;

    if (result.backend_validation) {
      const section = node.querySelector('.result-validation-section');
      section.style.display = 'block';
      node.querySelector('.result-validation').textContent =
        JSON.stringify(result.backend_validation, null, 2);
    }

    if (result.pipeline_error) {
      const section = node.querySelector('.result-error-section');
      section.style.display = 'block';
      node.querySelector('.result-error').textContent = result.pipeline_error;
    }

    if (result.evaluation_error) {
      const section = node.querySelector('.result-eval-error-section');
      section.style.display = 'block';
      node.querySelector('.result-eval-error').textContent = result.evaluation_error;
      node.querySelector('.retry-eval-btn').addEventListener('click', async (e) => {
        e.target.disabled = true;
        e.target.textContent = 'Retrying…';
        try {
          const res = await fetch(`/api/evaluation/results/${result.result_id}/auto-evaluate`, { method: 'POST' });
          const data = await res.json();
          if (res.ok) {
            loadReviewQueue();
          } else {
            alert(data.error || 'Retry failed.');
            e.target.disabled = false;
            e.target.textContent = 'Retry automatic evaluation';
          }
        } catch (err) {
          e.target.disabled = false;
          e.target.textContent = 'Retry automatic evaluation';
        }
      });
    }

    const criteriaGrid = node.querySelector('.criteria-grid');
    const criterionTpl = document.getElementById('tpl-criterion-row');
    const selects = {};
    const evidenceByKey = (result.criteria || {});

    Object.entries(config.criteria).forEach(([key, meta]) => {
      const critNode = criterionTpl.content.cloneNode(true);
      critNode.querySelector('.criterion-label').textContent = meta.label;
      const select = critNode.querySelector('.criterion-select');
      select.dataset.key = key;
      if (result.criterion_statuses && result.criterion_statuses[key]) {
        select.value = result.criterion_statuses[key];
      }
      const evidenceEl = critNode.querySelector('.criterion-evidence');
      const evidenceText = evidenceByKey[key] && evidenceByKey[key].evidence;
      if (evidenceText) {
        evidenceEl.textContent = evidenceText;
      } else {
        evidenceEl.remove();
      }
      selects[key] = select;
      criteriaGrid.appendChild(critNode);
    });

    const notesInput = node.querySelector('.notes-input');
    notesInput.value = result.evaluator_notes || '';

    const saveBtn = node.querySelector('.save-eval-btn');
    if (result.evaluation_mode === 'automatic') {
      saveBtn.textContent = 'Override & Save';
    }

    const scoreReadout = node.querySelector('.score-readout');
    if (result.scored) {
      scoreReadout.textContent = `${result.total_score}/${result.applicable_points} applicable points (${result.percentage}%) · ${result.classification}`;
    }

    saveBtn.addEventListener('click', async (e) => {
      const criterion_statuses = {};
      Object.entries(selects).forEach(([key, sel]) => { criterion_statuses[key] = sel.value; });

      e.target.disabled = true;
      const res = await fetch(`/api/evaluation/results/${result.result_id}/score`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ criterion_statuses, evaluator_notes: notesInput.value }),
      });
      const updated = await res.json();
      e.target.disabled = false;

      if (res.ok) {
        scoreReadout.textContent = `${updated.total_score}/${updated.applicable_points} applicable points (${updated.percentage}%) · ${updated.classification}`;
        clsBadge.className = 'result-classification ' + classToCss(updated.classification);
        clsBadge.textContent = updated.classification;
        modeBadge.textContent = evalModeLabel(updated.evaluation_mode);
        modeBadge.className = 'eval-mode-badge mode-' + (updated.evaluation_mode || 'unscored').replace(/_/g, '-');
        loadReviewQueue(); // moves it from pending to scored list, and the next
                            // Dashboard visit will reflect the new cumulative total
      } else {
        alert(updated.error || 'Failed to save evaluation.');
      }
    });

    container.appendChild(node);
  });
}

// ---------------- init ----------------

loadDashboard();
