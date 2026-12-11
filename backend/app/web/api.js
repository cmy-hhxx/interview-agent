/* Shared HTTP + SSE client with relative URL normalization for gateway prefix */

export function ensureTrailingSlash() {
  const path = window.location.pathname;
  if (!path.endsWith('/') && !path.endsWith('.html')) {
    window.location.replace(`${path}/${window.location.search}${window.location.hash}`);
    return true;
  }
  return false;
}

export function showError(message) {
  const node = document.getElementById('iv-toast');
  if (!node) return;
  node.textContent = message || '请求失败';
  node.dataset.open = 'true';
  clearTimeout(showError._timer);
  showError._timer = setTimeout(() => {
    node.dataset.open = 'false';
  }, 4200);
}

export async function apiJson(path, options = {}) {
  const init = {
    method: options.method || 'GET',
    headers: { Accept: 'application/json', ...(options.headers || {}) },
  };
  if (options.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  const res = await fetch(path, init);
  if (res.status === 204) return null;
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload.detail || payload.error || `请求失败（${res.status}）`);
  }
  return payload;
}

function parseSseBlock(raw, handlers) {
  let eventName = 'message';
  const dataLines = [];
  for (const line of raw.split('\n')) {
    if (line.startsWith('event:')) eventName = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (!dataLines.length) return;
  const text = dataLines.join('\n');
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch { /* plain text payload */ }
  if (eventName === 'token' && handlers.onToken) handlers.onToken(String(parsed));
  else if (eventName === 'done' && handlers.onDone) handlers.onDone(parsed);
  else if (eventName === 'error' && handlers.onError) handlers.onError(String(parsed));
}

export async function postSse(path, body, handlers = {}) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || `流式请求失败（${res.status}）`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let idx;
    while ((idx = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 2);
      if (block) parseSseBlock(block, handlers);
    }
  }
  if (buffer.trim()) parseSseBlock(buffer.trim(), handlers);
}

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

export function formatShortDate(iso) {
  const text = String(iso || '');
  if (!text) return '';
  const d = new Date(text);
  if (Number.isNaN(d.getTime())) return text.slice(0, 16).replace('T', ' ');
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${m}-${day} ${hh}:${mm}`;
}
