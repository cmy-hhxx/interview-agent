import { apiJson, el, ensureTrailingSlash, showError, versionParam, withVersion } from './api.js';
import { keyOf, loadReservations, renderReservations, startPolling } from './reserve.js';

const STATUS_LABELS = {
  creating: '规划中',
  active: '进行中',
  finished: '已完成',
  abandoned: '已挂断',
  failed: '规划失败',
};

const versionId = versionParam();

const state = {
  rounds: 8,
  providers: [],
  llm: null,
  reservations: [],
  versionReady: false,
};

function currentConfig() {
  const customRole = document.getElementById('iv-role-custom').value.trim();
  const pickedRole = document.getElementById('iv-role-select').value.trim();
  const focus = document.getElementById('iv-focus-input').value.trim();
  return {
    versionId,
    role: customRole || pickedRole,
    rounds: state.rounds,
    focus,
  };
}

function setStartError(message) {
  const node = document.getElementById('iv-start-error');
  if (!node) return;
  node.textContent = message || '';
  node.hidden = !message;
}

function reportFailure(err) {
  const message = err?.message || '请求失败';
  setStartError(message);
  showError(message);
  if (/API Key/.test(message)) setDrawerOpen(true);
}

function syncStartLabel() {
  const btn = document.getElementById('iv-start-btn');
  if (!btn) return;
  const targetKey = keyOf(currentConfig());
  const ready = state.reservations.some(
    (item) => item.status === 'prepared' && keyOf({
      versionId: item.config?.v,
      role: item.config?.role,
      rounds: item.config?.n,
      focus: item.config?.focus,
    }) === targetKey,
  );
  btn.textContent = ready ? '开始面试（已备好）' : '开始面试';
}

function applyVersion(versions) {
  const node = document.getElementById('iv-current-version');
  const found = (versions || []).find((v) => String(v.id) === versionId);
  state.versionReady = Boolean(found);
  if (!found) {
    node.textContent = '未找到这份简历版本';
    node.classList.add('is-error');
    setStartError('未找到这份简历版本，请回到版本时间轴重新进入');
    document.getElementById('iv-start-btn').disabled = true;
    document.getElementById('iv-reserve-btn').disabled = true;
    return;
  }
  node.textContent = found.name || found.id;
}

function renderJobCatalog(catalog) {
  const sel = document.getElementById('iv-role-select');
  sel.textContent = '';
  const placeholder = el('option', '', '选择目标岗位');
  placeholder.value = '';
  sel.appendChild(placeholder);
  for (const cat of catalog.categories || []) {
    const group = document.createElement('optgroup');
    group.label = cat.name;
    for (const r of cat.roles || []) {
      const opt = el('option', '', r.name);
      opt.value = r.name;
      group.appendChild(opt);
    }
    sel.appendChild(group);
  }
}

function renderHistory(items) {
  const list = document.getElementById('iv-history-list');
  list.textContent = '';
  if (!items.length) {
    list.appendChild(el('li', 'iv-empty', '还没有历史面试记录'));
    return;
  }
  for (const item of items) {
    const li = el('li', 'iv-row');
    const title = item.target_role || '全流程模拟面试';
    const statusText = STATUS_LABELS[item.status] || item.status;
    li.appendChild(el('span', 'iv-row-title', `${title} · ${statusText}`));
    const actions = el('section', 'iv-row-actions');
    if (item.has_report) {
      actions.appendChild(Object.assign(el('a', 'iv-btn', '查看报告'), {
        href: withVersion(`report.html?id=${item.session_id}`),
      }));
    } else if (item.status === 'active') {
      actions.appendChild(Object.assign(el('a', 'iv-btn', '继续通话'), {
        href: withVersion(`call.html?id=${item.session_id}`),
      }));
    }
    li.appendChild(actions);
    list.appendChild(li);
  }
}

function syncModelOptions(providerId, selectedModel) {
  const sel = document.getElementById('iv-model-select');
  sel.textContent = '';
  const provider = state.providers.find((p) => p.id === providerId) || state.providers[0];
  for (const m of provider?.models || []) {
    const opt = el('option', '', m.label || m.id);
    opt.value = m.id;
    if (m.id === selectedModel) opt.selected = true;
    sel.appendChild(opt);
  }
}

function applyLlmSetting(llm) {
  state.llm = llm;
  state.providers = llm.providers || [];
  const provSel = document.getElementById('iv-provider-select');
  provSel.textContent = '';
  for (const p of state.providers) {
    const opt = el('option', '', p.name || p.id);
    opt.value = p.id;
    if (p.id === llm.provider) opt.selected = true;
    provSel.appendChild(opt);
  }
  syncModelOptions(llm.provider, llm.model);
}

function setDrawerOpen(open) {
  const drawer = document.getElementById('iv-settings-drawer');
  if (!drawer) return;
  drawer.dataset.open = open ? 'true' : 'false';
  drawer.setAttribute('aria-hidden', open ? 'false' : 'true');
  if (open) document.getElementById('iv-provider-select')?.focus();
  else document.getElementById('iv-open-settings')?.focus();
}

function applyReservations(items) {
  state.reservations = items || [];
  renderReservations(state.reservations, {
    async onStart(sessionId, reset) {
      try {
        await apiJson(`api/interview/session/${sessionId}/start`, { method: 'POST' });
        window.location.href = withVersion(`call.html?id=${sessionId}`);
      } catch (err) {
        reportFailure(err);
        reset?.();
      }
    },
    async onCancel(sessionId, reset) {
      try {
        await apiJson(`api/interview/prepared/${sessionId}`, { method: 'DELETE' });
        await refreshReservations();
      } catch (err) {
        reportFailure(err);
        reset?.();
      }
    },
  });
  syncStartLabel();
  return state.reservations.some((r) => r.status === 'creating');
}

async function refreshReservations() {
  try {
    return applyReservations(await loadReservations());
  } catch (err) {
    reportFailure(err);
    return false;
  }
}

async function pollCreateProgress(sessionId) {
  const box = document.getElementById('iv-progress-box');
  const fill = document.getElementById('iv-progress-fill');
  const text = document.getElementById('iv-progress-text');
  box.hidden = false;
  for (let i = 0; i < 120; i += 1) {
    const p = await apiJson(`api/interview/session/${sessionId}/create-progress`);
    fill.style.width = `${Math.max(8, p.progress || 0)}%`;
    text.textContent = p.label || '正在规划题单';
    if (p.status === 'ready') {
      window.location.href = withVersion(`call.html?id=${sessionId}`);
      return;
    }
    if (p.status === 'failed') {
      throw new Error(p.detail || '规划失败，请检查模型 Key');
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('规划超时，请稍后再试');
}

function buildCreateBody(prepare) {
  const cfg = currentConfig();
  return {
    resume_version_id: cfg.versionId,
    interview_mode: 'full',
    interview_type: 'full',
    question_count: cfg.rounds,
    target_role: cfg.role,
    practice_focus: cfg.focus,
    prepare,
  };
}

async function handleStartSubmit(event) {
  event.preventDefault();
  if (!state.versionReady) return;
  const btn = document.getElementById('iv-start-btn');
  btn.disabled = true;
  setStartError('');
  try {
    const created = await apiJson('api/interview/session', {
      method: 'POST',
      body: buildCreateBody(false),
    });
    if (created.status === 'active') {
      window.location.href = withVersion(`call.html?id=${created.session_id}`);
      return;
    }
    await pollCreateProgress(created.session_id);
  } catch (err) {
    reportFailure(err);
    btn.disabled = false;
  }
}

async function handleReserveClick() {
  if (!state.versionReady) return;
  const btn = document.getElementById('iv-reserve-btn');
  btn.disabled = true;
  setStartError('');
  try {
    await apiJson('api/interview/session', {
      method: 'POST',
      body: buildCreateBody(true),
    });
    const hasCreating = await refreshReservations();
    startPolling(refreshReservations, hasCreating, () => {
      reportFailure(new Error('预约准备超时，请刷新页面查看'));
    });
  } catch (err) {
    reportFailure(err);
  } finally {
    btn.disabled = false;
  }
}

function bindEvents() {
  const seg = document.getElementById('iv-round-seg');
  seg.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rounds]');
    if (!btn) return;
    state.rounds = Number(btn.dataset.rounds) || 8;
    for (const node of seg.querySelectorAll('[data-rounds]')) {
      node.setAttribute('aria-checked', node === btn ? 'true' : 'false');
    }
    syncStartLabel();
  });
  document.getElementById('iv-role-select').addEventListener('change', syncStartLabel);
  document.getElementById('iv-role-custom').addEventListener('input', syncStartLabel);
  document.getElementById('iv-focus-input').addEventListener('input', syncStartLabel);
  document.getElementById('iv-start-form').addEventListener('submit', handleStartSubmit);
  document.getElementById('iv-reserve-btn').addEventListener('click', handleReserveClick);

  document.getElementById('iv-open-settings').addEventListener('click', () => setDrawerOpen(true));
  document.getElementById('iv-close-settings').addEventListener('click', () => setDrawerOpen(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setDrawerOpen(false);
  });
  document.getElementById('iv-provider-select').addEventListener('change', (e) => {
    syncModelOptions(e.target.value, '');
  });
  document.getElementById('iv-settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const saved = await apiJson('api/settings/llm', {
        method: 'PUT',
        body: {
          provider: document.getElementById('iv-provider-select').value,
          model: document.getElementById('iv-model-select').value,
          api_key: document.getElementById('iv-key-input').value.trim(),
        },
      });
      applyLlmSetting(saved);
      document.getElementById('iv-key-input').value = '';
      setDrawerOpen(false);
      setStartError('');
    } catch (err) {
      reportFailure(err);
    }
  });
}

async function init() {
  if (ensureTrailingSlash()) return;
  if (!versionId) {
    window.location.replace('/');
    return;
  }
  bindEvents();
  try {
    const [versionsRes, catalogRes, historyRes, llmRes, preparedRes] = await Promise.all([
      apiJson('api/resume-versions'),
      apiJson('api/meta/job-catalog'),
      apiJson('api/interview/history?page=1&page_size=20'),
      apiJson('api/settings/llm'),
      loadReservations(),
    ]);
    applyVersion(versionsRes.versions || []);
    renderJobCatalog(catalogRes);
    renderHistory(historyRes.items || []);
    applyLlmSetting(llmRes);
    const hasCreating = applyReservations(preparedRes);
    startPolling(refreshReservations, hasCreating, () => {
      reportFailure(new Error('预约准备超时，请刷新页面查看'));
    });
  } catch (err) {
    reportFailure(err);
  }
}

init();
