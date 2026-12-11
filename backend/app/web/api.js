/* Shared HTTP + SSE client with relative URL normalization for gateway prefix */
import { createSseParser } from './sse.js';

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

function httpError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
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
    throw httpError(payload.detail || payload.error || `请求失败（${res.status}）`, res.status);
  }
  return payload;
}

export async function postSse(path, body, handlers = {}) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({}));
    throw httpError(err.detail || err.error || `流式请求失败（${res.status}）`, res.status);
  }
  const parser = createSseParser(handlers);
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parser.push(value);
  }
  parser.end();
}

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

export function versionParam() {
  return new URLSearchParams(window.location.search).get('v') || '';
}

export function withVersion(path, versionId = versionParam()) {
  if (!versionId) return path;
  return `${path}${path.includes('?') ? '&' : '?'}v=${encodeURIComponent(versionId)}`;
}

export function backHref(versionId = versionParam()) {
  return versionId ? withVersion('./', versionId) : '/';
}
