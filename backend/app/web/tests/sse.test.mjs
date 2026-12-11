import assert from 'node:assert/strict';
import test from 'node:test';
import { postSse } from '../api.js';
import { createSseParser, parseSseBlock } from '../sse.js';

const enc = new TextEncoder();

function collector() {
  const events = { tokens: [], done: [], errors: [] };
  return {
    events,
    handlers: {
      onToken: (tok) => events.tokens.push(tok),
      onDone: (payload) => events.done.push(payload),
      onError: (msg) => events.errors.push(msg),
    },
  };
}

function streamResponse(chunks, status = 200) {
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Response(body, { status, headers: { 'Content-Type': 'text/event-stream' } });
}

async function withFetch(stub, run) {
  const previous = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    await run();
  } finally {
    globalThis.fetch = previous;
  }
}

test('parseSseBlock 按事件名分发 token / done / error', () => {
  const { events, handlers } = collector();
  parseSseBlock('event: token\ndata: "你好"', handlers);
  parseSseBlock('event: done\ndata: {"message":"完成","finished":true}', handlers);
  parseSseBlock('event: error\ndata: "面试官暂时没跟上"', handlers);
  assert.deepEqual(events.tokens, ['你好']);
  assert.deepEqual(events.done, [{ message: '完成', finished: true }]);
  assert.deepEqual(events.errors, ['面试官暂时没跟上']);
});

test('注释行（心跳）与空行不产生事件', () => {
  const { events, handlers } = collector();
  const parser = createSseParser(handlers);
  parser.push(enc.encode(': ping\n\n'));
  parser.push(enc.encode('\n\n'));
  parser.push(enc.encode(': ping\n\nevent: token\ndata: "继续"\n\n'));
  parser.end();
  assert.deepEqual(events.tokens, ['继续']);
  assert.equal(events.done.length, 0);
  assert.equal(events.errors.length, 0);
});

test('多字节 UTF-8 在字符中间切开仍能完整还原', () => {
  const { events, handlers } = collector();
  const parser = createSseParser(handlers);
  const payload = 'event: token\ndata: "你好，世界"\n\nevent: done\ndata: {"message":"完成"}\n\n';
  const bytes = enc.encode(payload);
  const head = enc.encode('event: token\ndata: "').length;
  const cut = head + 1; // 「你」是 3 字节，从第 2 个字节处切开
  parser.push(bytes.slice(0, cut));
  parser.push(bytes.slice(cut, cut + 2));
  parser.push(bytes.slice(cut + 2));
  parser.end();
  assert.deepEqual(events.tokens, ['你好，世界']);
  assert.deepEqual(events.done, [{ message: '完成' }]);
});

test('CRLF 换行与跨分片的 \\r\\n 不会切出假事件', () => {
  const { events, handlers } = collector();
  const parser = createSseParser(handlers);
  parser.push(enc.encode('event: token\r\ndata: "甲"\r'));
  parser.push(enc.encode('\n\r\nevent: token\r\ndata: "乙"\r\n\r\n'));
  parser.end();
  assert.deepEqual(events.tokens, ['甲', '乙']);
});

test('多行 data 以换行拼接', () => {
  const { events, handlers } = collector();
  parseSseBlock('event: token\ndata: 第一行\ndata: 第二行', handlers);
  assert.deepEqual(events.tokens, ['第一行\n第二行']);
});

test('末尾没有空行的分块在 end() 时补发', () => {
  const { events, handlers } = collector();
  const parser = createSseParser(handlers);
  parser.push(enc.encode('event: token\ndata: "尾块"'));
  assert.deepEqual(events.tokens, []);
  parser.end();
  assert.deepEqual(events.tokens, ['尾块']);
});

test('postSse：流结束但没有 done 时不触发 onDone', async () => {
  const { events, handlers } = collector();
  await withFetch(
    async () => streamResponse([
      enc.encode('event: token\ndata: "半截"'),
      enc.encode('\n\n: ping\n\n'),
    ]),
    async () => {
      await postSse('api/interview/session/1/answer/stream', { text: '回答' }, handlers);
    },
  );
  assert.deepEqual(events.tokens, ['半截']);
  assert.equal(events.done.length, 0);
  assert.equal(events.errors.length, 0);
});

test('postSse：收到 done 时带最终消息与 finished', async () => {
  const { events, handlers } = collector();
  await withFetch(
    async () => streamResponse([
      enc.encode('event: token\ndata: "完整"'),
      enc.encode('\n\nevent: done\ndata: {"message":"完整答复","finished":false}\n\n'),
    ]),
    async () => {
      await postSse('api/interview/session/1/answer/stream', { text: '回答' }, handlers);
    },
  );
  assert.deepEqual(events.tokens, ['完整']);
  assert.deepEqual(events.done, [{ message: '完整答复', finished: false }]);
});

test('postSse：HTTP 409 抛出带 status 的错误', async () => {
  await withFetch(
    async () => new Response(JSON.stringify({ detail: '面试进度已更新，请刷新后再提交' }), {
      status: 409,
      headers: { 'Content-Type': 'application/json' },
    }),
    async () => {
      await assert.rejects(
        () => postSse('api/interview/session/1/answer/stream', { text: '回答' }, {}),
        (err) => err.status === 409 && /进度已更新/.test(err.message),
      );
    },
  );
});
