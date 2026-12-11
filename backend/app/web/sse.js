/* SSE 分块解析（纯逻辑，无 DOM）：字节流 → token / done / error 事件。
   注释行（心跳）与空行不产生事件；多字节 UTF-8 可在任意字节处切开。 */

export function parseSseBlock(raw, handlers = {}) {
  let eventName = 'message';
  const dataLines = [];
  for (const line of String(raw || '').split('\n')) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) eventName = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (!dataLines.length) return;
  const text = dataLines.join('\n');
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch { /* 纯文本负载按原样下发 */ }
  if (eventName === 'token') handlers.onToken?.(String(parsed));
  else if (eventName === 'done') handlers.onDone?.(parsed);
  else if (eventName === 'error') handlers.onError?.(String(parsed));
}

function normalizeBreaks(text) {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function createSseParser(handlers = {}) {
  const decoder = new TextDecoder('utf-8');
  let raw = '';

  function drain(final) {
    let carry = '';
    let work = raw;
    if (!final && work.endsWith('\r')) {
      carry = '\r';
      work = work.slice(0, -1);
    }
    work = normalizeBreaks(work);
    let idx = work.indexOf('\n\n');
    while (idx !== -1) {
      const block = work.slice(0, idx);
      work = work.slice(idx + 2);
      if (block.trim()) parseSseBlock(block, handlers);
      idx = work.indexOf('\n\n');
    }
    raw = carry + work;
  }

  return {
    push(chunk) {
      if (!chunk) return;
      raw += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
      drain(false);
    },
    end() {
      raw += decoder.decode();
      drain(true);
      if (raw.trim()) parseSseBlock(raw.trim(), handlers);
      raw = '';
    },
  };
}
