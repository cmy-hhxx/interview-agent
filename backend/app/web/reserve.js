import { apiJson, el } from './api.js';

let pollTimer = 0;

export function keyOf({ versionId, role, rounds, focus }) {
  return JSON.stringify({
    focus: String(focus || '').trim(),
    n: Number(rounds) || 8,
    role: String(role || '').trim(),
    v: String(versionId || '').trim(),
  });
}

export async function loadReservations() {
  const res = await apiJson('api/interview/prepared');
  return res.items || [];
}

function makeStatusChip(item) {
  if (item.status === 'prepared') return el('span', 'iv-chip iv-chip-ok', '已就绪');
  if (item.status === 'failed') return el('span', 'iv-chip iv-chip-warn', '准备失败');
  return el('span', 'iv-chip', `准备中 ${item.progress || 0}%`);
}

function makeActions(item, handlers) {
  const actions = el('section', 'iv-history-actions');
  if (item.status === 'prepared') {
    const startBtn = el('button', 'iv-btn iv-btn-primary', '开始');
    startBtn.type = 'button';
    startBtn.addEventListener('click', async () => {
      startBtn.disabled = true;
      await handlers.onStart?.(item.session_id, () => { startBtn.disabled = false; });
    });
    actions.appendChild(startBtn);
  }
  const cancelBtn = el('button', 'iv-btn', '取消');
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', async () => {
    cancelBtn.disabled = true;
    await handlers.onCancel?.(item.session_id, () => { cancelBtn.disabled = false; });
  });
  actions.appendChild(cancelBtn);
  return actions;
}

export function renderReservations(items, handlers) {
  const list = document.getElementById('iv-reserve-list');
  const count = document.getElementById('iv-reserve-count');
  if (!list || !count) return;
  count.textContent = `${items.length} 场`;
  list.textContent = '';
  if (!items.length) {
    list.appendChild(el('li', 'iv-empty', '还没有预约'));
    return;
  }
  for (const item of items) {
    const cfg = item.config || {};
    const li = el('li', 'iv-history-item');
    const info = el('section', 'iv-history-info');
    const title = `${cfg.role || '全流程模拟面试'} · ${cfg.n || 8} 题`;
    info.appendChild(el('span', 'iv-history-title', title));
    const metaParts = [item.version_name || cfg.v || '', item.label || ''].filter(Boolean);
    info.appendChild(el('span', 'iv-history-meta', metaParts.join(' · ')));
    const actions = makeActions(item, handlers);
    actions.prepend(makeStatusChip(item));
    li.append(info, actions);
    list.appendChild(li);
  }
}

export function startPolling(refresh, hasCreating) {
  clearInterval(pollTimer);
  if (!hasCreating) return;
  pollTimer = setInterval(async () => {
    const stillCreating = await refresh();
    if (!stillCreating) {
      clearInterval(pollTimer);
      pollTimer = 0;
    }
  }, 3000);
}
