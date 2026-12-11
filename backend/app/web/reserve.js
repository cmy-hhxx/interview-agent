import { apiJson, el } from './api.js';

const POLL_BASE_MS = 3000;
const POLL_MAX_MS = 15000;
const POLL_MAX_ATTEMPT = 4;
export const POLL_TOTAL_MS = 5 * 60 * 1000;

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

/** 轮询退避：3s → 6s → 12s → 15s 封顶。 */
export function nextPollDelay(attempt) {
  const n = Math.max(0, Math.min(POLL_MAX_ATTEMPT, Math.floor(Number(attempt) || 0)));
  return Math.min(POLL_MAX_MS, POLL_BASE_MS * Math.pow(2, n));
}

export function pollExpired(startedAt, now = Date.now()) {
  return Number(now) - Number(startedAt) >= POLL_TOTAL_MS;
}

function statusText(item) {
  if (item.status === 'prepared') return '已就绪';
  if (item.status === 'failed') return '准备失败';
  return `准备中 ${item.progress || 0}%`;
}

function appendActions(actions, item, handlers) {
  if (item.status === 'prepared') {
    const startBtn = el('button', 'iv-btn', '开始');
    startBtn.type = 'button';
    startBtn.addEventListener('click', async () => {
      startBtn.disabled = true;
      await handlers.onStart?.(item.session_id, () => {
        startBtn.disabled = false;
      });
    });
    actions.appendChild(startBtn);
  }
  const cancelBtn = el('button', 'iv-btn', '取消');
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', async () => {
    cancelBtn.disabled = true;
    await handlers.onCancel?.(item.session_id, () => {
      cancelBtn.disabled = false;
    });
  });
  actions.appendChild(cancelBtn);
}

export function renderReservations(items, handlers) {
  const list = document.getElementById('iv-reserve-list');
  const block = document.getElementById('iv-reserve-block');
  if (!list) return;
  if (block) block.hidden = !items.length;
  list.textContent = '';
  for (const item of items) {
    const cfg = item.config || {};
    const li = el('li', 'iv-row');
    li.appendChild(el('span', 'iv-row-title', `${cfg.role || '全流程模拟面试'} · ${cfg.n || 8} 题`));
    const actions = el('section', 'iv-row-actions');
    actions.appendChild(el('span', 'iv-row-status', statusText(item)));
    appendActions(actions, item, handlers);
    li.appendChild(actions);
    list.appendChild(li);
  }
}

export function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = 0;
}

export function startPolling(refresh, hasCreating, onTimeout) {
  stopPolling();
  if (!hasCreating) return;
  const startedAt = Date.now();
  let attempt = 0;
  const tick = async () => {
    if (pollExpired(startedAt)) {
      stopPolling();
      onTimeout?.();
      return;
    }
    const stillCreating = await refresh();
    if (!stillCreating) {
      stopPolling();
      return;
    }
    pollTimer = setTimeout(tick, nextPollDelay(attempt));
    attempt += 1;
  };
  pollTimer = setTimeout(tick, nextPollDelay(attempt));
}
