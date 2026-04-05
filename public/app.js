// ── DOM References ──────────────────────────────────────────
const scenarioSelect = document.getElementById('scenario-select');
const btnStart       = document.getElementById('btn-start');
const btnStop        = document.getElementById('btn-stop');
const progressFill   = document.getElementById('progress-fill');
const progressText   = document.getElementById('progress-text');
const wsStatusEl     = document.getElementById('ws-status');
const wsLabel        = wsStatusEl.querySelector('.ws-label');
const dataJson       = document.getElementById('data-json');
const summaryOverlay = document.getElementById('summary-overlay');
const summaryBody    = document.getElementById('summary-body');
const btnDismiss     = document.getElementById('btn-dismiss-summary');

// ── Transport config ────────────────────────────────────────
const TRANSPORTS = ['raw', 'gzip', 'jsonPatch', 'predictiveDelta'];
const TRANSPORT_COLORS = {
  raw:              '#6b7280',
  gzip:             '#f59e0b',
  jsonPatch:        '#8b5cf6',
  predictiveDelta:  '#10b981',
};
const TRANSPORT_LABELS = {
  raw:              'Raw JSON',
  gzip:             'Gzip',
  jsonPatch:        'JSON Patch',
  predictiveDelta:  'Predictive Delta',
};

const SLIDING_WINDOW = 100;

// ── State ───────────────────────────────────────────────────
let ws = null;
let running = false;
let lineData = {};   // { transport: [bytes, ...] }
let seqLabels = [];
let totalBytes = {}; // { transport: number }

// ── Charts ──────────────────────────────────────────────────
const lineCtx = document.getElementById('line-chart').getContext('2d');
const barCtx  = document.getElementById('bar-chart').getContext('2d');

const chartTextColor = 'rgba(224, 224, 232, 0.8)';
const gridColor      = 'rgba(255, 255, 255, 0.07)';

const lineChart = new Chart(lineCtx, {
  type: 'line',
  data: {
    labels: [],
    datasets: TRANSPORTS.map(t => ({
      label: TRANSPORT_LABELS[t],
      data: [],
      borderColor: TRANSPORT_COLORS[t],
      backgroundColor: 'transparent',
      borderWidth: t === 'predictiveDelta' ? 2.5 : 2,
      tension: 0.3,
      pointRadius: 0,
      pointHitRadius: 6,
    })),
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: {
        labels: { color: chartTextColor, usePointStyle: true, pointStyle: 'line', padding: 14, font: { size: 11 } },
      },
      tooltip: { backgroundColor: '#1a1a28', titleColor: '#e0e0e8', bodyColor: '#b8b8c8', borderColor: '#2a2a3a', borderWidth: 1 },
    },
    scales: {
      x: {
        ticks: { color: chartTextColor, font: { size: 10 }, maxTicksLimit: 10 },
        grid: { color: gridColor },
      },
      y: {
        beginAtZero: true,
        title: { display: true, text: 'Bytes', color: chartTextColor, font: { size: 11 } },
        ticks: { color: chartTextColor, font: { size: 10 } },
        grid: { color: gridColor },
      },
    },
  },
});

const barChart = new Chart(barCtx, {
  type: 'bar',
  data: {
    labels: TRANSPORTS.map(t => TRANSPORT_LABELS[t]),
    datasets: [{
      data: [0, 0, 0, 0],
      backgroundColor: TRANSPORTS.map(t => TRANSPORT_COLORS[t]),
      borderRadius: 4,
      barPercentage: 0.65,
    }],
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 200 },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: '#1a1a28',
        titleColor: '#e0e0e8',
        bodyColor: '#b8b8c8',
        borderColor: '#2a2a3a',
        borderWidth: 1,
        callbacks: {
          label: ctx => formatBytes(ctx.raw),
        },
      },
    },
    scales: {
      x: {
        ticks: { color: chartTextColor, font: { size: 11 } },
        grid: { display: false },
      },
      y: {
        beginAtZero: true,
        title: { display: true, text: 'Total Bytes', color: chartTextColor, font: { size: 11 } },
        ticks: { color: chartTextColor, font: { size: 10 }, callback: v => formatBytesShort(v) },
        grid: { color: gridColor },
      },
    },
  },
});

// ── Helpers ──────────────────────────────────────────────────
function formatBytes(n) {
  if (n == null) return '--';
  return Number(n).toLocaleString() + ' B';
}

function formatBytesShort(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + ' MB';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + ' KB';
  return n + ' B';
}

function resetState() {
  lineData = {};
  seqLabels = [];
  totalBytes = {};
  TRANSPORTS.forEach(t => { lineData[t] = []; totalBytes[t] = 0; });
  progressFill.style.width = '0%';
  progressText.textContent = '0%';
  lineChart.data.labels = [];
  lineChart.data.datasets.forEach(ds => { ds.data = []; });
  lineChart.update();
  barChart.data.datasets[0].data = [0, 0, 0, 0];
  barChart.update();
  TRANSPORTS.forEach(t => {
    setStatText('ratio-' + t, t === 'raw' ? '1.00x' : '--');
    setStatText('savings-' + t, t === 'raw' ? '0%' : '--');
  });
  dataJson.textContent = 'Waiting for data...';
}

function setStatText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

// ── WebSocket ───────────────────────────────────────────────
function connect() {
  ws = new WebSocket('ws://localhost:3000');

  ws.addEventListener('open', () => {
    wsStatusEl.classList.add('connected');
    wsLabel.textContent = 'Connected';
    ws.send(JSON.stringify({ action: 'list' }));
  });

  ws.addEventListener('close', () => {
    wsStatusEl.classList.remove('connected');
    wsLabel.textContent = 'Disconnected';
    running = false;
    updateButtons();
    // Attempt reconnect after 3 seconds
    setTimeout(connect, 3000);
  });

  ws.addEventListener('error', () => {
    wsStatusEl.classList.remove('connected');
    wsLabel.textContent = 'Error';
  });

  ws.addEventListener('message', (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    handleMessage(msg);
  });
}

function handleMessage(msg) {
  switch (msg.type) {
    case 'scenarios':
      populateScenarios(msg.scenarios);
      break;
    case 'tick':
      handleTick(msg);
      break;
    case 'complete':
      handleComplete(msg);
      break;
  }
}

// ── Scenarios ───────────────────────────────────────────────
function populateScenarios(scenarios) {
  scenarioSelect.innerHTML = '';
  scenarios.forEach(s => {
    const opt = document.createElement('option');
    opt.value = s.name;
    opt.textContent = s.description || s.name;
    if (s.messageCount) opt.textContent += ` (${s.messageCount} msgs)`;
    scenarioSelect.appendChild(opt);
  });
  scenarioSelect.disabled = false;
  btnStart.disabled = false;
}

// ── Tick Handler ────────────────────────────────────────────
function handleTick(msg) {
  const { seq, metrics, totalMessages, message } = msg;

  // Progress
  const pct = Math.round((seq / totalMessages) * 100);
  progressFill.style.width = pct + '%';
  progressText.textContent = pct + '%';

  // Line chart data
  seqLabels.push(seq);
  TRANSPORTS.forEach(t => {
    const bytes = metrics[t] ? metrics[t].bytes : 0;
    lineData[t].push(bytes);
  });

  // Sliding window
  const start = Math.max(0, seqLabels.length - SLIDING_WINDOW);
  lineChart.data.labels = seqLabels.slice(start);
  lineChart.data.datasets.forEach((ds, i) => {
    ds.data = lineData[TRANSPORTS[i]].slice(start);
  });
  lineChart.update();

  // Bar chart — cumulative
  TRANSPORTS.forEach((t, i) => {
    totalBytes[t] = metrics[t] ? metrics[t].totalBytes : 0;
    barChart.data.datasets[0].data[i] = totalBytes[t];
  });
  barChart.update();

  // Stats
  const rawTotal = totalBytes.raw || 1;
  TRANSPORTS.forEach(t => {
    const ratio = rawTotal / (totalBytes[t] || 1);
    const savings = ((1 - (totalBytes[t] || 0) / rawTotal) * 100);
    setStatText('ratio-' + t, ratio.toFixed(2) + 'x');
    setStatText('savings-' + t, savings.toFixed(1) + '%');
  });

  // Live preview
  if (message) {
    dataJson.textContent = JSON.stringify(message, null, 2);
  }
}

// ── Complete Handler ────────────────────────────────────────
function handleComplete(msg) {
  running = false;
  updateButtons();
  progressFill.style.width = '100%';
  progressText.textContent = '100%';

  // Build summary
  const s = msg.summary;
  let html = '';
  if (s) {
    TRANSPORTS.forEach(t => {
      const entry = s[t] || {};
      const label = TRANSPORT_LABELS[t];
      const total = entry.totalBytes != null ? formatBytes(entry.totalBytes) : '--';
      const ratio = entry.compressionRatio != null ? entry.compressionRatio.toFixed(2) + 'x' : '--';
      const color = TRANSPORT_COLORS[t];
      html += `<div class="summary-row">
        <span class="summary-label" style="color:${color}">${label}</span>
        <span class="summary-val">${total} &nbsp; ${ratio}</span>
      </div>`;
    });
  } else {
    // Build from local state
    const rawTotal = totalBytes.raw || 1;
    TRANSPORTS.forEach(t => {
      const label = TRANSPORT_LABELS[t];
      const total = formatBytes(totalBytes[t]);
      const ratio = (rawTotal / (totalBytes[t] || 1)).toFixed(2) + 'x';
      const color = TRANSPORT_COLORS[t];
      html += `<div class="summary-row">
        <span class="summary-label" style="color:${color}">${label}</span>
        <span class="summary-val">${total} &nbsp; ${ratio}</span>
      </div>`;
    });
  }
  summaryBody.innerHTML = html;
  summaryOverlay.hidden = false;
}

// ── Button Logic ────────────────────────────────────────────
function updateButtons() {
  btnStart.disabled = running || !ws || ws.readyState !== WebSocket.OPEN;
  btnStop.disabled  = !running;
  scenarioSelect.disabled = running;
}

btnStart.addEventListener('click', () => {
  const scenario = scenarioSelect.value;
  if (!scenario || !ws || ws.readyState !== WebSocket.OPEN) return;
  resetState();
  running = true;
  updateButtons();
  ws.send(JSON.stringify({ action: 'start', scenario }));
});

btnStop.addEventListener('click', () => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ action: 'stop' }));
  }
  running = false;
  updateButtons();
});

btnDismiss.addEventListener('click', () => {
  summaryOverlay.hidden = true;
});

// ── Init ────────────────────────────────────────────────────
resetState();
connect();
