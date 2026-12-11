import { apiJson, el, ensureTrailingSlash, formatShortDate, showError } from './api.js';
import { keyOf, loadReservations, renderReservations, startPolling } from './reserve.js';

const STATUS_LABELS = {
  creating: '规划中',
  active: '进行中',
  finished: '已完成',
  abandoned: '已挂断',
  failed: '规划失败',
};

const state = {
  versions: [],
  selectedVersion: '',
  rounds: 8,
  providers: [],
  llm: null,
  reservations: [],
};

function currentConfig() {
  const customRole = document.getElementById('iv-role-custom').value.trim();
  const pickedRole = document.getElementById('iv-role-select').value.trim();
  const focus = document.getElementById('iv-focus-input').value.trim();
  return {
    versionId: state.selectedVersion,
    role: customRole || pickedRole,
    rounds: state.rounds,
    focus,
  };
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
  btn.textContent = ready ? '立即开始（已备好）' : '开始语音面试';
}

function renderVersions(versions) {
  const list = document.getElementById('iv-version-list');
  list.textContent = '';
  if (!versions.length) {
    list.appendChild(el('li', 'iv-empty', '未找到可用简历版本，请先在简历项目构建存档'));
    return;
  }
  if (!state.selectedVersion) state.selectedVersion = versions[0].id;
  for (const v of versions) {
    const li = el('li', `iv-version-item${v.id === state.selectedVersion ? ' is-selected' : ''}`);
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'resume_version';
    radio.value = v.id;
    radio.checked = v.id === state.selectedVersion;
    const info = el('section', 'iv-version-info');
    info.appendChild(el('span', 'iv-version-name', v.name));
    info.appendChild(el('span', 'iv-version-meta', `${formatShortDate(v.created_at)} · ${v.id.slice(0, 15)}`));
    li.append(radio, info);
    li.addEventListener('click', () => {
      state.selectedVersion = v.id;
      renderVersions(state.versions);
      syncStartLabel();
    });
    list.appendChild(li);
  }
}

function renderJobCatalog(catalog) {
  const sel = document.getElementById('iv-role-select');
  sel.textContent = '';
  const placeholder = el('option', '', '选择目标岗位（或下方自定义）');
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
  const count = document.getElementById('iv-history-count');
  count.textContent = `${items.length} 场`;
  list.textContent = '';
  if (!items.length) {
    list.appendChild(el('li', 'iv-empty', '还没有历史面试记录'));
    return;
  }
  for (const item of items) {
    const li = el('li', 'iv-history-item');
    const info = el('section', 'iv-history-info');
    const title = item.target_role || '全流程模拟面试';
    const statusText = STATUS_LABELS[item.status] || item.status;
    info.appendChild(el('span', 'iv-history-title', `${title} · ${statusText}`));
    info.appendChild(el('span', 'iv-history-meta', `${formatShortDate(item.started_at)} · ${item.rounds_used}/${item.question_count} 轮`));
    const action = item.has_report
      ? Object.assign(el('a', 'iv-btn iv-btn-soft', '查看报告'), { href: `report.html?id=${item.session_id}` })
      : item.status === 'active'
        ? Object.assign(el('a', 'iv-btn iv-btn-soft', '继续通话'), { href: `call.html?id=${item.session_id}` })
        : el('span', 'iv-chip', statusText);
    const actions = el('section', 'iv-history-actions');
    actions.appendChild(action);
    li.append(info, actions);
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

function applyLlmBadge(llm) {
  state.llm = llm;
  state.providers = llm.providers || [];
  const badge = document.getElementById('iv-provider-badge');
  badge.textContent = `${llm.provider} · ${llm.model}`;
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

function applyReservations(items) {
  state.reservations = items || [];
  renderReservations(state.reservations, {
    async onStart(sessionId, reset) {
      try {
        await apiJson(`api/interview/session/${sessionId}/start`, { method: 'POST' });
        window.location.href = `call.html?id=${sessionId}`;
      } catch (err) {
        showError(err.message);
        reset?.();
      }
    },
    async onCancel(sessionId, reset) {
      try {
        await apiJson(`api/interview/prepared/${sessionId}`, { method: 'DELETE' });
        await refreshReservations();
      } catch (err) {
        showError(err.message);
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
    showError(err.message);
    return false;
  }
}

async function pollCreateProgress(sessionId) {
  const box = document.getElementById('iv-progress-box');
  const fill = document.getElementById('iv-progress-fill');
  const text = document.getElementById('iv-progress-text');
  box.hidden = false;
  for (let i = 0; i < 120; i++) {
    const p = await apiJson(`api/interview/session/${sessionId}/create-progress`);
    fill.style.width = `${Math.max(8, p.progress || 0)}%`;
    text.textContent = p.label || '正在规划题单';
    if (p.status === 'ready') {
      window.location.href = `call.html?id=${sessionId}`;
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
  if (!state.selectedVersion) {
    showError('请先选择一份简历版本');
    return;
  }
  const btn = document.getElementById('iv-start-btn');
  btn.disabled = true;
  try {
    const created = await apiJson('api/interview/session', {
      method: 'POST',
      body: buildCreateBody(false),
    });
    if (created.status === 'active') {
      window.location.href = `call.html?id=${created.session_id}`;
      return;
    }
    await pollCreateProgress(created.session_id);
  } catch (err) {
    showError(err.message);
    btn.disabled = false;
  }
}

async function handleReserveClick() {
  if (!state.selectedVersion) {
    showError('请先选择一份简历版本');
    return;
  }
  const btn = document.getElementById('iv-reserve-btn');
  btn.disabled = true;
  try {
    await apiJson('api/interview/session', {
      method: 'POST',
      body: buildCreateBody(true),
    });
    const hasCreating = await refreshReservations();
    startPolling(refreshReservations, hasCreating);
  } catch (err) {
    showError(err.message);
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

  const drawer = document.getElementById('iv-settings-drawer');
  const setOpen = (open) => {
    drawer.dataset.open = open ? 'true' : 'false';
    drawer.setAttribute('aria-hidden', open ? 'false' : 'true');
  };
  document.getElementById('iv-open-settings').addEventListener('click', () => setOpen(true));
  document.getElementById('iv-close-settings').addEventListener('click', () => setOpen(false));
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
      applyLlmBadge(saved);
      document.getElementById('iv-key-input').value = '';
      setOpen(false);
    } catch (err) {
      showError(err.message);
    }
  });
}

async function init() {
  if (ensureTrailingSlash()) return;
  bindEvents();
  try {
    const [versionsRes, catalogRes, historyRes, llmRes, preparedRes] = await Promise.all([
      apiJson('api/resume-versions'),
      apiJson('api/meta/job-catalog'),
      apiJson('api/interview/history?page=1&page_size=20'),
      apiJson('api/settings/llm'),
      loadReservations(),
    ]);
    state.versions = versionsRes.versions || [];
    renderVersions(state.versions);
    renderJobCatalog(catalogRes);
    renderHistory(historyRes.items || []);
    applyLlmBadge(llmRes);
    const hasCreating = applyReservations(preparedRes);
    startPolling(refreshReservations, hasCreating);
  } catch (err) {
    showError(err.message);
  }
}

init();
