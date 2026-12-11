import assert from 'node:assert/strict';
import test from 'node:test';
import {
  answerLanded,
  createAnswerRunner,
  createLatestQueue,
  isConflictFailure,
  lastCandidateText,
  newSubmissionId,
  replyAfterAnswer,
  resolveOutcome,
} from '../answer_flow.js';

const history = [
  { role: 'interviewer', text: '第一题' },
  { role: 'candidate', text: '我的回答' },
  { role: 'interviewer', text: '追问' },
];

test('isConflictFailure：HTTP 409 与锁冲突文案都算冲突', () => {
  assert.equal(isConflictFailure({ status: 409, message: '任意' }), true);
  assert.equal(isConflictFailure(new Error('面试进度已更新，请刷新后再提交')), true);
  assert.equal(isConflictFailure(new Error('本场正在处理另一项操作，请稍后刷新进度')), true);
  assert.equal(isConflictFailure(new Error('上次提交未完成，请刷新后重新提交')), true);
  assert.equal(isConflictFailure(new Error('提交编号已用于其他内容，请刷新后重试')), true);
  assert.equal(isConflictFailure(new Error('上次处理超时，进度已保留，请刷新后重新提交')), true);
  assert.equal(isConflictFailure(new Error('面试进度已变化，本次结果未覆盖新进度，请刷新')), true);
});

test('isConflictFailure：普通失败不算冲突', () => {
  assert.equal(isConflictFailure(null), false);
  assert.equal(isConflictFailure(new Error('面试官暂时没跟上，请再试一次')), false);
  assert.equal(isConflictFailure({ status: 500, message: '服务器内部错误' }), false);
});

test('answerLanded：服务端最近一条候选人回答就是这次提交', () => {
  assert.equal(lastCandidateText(history), '我的回答');
  assert.equal(answerLanded(history, '我的回答'), true);
  assert.equal(answerLanded(history, '  我的回答  '), true);
  assert.equal(answerLanded(history, '另一条回答'), false);
  assert.equal(answerLanded([], '我的回答'), false);
  assert.equal(answerLanded(history, ''), false);
});

test('answerLanded：重复文本时以服务端记录的提交编号为准', () => {
  const repeated = [{ role: 'candidate', text: '不知道' }, { role: 'interviewer', text: '下一题' }];
  assert.equal(answerLanded(repeated, '不知道', { last_submission_id: 'sub-2' }, 'sub-1'), false);
  assert.equal(answerLanded(repeated, '不知道', { last_submission_id: 'sub-1' }, 'sub-1'), true);
  assert.equal(answerLanded(repeated, '不知道'), true);
});

test('replyAfterAnswer：取最近一条候选人回答之后的面试官回复', () => {
  assert.equal(replyAfterAnswer(history), '追问');
  assert.equal(replyAfterAnswer([{ role: 'candidate', text: '只有回答' }]), '');
  assert.equal(replyAfterAnswer([]), '');
});

test('resolveOutcome：收到 done 直接完成', () => {
  assert.deepEqual(resolveOutcome({ kind: 'done', text: '我的回答', view: null }), { action: 'complete' });
});

test('resolveOutcome：缺 done 且服务端已落库 → 采用服务端回复，不重试', () => {
  const view = { status: 'active', version: 7, history };
  assert.deepEqual(
    resolveOutcome({ kind: 'missing-done', text: '我的回答', view }),
    { action: 'adopt', message: '追问', finished: false },
  );
});

test('resolveOutcome：缺 done 且服务端没有这条 → 标记未完成，允许手动重试', () => {
  const view = { status: 'active', version: 7, history: [{ role: 'interviewer', text: '第一题' }] };
  assert.deepEqual(resolveOutcome({ kind: 'missing-done', text: '我的回答', view }), { action: 'incomplete' });
});

test('resolveOutcome：409 且会话仍在进行 → 重新同步后只重试一次', () => {
  const view = { status: 'active', version: 9, history: [{ role: 'interviewer', text: '第一题' }] };
  assert.deepEqual(
    resolveOutcome({ kind: 'conflict', text: '我的回答', view, retried: false }),
    { action: 'retry', version: 9 },
  );
  assert.deepEqual(
    resolveOutcome({ kind: 'conflict', text: '我的回答', view, retried: true }),
    { action: 'incomplete' },
  );
});

test('resolveOutcome：409 但会话已结束或无法同步 → 不重试', () => {
  const finished = { status: 'finished', version: 9, history: [{ role: 'interviewer', text: '结束' }] };
  assert.deepEqual(resolveOutcome({ kind: 'conflict', text: '我的回答', view: finished }), { action: 'incomplete' });
  assert.deepEqual(resolveOutcome({ kind: 'conflict', text: '我的回答', view: null }), { action: 'incomplete' });
});

test('resolveOutcome：非冲突错误不重试', () => {
  const view = { status: 'active', version: 3, history: [{ role: 'interviewer', text: '第一题' }] };
  assert.deepEqual(resolveOutcome({ kind: 'error', text: '我的回答', view }), { action: 'incomplete' });
});

test('resolveOutcome：服务端已落库时冲突也采用，不再重复提交', () => {
  const view = { status: 'active', version: 9, history };
  assert.deepEqual(
    resolveOutcome({ kind: 'conflict', text: '我的回答', view, retried: false }),
    { action: 'adopt', message: '追问', finished: false },
  );
});

test('createLatestQueue：只保留最新一条，发送完成后取走', () => {
  const queue = createLatestQueue();
  queue.push('第一条');
  queue.push('最新一条');
  queue.push('   ');
  assert.equal(queue.peek(), '最新一条');
  assert.equal(queue.take(), '最新一条');
  assert.equal(queue.peek(), '');
  queue.push('下一条');
  queue.clear();
  assert.equal(queue.take(), '');
});

test('newSubmissionId：唯一且符合后端提交编号格式', () => {
  const ids = new Set();
  for (let i = 0; i < 200; i += 1) ids.add(newSubmissionId(1700000000000));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]+$/);
});

function fakeDeps(results, view) {
  const calls = { stream: [], views: 0, applied: [], rendered: [] };
  return {
    calls,
    streamOnce: async (text, submissionId) => {
      calls.stream.push({ text, submissionId });
      return results[Math.min(calls.stream.length - 1, results.length - 1)];
    },
    loadView: async () => {
      calls.views += 1;
      return view;
    },
    applyView: (v) => calls.applied.push(v),
    renderHistory: (items) => calls.rendered.push(items),
  };
}

test('runner：缺 done 且服务端已有这条回答 → 采用服务端回复，不重试', async () => {
  const deps = fakeDeps([{ kind: 'missing-done', streamed: '半截' }], { status: 'active', version: 5, history });
  const out = await createAnswerRunner(deps)('我的回答');
  assert.deepEqual(out, { ok: true, message: '追问', finished: false });
  assert.equal(deps.calls.stream.length, 1);
  assert.equal(deps.calls.rendered.length, 1);
  assert.equal(deps.calls.applied.length, 1);
});

test('runner：缺 done 且服务端没有这条 → 标记未完成，不重试、不改半截文本', async () => {
  const view = { status: 'active', version: 5, history: [{ role: 'interviewer', text: '第一题' }] };
  const deps = fakeDeps([{ kind: 'missing-done', streamed: '半截' }], view);
  const out = await createAnswerRunner(deps)('我的回答');
  assert.equal(out.ok, false);
  assert.equal(out.streamed, '半截');
  assert.equal(deps.calls.stream.length, 1);
  assert.equal(deps.calls.rendered.length, 0);
});

test('runner：409 → 重新同步后用新的提交编号重试一次', async () => {
  const view = { status: 'active', version: 9, history: [{ role: 'interviewer', text: '第一题' }] };
  const deps = fakeDeps([
    { kind: 'conflict', streamed: '', failure: Object.assign(new Error('面试进度已更新，请刷新后再提交'), { status: 409 }) },
    { kind: 'done', streamed: '完整', doneData: { message: '完整答复', finished: false } },
  ], view);
  const out = await createAnswerRunner(deps)('我的回答');
  assert.deepEqual(out, { ok: true, message: '完整答复', finished: false });
  assert.equal(deps.calls.stream.length, 2);
  assert.notEqual(deps.calls.stream[0].submissionId, deps.calls.stream[1].submissionId);
  assert.equal(deps.calls.views, 2);
});

test('runner：连续 409 只重试一次', async () => {
  const view = { status: 'active', version: 9, history: [{ role: 'interviewer', text: '第一题' }] };
  const conflict = { kind: 'conflict', streamed: '', failure: new Error('本场正在处理另一项操作，请稍后刷新进度') };
  const deps = fakeDeps([conflict, conflict], view);
  const out = await createAnswerRunner(deps)('我的回答');
  assert.equal(out.ok, false);
  assert.equal(deps.calls.stream.length, 2);
  assert.match(out.failure.message, /正在处理另一项操作/);
});

test('runner：收到 done 时按服务端视图同步，不本地自增版本', async () => {
  const deps = fakeDeps(
    [{ kind: 'done', streamed: '完整', doneData: { message: '完整答复', finished: true } }],
    { status: 'finished', version: 12, history },
  );
  const out = await createAnswerRunner(deps)('我的回答');
  assert.deepEqual(out, { ok: true, message: '完整答复', finished: true });
  assert.equal(deps.calls.stream.length, 1);
  assert.deepEqual(deps.calls.applied.map((v) => v.version), [12]);
});
