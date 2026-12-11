/* 回答提交流程的纯逻辑（无 DOM）：冲突判定、缺 done 处置、排队与提交编号。 */

export const CONFLICT_STATUS = 409;

const CONFLICT_RE = /(进度已更新|正在处理另一项操作|上次提交未完成|提交编号已用于|上次处理超时|进度已变化)/;

let submissionSeq = 0;

export function newSubmissionId(now = Date.now()) {
  submissionSeq += 1;
  return `sub-${now}-${submissionSeq}`;
}

export function normalizeText(text) {
  if (text === null || text === undefined) return '';
  return String(text).trim();
}

export function isConflictFailure(err) {
  if (!err) return false;
  if (Number(err.status) === CONFLICT_STATUS) return true;
  return CONFLICT_RE.test(normalizeText(err.message));
}

function historyItems(history) {
  return Array.isArray(history) ? history : [];
}

export function lastCandidateText(history) {
  const list = historyItems(history);
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const item = list[i];
    if (item && item.role === 'candidate') return normalizeText(item.text);
  }
  return '';
}

/** 这次提交是否已落库：优先比对服务端记录的上次提交编号，其次比对最近一条候选人回答。 */
export function answerLanded(history, text, view, submissionId) {
  if (view && submissionId && view.last_submission_id) return view.last_submission_id === submissionId;
  const target = normalizeText(text);
  return Boolean(target) && lastCandidateText(history) === target;
}

/** 最近一条候选人回答之后的面试官回复。 */
export function replyAfterAnswer(history) {
  const list = historyItems(history);
  let idx = -1;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i] && list[i].role === 'candidate') {
      idx = i;
      break;
    }
  }
  if (idx === -1) return '';
  for (let i = idx + 1; i < list.length; i += 1) {
    if (list[i] && list[i].role === 'interviewer') return normalizeText(list[i].text);
  }
  return '';
}

/**
 * 一次流式提交结束后的处置。
 * kind: 'done'（收到 done 事件）/ 'missing-done'（流结束但没有 done）/
 *       'conflict'（409 或锁冲突）/ 'error'（其他失败）
 * 返回 action：complete / adopt（服务端已落库，采用服务端回复）/
 *             retry（重新同步后用新提交编号重试一次）/ incomplete（标记未完成，允许手动重试）
 */
export function resolveOutcome({ kind, text, view, retried = false, submissionId = '' }) {
  if (kind === 'done') return { action: 'complete' };
  const history = view && Array.isArray(view.history) ? view.history : [];
  if (answerLanded(history, text, view, submissionId)) {
    return {
      action: 'adopt',
      message: replyAfterAnswer(history),
      finished: view.status === 'finished',
    };
  }
  if (kind === 'conflict' && !retried && view && view.status === 'active') {
    return { action: 'retry', version: Number(view.version) || 0 };
  }
  return { action: 'incomplete' };
}

/** sending 期间只保留最新一条识别结果，发送完成后提交。 */
export function createLatestQueue() {
  let pending = '';
  return {
    push(text) {
      const value = normalizeText(text);
      if (value) pending = value;
      return pending;
    },
    peek() {
      return pending;
    },
    take() {
      const value = pending;
      pending = '';
      return value;
    },
    clear() {
      pending = '';
    },
  };
}

/**
 * 一次回答提交的完整循环（无 DOM，依赖注入）：
 * 每次流式提交后都与服务端重新同步；缺 done 或 409 时按 resolveOutcome 处置，
 * 冲突最多用新的提交编号重试一次。
 */
export function createAnswerRunner({ streamOnce, loadView, applyView, renderHistory }) {
  return async function runAnswer(text) {
    let retried = false;
    for (;;) {
      const submissionId = newSubmissionId();
      const result = await streamOnce(text, submissionId);
      if (result.kind === 'done') {
        const view = await loadView();
        if (view) applyView?.(view);
        return {
          ok: true,
          message: result.doneData.message || result.streamed,
          finished: Boolean(result.doneData.finished),
        };
      }
      const view = await loadView();
      if (view) applyView?.(view);
      const outcome = resolveOutcome({ kind: result.kind, text, view, retried, submissionId });
      if (outcome.action === 'adopt') {
        renderHistory?.(view.history);
        return { ok: true, message: outcome.message, finished: outcome.finished };
      }
      if (outcome.action === 'retry') {
        retried = true;
        continue;
      }
      return { ok: false, failure: result.failure, streamed: result.streamed };
    }
  };
}
