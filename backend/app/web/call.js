import { apiJson, backHref, el, ensureTrailingSlash, postSse, showError, versionParam, withVersion } from './api.js';
import { createAnswerRunner, createLatestQueue, isConflictFailure } from './answer_flow.js';
import { createVoiceEngine } from './voice.js';

const PHASE_TEXT = {
  idle: '已静音，点击麦克风恢复',
  listening: '正在聆听你的回答',
  thinking: '面试官思考中',
  speaking: '面试官正在提问',
  ended: '面试已结束',
};

const NOTICE_TEXT = {
  truncated: '语音播报已截断',
  'browser-tts': '已改用浏览器语音合成',
  blocked: '点击页面任意处开始语音播报',
};

const sessionId = Number(new URLSearchParams(window.location.search).get('id') || '0');
const versionId = versionParam();
const queue = createLatestQueue();

let sessionVersion = 1;
let secondsElapsed = 0;
let timerId = 0;
let sending = false;
let ended = false;
let closing = false;
let voice = null;
let liveInterviewerNode = null;
let blockedSpeech = '';

function setPhase(phase) {
  const orb = document.getElementById('iv-orb-wrap');
  const label = document.getElementById('iv-call-phase');
  if (orb) orb.dataset.phase = phase;
  if (label) label.textContent = PHASE_TEXT[phase] || phase;
}

function setNotice(kind) {
  const node = document.getElementById('iv-call-notice');
  if (!node) return;
  const text = NOTICE_TEXT[kind] || '';
  node.textContent = text;
  node.hidden = !text;
}

function appendMessage(role, text) {
  const log = document.getElementById('iv-subtitle-log');
  const card = el('article', `iv-msg${role === 'candidate' ? ' is-candidate' : ''}`);
  card.appendChild(el('span', 'iv-msg-role', role === 'candidate' ? '我' : '面试官'));
  const body = el('span', 'iv-msg-body', text);
  card.appendChild(body);
  log.appendChild(card);
  log.scrollTop = log.scrollHeight;
  return { card, body };
}

function renderHistory(items) {
  const log = document.getElementById('iv-subtitle-log');
  log.textContent = '';
  for (const item of items || []) {
    appendMessage(item && item.role === 'candidate' ? 'candidate' : 'interviewer', (item && item.text) || '');
  }
}

function startTimer() {
  const label = document.getElementById('iv-call-timer');
  timerId = setInterval(() => {
    secondsElapsed += 1;
    const mm = String(Math.floor(secondsElapsed / 60)).padStart(2, '0');
    const ss = String(secondsElapsed % 60).padStart(2, '0');
    label.textContent = `${mm}:${ss}`;
  }, 1000);
}

function applyView(view) {
  sessionVersion = view.version || sessionVersion;
  const role = document.getElementById('iv-call-role');
  if (role) role.textContent = view.target_role || '语音面试';
  const link = document.getElementById('iv-report-link');
  if (link && view.status === 'finished') {
    link.href = withVersion(`report.html?id=${sessionId}`);
    link.hidden = false;
  }
}

async function loadView() {
  try {
    return await apiJson(`api/interview/session/${sessionId}`);
  } catch {
    return null;
  }
}

async function streamOnce(text, submissionId) {
  let streamed = '';
  let doneData = null;
  let failure = null;
  try {
    await postSse(`api/interview/session/${sessionId}/answer/stream`, {
      text,
      expected_version: sessionVersion,
      submission_id: submissionId,
    }, {
      onToken(tok) {
        streamed += tok;
        if (liveInterviewerNode) liveInterviewerNode.textContent = streamed;
      },
      onDone(payload) {
        doneData = payload;
      },
      onError(msg) {
        failure = new Error(msg);
      },
    });
  } catch (err) {
    failure = err;
  }
  if (failure) return { kind: isConflictFailure(failure) ? 'conflict' : 'error', streamed, failure };
  if (doneData) return { kind: 'done', streamed, doneData };
  return { kind: 'missing-done', streamed };
}

const runAnswer = createAnswerRunner({ streamOnce, loadView, applyView, renderHistory });

function createPending(text) {
  const candidate = appendMessage('candidate', text);
  const interviewer = appendMessage('interviewer', '');
  return {
    text,
    candidateCard: candidate.card,
    interviewerCard: interviewer.card,
    interviewerBody: interviewer.body,
  };
}

function clearPending(pending) {
  pending.candidateCard?.remove();
  pending.interviewerCard?.remove();
}

function markIncomplete(pending, streamed) {
  pending.interviewerBody.textContent = streamed || '';
  pending.interviewerCard.classList.add('is-incomplete');
  pending.interviewerCard.appendChild(el('span', 'iv-msg-state', '未完成'));
  const retry = el('button', 'iv-btn', '重试');
  retry.type = 'button';
  retry.addEventListener('click', () => {
    if (sending || ended || closing) return;
    clearPending(pending);
    sendAnswer(pending.text);
  });
  pending.candidateCard.appendChild(retry);
}

/* Autoplay can refuse the first playback; keep the text and replay it on the first gesture. */
async function speakSafely(text) {
  if (!text || !voice) return;
  const outcome = await voice.speak(text);
  if (outcome !== 'blocked') return;
  blockedSpeech = text;
  setNotice('blocked');
}

function unlockSpeech() {
  if (!blockedSpeech || !voice) return;
  const text = blockedSpeech;
  blockedSpeech = '';
  setNotice('');
  voice.speak(text);
}

async function finishCall(message) {
  if (closing) return;
  ended = true;
  clearInterval(timerId);
  setPhase('ended');
  if (message) await speakSafely(message);
  if (closing) return;
  window.location.href = withVersion(`report.html?id=${sessionId}`);
}

async function sendAnswer(rawText) {
  const text = String(rawText || '').trim();
  if (!text || sending || ended || closing || !sessionId) return;
  sending = true;
  voice?.stopSpeaking();
  setPhase('thinking');
  const pending = createPending(text);
  liveInterviewerNode = pending.interviewerBody;

  let result;
  try {
    result = await runAnswer(text);
  } catch (err) {
    result = { ok: false, failure: err, streamed: '' };
  }
  liveInterviewerNode = null;
  sending = false;
  if (closing) return; // the hang-up already took over

  if (!result.ok) {
    markIncomplete(pending, result.streamed);
    if (result.failure?.message) showError(result.failure.message);
    setPhase('listening');
    return;
  }
  if (result.message) pending.interviewerBody.textContent = result.message;
  if (result.finished) {
    await finishCall(result.message);
    return;
  }
  // the interviewer speaks first; only then does a queued utterance become the next answer
  if (result.message) await speakSafely(result.message);
  if (closing || ended) return;
  const queued = queue.take();
  if (queued) sendAnswer(queued);
}

function handleCommit(text) {
  if (ended || closing) return;
  if (sending) {
    queue.push(text);
    return;
  }
  sendAnswer(text);
}

function showEmptyCall() {
  document.getElementById('iv-call-stage').hidden = true;
  document.getElementById('iv-dock').hidden = true;
  document.getElementById('iv-composer').hidden = true;
  document.getElementById('iv-empty-call').hidden = false;
}

function bindControls() {
  for (const link of document.querySelectorAll('[data-back]')) {
    link.href = backHref(versionId);
  }

  const muteBtn = document.getElementById('iv-mute-btn');
  muteBtn.addEventListener('click', () => {
    const next = muteBtn.getAttribute('aria-pressed') !== 'true';
    muteBtn.setAttribute('aria-pressed', next ? 'true' : 'false');
    voice?.setMuted(next);
  });

  const kbBtn = document.getElementById('iv-keyboard-btn');
  const composer = document.getElementById('iv-composer');
  kbBtn.addEventListener('click', () => {
    const open = kbBtn.getAttribute('aria-pressed') !== 'true';
    kbBtn.setAttribute('aria-pressed', open ? 'true' : 'false');
    composer.hidden = !open;
    if (open) document.getElementById('iv-text-input').focus();
  });

  const subBtn = document.getElementById('iv-subtitles-toggle');
  const subCard = document.getElementById('iv-subtitle-card');
  subBtn.addEventListener('click', () => {
    const show = subBtn.getAttribute('aria-pressed') !== 'true';
    subBtn.setAttribute('aria-pressed', show ? 'true' : 'false');
    subCard.hidden = !show;
  });

  composer.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('iv-text-input');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    handleCommit(text); // queues instead of dropping while an answer is in flight
  });

  document.addEventListener('pointerdown', unlockSpeech);
  document.addEventListener('keydown', unlockSpeech);

  document.getElementById('iv-hangup-btn').addEventListener('click', async () => {
    closing = true;
    voice?.destroy();
    clearInterval(timerId);
    if (!sessionId || ended) {
      window.location.href = sessionId ? withVersion(`report.html?id=${sessionId}`) : backHref(versionId);
      return;
    }
    try {
      await apiJson(`api/interview/session/${sessionId}/abandon`, { method: 'POST' });
    } catch { /* 退出时忽略放弃失败 */ }
    window.location.href = backHref(versionId);
  });
}

async function init() {
  if (ensureTrailingSlash()) return;
  bindControls();
  if (!sessionId) {
    showEmptyCall();
    return;
  }
  try {
    const view = await apiJson(`api/interview/session/${sessionId}`);
    applyView(view);
    renderHistory(view.history || []);
    voice = createVoiceEngine({
      canvas: document.getElementById('iv-wave'),
      onPhase: setPhase,
      onInterim(text) {
        const line = document.getElementById('iv-live-line');
        line.hidden = !text;
        line.textContent = text;
      },
      onBargeIn() {
        setPhase('listening');
      },
      onCommit: handleCommit,
      onNotice: setNotice,
      onError: showError,
    });
    startTimer();
    if (view.status === 'finished') {
      ended = true;
      setPhase('ended');
      return;
    }
    voice.startListening();
    const lastInterviewer = [...(view.history || [])].reverse().find((m) => m && m.role === 'interviewer');
    if (lastInterviewer?.text) await speakSafely(lastInterviewer.text);
  } catch (err) {
    showEmptyCall();
    showError(err.message);
  }
}

init();
