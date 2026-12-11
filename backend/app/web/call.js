import { apiJson, el, ensureTrailingSlash, postSse, showError } from './api.js';
import { createVoiceEngine } from './voice.js';

const PHASE_TEXT = {
  idle: '已静音，点击麦克风恢复',
  listening: '正在聆听你的回答',
  thinking: '面试官思考中',
  speaking: '面试官正在提问',
  ended: '面试已结束',
};

const sessionId = Number(new URLSearchParams(window.location.search).get('id') || '0');
let sessionVersion = 1;
let secondsElapsed = 0;
let timerId = 0;
let sending = false;
let ended = false;
let voice = null;
let liveInterviewerNode = null;

function setPhase(phase) {
  const orb = document.getElementById('iv-orb-wrap');
  const label = document.getElementById('iv-call-phase');
  if (orb) orb.dataset.phase = phase;
  if (label) label.textContent = PHASE_TEXT[phase] || phase;
}

function appendMessage(role, text) {
  const log = document.getElementById('iv-subtitle-log');
  const card = el('article', `iv-msg${role === 'candidate' ? ' is-candidate' : ''}`);
  card.appendChild(el('span', 'iv-msg-role', role === 'candidate' ? '我' : '面试官'));
  const body = el('span', '', text);
  card.appendChild(body);
  log.appendChild(card);
  log.scrollTop = log.scrollHeight;
  return body;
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

function updateHeader(view) {
  document.getElementById('iv-call-role').textContent = view.target_role || '语音模拟面试';
  document.getElementById('iv-round-badge').textContent = `${view.rounds_used || 0} / ${view.total_rounds || 0} 轮`;
  if (view.status === 'finished') {
    const link = document.getElementById('iv-report-link');
    link.href = `report.html?id=${sessionId}`;
    link.hidden = false;
  }
}

async function sendAnswer(rawText) {
  const text = String(rawText || '').trim();
  if (!text || sending || ended || !sessionId) return;
  sending = true;
  voice?.stopSpeaking();
  setPhase('thinking');
  appendMessage('candidate', text);
  liveInterviewerNode = appendMessage('interviewer', '');
  let streamed = '';
  let doneData = null;

  try {
    await postSse(`api/interview/session/${sessionId}/answer/stream`, {
      text,
      expected_version: sessionVersion,
      submission_id: `sub-${Date.now()}`,
    }, {
      onToken(tok) {
        streamed += tok;
        if (liveInterviewerNode) liveInterviewerNode.textContent = streamed;
      },
      onDone(payload) {
        doneData = payload;
      },
      onError(msg) {
        throw new Error(msg);
      },
    });

    const finalMessage = doneData?.message || streamed;
    if (liveInterviewerNode && finalMessage) liveInterviewerNode.textContent = finalMessage;
    sessionVersion += 1;
    const view = await apiJson(`api/interview/session/${sessionId}`).catch(() => null);
    if (view) {
      sessionVersion = view.version || sessionVersion;
      updateHeader(view);
    }
    if (doneData?.finished) {
      ended = true;
      clearInterval(timerId);
      setPhase('ended');
      if (finalMessage) await voice?.speak(finalMessage);
      window.location.href = `report.html?id=${sessionId}`;
      return;
    }
    if (finalMessage) await voice?.speak(finalMessage);
  } catch (err) {
    showError(err.message);
    setPhase('listening');
  } finally {
    liveInterviewerNode = null;
    sending = false;
  }
}

function showEmptyCall() {
  document.getElementById('iv-call-stage').hidden = true;
  document.getElementById('iv-dock').hidden = true;
  document.getElementById('iv-empty-call').hidden = false;
}

function bindControls() {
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

  composer.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('iv-text-input');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    await sendAnswer(text);
  });

  document.getElementById('iv-hangup-btn').addEventListener('click', async () => {
    voice?.destroy();
    clearInterval(timerId);
    if (!sessionId || ended) {
      window.location.href = sessionId ? `report.html?id=${sessionId}` : './';
      return;
    }
    try {
      await apiJson(`api/interview/session/${sessionId}/abandon`, { method: 'POST' });
    } catch { /* ignore abandon failure on exit */ }
    window.location.href = './';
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
    sessionVersion = view.version || 1;
    updateHeader(view);
    for (const item of view.history || []) {
      appendMessage(item.role, item.text);
    }
    voice = createVoiceEngine({
      canvas: document.getElementById('iv-wave'),
      onPhase: setPhase,
      onInterim(text) {
        const line = document.getElementById('iv-live-line');
        line.hidden = !text;
        line.textContent = text;
      },
      onBargeIn() { setPhase('listening'); },
      onCommit(text) { sendAnswer(text); },
    });
    startTimer();
    const lastInterviewer = [...(view.history || [])].reverse().find((m) => m.role === 'interviewer');
    if (view.status === 'finished') {
      ended = true;
      setPhase('ended');
      return;
    }
    voice.startListening();
    if (lastInterviewer?.text) await voice.speak(lastInterviewer.text);
  } catch (err) {
    showEmptyCall();
    showError(err.message);
  }
}

init();
