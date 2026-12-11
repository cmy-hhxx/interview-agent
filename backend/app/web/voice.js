/* 语音引擎：edge-tts + 浏览器合成兜底 + Web Speech + MediaRecorder（静音 VAD 分片转写） */
import { createVad, rmsLevel, shouldBargeIn } from './voice_logic.js';

const SILENCE_EOT_MS = 1200;
const BARGE_IN_MIN_CJK = 2;
const TTS_MAX_CHARS = 500;
const RECORDER_TIMESLICE_MS = 1000;
const VAD_TICK_MS = 250;
const MIN_CHUNK_BYTES = 2048;
const MAX_CHUNK_BYTES = 8 * 1024 * 1024;

function createState(options) {
  return {
    canvas: options.canvas || null,
    onInterim: options.onInterim,
    onCommit: options.onCommit,
    onBargeIn: options.onBargeIn,
    onPhase: options.onPhase,
    onNotice: options.onNotice,
    onError: options.onError,
    audioCtx: null,
    ttsAnalyser: null,
    micAnalyser: null,
    vadBuffer: null,
    activeAudio: null,
    activeUrl: '',
    releasePlayback: null,
    speakSeq: 0,
    speaking: false,
    interrupted: false,
    muted: false,
    destroyed: false,
    recognition: null,
    micStream: null,
    recorder: null,
    chunks: [],
    chunkBytes: 0,
    eotTimer: 0,
    pendingTranscript: '',
    rafId: 0,
    vad: null,
    vadTimer: 0,
  };
}

function ensureAudio(state) {
  if (!state.audioCtx && (window.AudioContext || window.webkitAudioContext)) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    state.audioCtx = new Ctx();
    state.ttsAnalyser = state.audioCtx.createAnalyser();
    state.ttsAnalyser.fftSize = 64;
  }
  if (state.audioCtx && state.audioCtx.state === 'suspended') state.audioCtx.resume().catch(() => {});
}

function ensureMicAnalyser(state) {
  ensureAudio(state);
  if (!state.audioCtx || state.micAnalyser) return state.micAnalyser;
  state.micAnalyser = state.audioCtx.createAnalyser();
  state.micAnalyser.fftSize = 512;
  state.vadBuffer = new Uint8Array(state.micAnalyser.fftSize);
  return state.micAnalyser;
}

function drawWave(state) {
  if (state.destroyed || !state.canvas) return;
  const ctx = state.canvas.getContext('2d');
  const w = state.canvas.width;
  const h = state.canvas.height;
  ctx.clearRect(0, 0, w, h);
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || 'currentColor';
  ctx.fillStyle = accent;
  const analyser = state.speaking ? state.ttsAnalyser : state.micAnalyser;
  const data = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
  if (analyser) analyser.getByteFrequencyData(data);
  const bars = 24;
  for (let i = 0; i < bars; i += 1) {
    const level = data ? data[i % data.length] / 255 : 0.08;
    const barH = Math.max(4, Math.round((state.muted ? 0.08 : level * 0.75 + 0.12) * (h - 8)));
    const x = Math.round(((i + 0.5) / bars) * w) - 3;
    const y = Math.round((h - barH) / 2);
    ctx.fillRect(x, y, 6, barH);
  }
  state.rafId = requestAnimationFrame(() => drawWave(state));
}

function releasePlayback(state) {
  if (state.activeUrl) {
    URL.revokeObjectURL(state.activeUrl);
    state.activeUrl = '';
  }
  state.activeAudio = null;
}

function stopSpeaking(state) {
  state.speakSeq += 1; // cancels a speak() that is still fetching or playing
  state.speaking = false;
  if (state.activeAudio) {
    state.activeAudio.pause();
    state.activeAudio.src = '';
    state.activeAudio = null;
  }
  if (state.releasePlayback) {
    state.releasePlayback();
    state.releasePlayback = null;
  }
  releasePlayback(state);
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}

function speakViaBrowser(state, text) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window) || state.destroyed) {
      resolve();
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 1.05;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    window.speechSynthesis.speak(u);
  });
}

async function playTtsAudio(state, text, stale) {
  const url = `api/voice/tts?text=${encodeURIComponent(text.slice(0, TTS_MAX_CHARS))}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('tts unavailable');
  const blob = await res.blob();
  if (stale()) return;
  ensureAudio(state);
  state.activeUrl = URL.createObjectURL(blob);
  const audio = new Audio(state.activeUrl);
  state.activeAudio = audio;
  if (state.audioCtx && state.ttsAnalyser) {
    const src = state.audioCtx.createMediaElementSource(audio);
    src.connect(state.ttsAnalyser);
    state.ttsAnalyser.connect(state.audioCtx.destination);
  }
  await new Promise((resolve, reject) => {
    const finish = (error) => {
      audio.onended = null;
      audio.onerror = null;
      state.releasePlayback = null;
      if (error) reject(error);
      else resolve();
    };
    state.releasePlayback = () => finish();
    audio.onended = () => finish();
    audio.onerror = () => finish(new Error('audio decode failed'));
    audio.play().catch(() => finish(new Error('audio play rejected')));
  });
}

/* Returns 'blocked' when the browser refused to play before any user gesture. */
async function speak(state, text) {
  if (state.destroyed || !text) return 'done';
  stopSpeaking(state);
  const token = state.speakSeq;
  const stale = () => state.speakSeq !== token || state.destroyed;
  state.speaking = true;
  state.interrupted = false;
  state.onPhase?.('speaking');
  if (text.length > TTS_MAX_CHARS) state.onNotice?.('truncated');
  let blocked = false;
  try {
    await playTtsAudio(state, text, stale);
  } catch (error) {
    if (stale()) return 'done';
    if (error && error.message === 'audio play rejected') {
      blocked = true;
    } else {
      state.onNotice?.('browser-tts');
      await speakViaBrowser(state, text);
    }
  }
  if (stale()) return 'done';
  releasePlayback(state);
  state.speaking = false;
  state.onPhase?.(state.muted ? 'idle' : 'listening');
  if (state.pendingTranscript.trim()) scheduleEot(state);
  return blocked ? 'blocked' : 'done';
}

function commitPending(state) {
  const text = state.pendingTranscript.trim();
  if (!text) {
    state.pendingTranscript = '';
    state.onInterim?.('');
    return;
  }
  // 播报中且未达抢答阈值：保留文本，不打断也不提交。
  if (state.speaking && !state.interrupted) return;
  state.pendingTranscript = '';
  state.onInterim?.('');
  if (!state.muted && !state.destroyed) state.onCommit?.(text);
}

function scheduleEot(state) {
  clearTimeout(state.eotTimer);
  state.eotTimer = setTimeout(() => commitPending(state), SILENCE_EOT_MS);
}

function handleRecognitionResult(state, event) {
  if (state.muted || state.destroyed) return;
  let interim = '';
  for (let i = event.resultIndex; i < event.results.length; i += 1) {
    const res = event.results[i];
    const seg = res[0]?.transcript || '';
    if (res.isFinal) state.pendingTranscript += seg;
    else interim += seg;
  }
  const combined = `${state.pendingTranscript}${interim}`.trim();
  if (shouldBargeIn({ text: combined, speaking: state.speaking, minCjk: BARGE_IN_MIN_CJK })) {
    state.interrupted = true;
    stopSpeaking(state);
    state.onBargeIn?.();
  }
  state.onInterim?.(combined);
  if (combined) scheduleEot(state);
}

function startSpeechRecognition(state) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec || state.muted || state.destroyed) return false;
  const recognition = new SpeechRec();
  recognition.lang = 'zh-CN';
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.onresult = (event) => handleRecognitionResult(state, event);
  recognition.onerror = (event) => {
    const code = event && event.error;
    if (code !== 'not-allowed' && code !== 'service-not-allowed') return;
    state.recognition = null; // stop the restart loop; the keyboard stays available
    state.onError?.('麦克风权限被拒绝，请改用键盘作答');
  };
  recognition.onend = () => {
    if (state.muted || state.destroyed || state.recognition !== recognition) return;
    try {
      recognition.start();
    } catch { /* 重启失败时保持键盘兜底 */ }
  };
  try {
    recognition.start();
    state.recognition = recognition;
    return true;
  } catch {
    return false;
  }
}

function dropChunks(state) {
  state.chunks = [];
  state.chunkBytes = 0;
}

async function flushRecorderChunk(state) {
  // muted or still listening to the interviewer: never turn that audio into an answer
  if (state.destroyed || state.muted || (state.speaking && !state.interrupted)) {
    dropChunks(state);
    return;
  }
  if (!state.chunks.length) return;
  const blob = new Blob(state.chunks, { type: 'audio/webm' });
  dropChunks(state);
  if (blob.size < MIN_CHUNK_BYTES) return;
  const form = new FormData();
  form.append('file', blob, 'speech.webm');
  try {
    const res = await fetch('api/voice/transcribe', { method: 'POST', body: form });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.text) {
      if (!state.muted && !state.destroyed) state.onCommit?.(String(data.text).trim());
    } else if (res.status >= 500 || res.status === 404 || res.status === 413 || res.status === 415) {
      state.onError?.(data.detail || '语音转写失败，请改用文字输入');
    }
    // 400: nothing recognisable in the clip, stay silent
  } catch {
    state.onError?.('语音转写失败，请改用文字输入');
  }
}

function stopVad(state) {
  clearInterval(state.vadTimer);
  state.vadTimer = 0;
  state.vad = null;
}

function startVad(state) {
  stopVad(state);
  state.vad = createVad();
  state.vadTimer = setInterval(() => {
    if (state.destroyed || state.muted || !state.micAnalyser || !state.vadBuffer) return;
    if (state.speaking && !state.interrupted) return; // the interviewer's voice is not the candidate's
    state.micAnalyser.getByteTimeDomainData(state.vadBuffer);
    const signal = state.vad.push(rmsLevel(state.vadBuffer), performance.now());
    if (signal === 'flush') flushRecorderChunk(state);
  }, VAD_TICK_MS);
}

async function startRecorder(state) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    state.onError?.('当前浏览器不支持录音，请改用键盘作答');
    return false;
  }
  try {
    state.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    state.onError?.('无法使用麦克风，请改用键盘作答');
    return false;
  }
  const analyser = ensureMicAnalyser(state);
  if (state.audioCtx && analyser) {
    state.audioCtx.createMediaStreamSource(state.micStream).connect(analyser);
  }
  try {
    state.recorder = new MediaRecorder(state.micStream);
  } catch {
    state.onError?.('无法启动录音，请改用键盘作答');
    return false;
  }
  state.recorder.ondataavailable = (e) => {
    if (!e.data.size) return;
    state.chunks.push(e.data);
    state.chunkBytes += e.data.size;
    while (state.chunkBytes > MAX_CHUNK_BYTES && state.chunks.length > 1) {
      state.chunkBytes -= state.chunks.shift().size;
    }
  };
  state.recorder.onstop = () => {
    flushRecorderChunk(state);
  };
  state.recorder.start(RECORDER_TIMESLICE_MS);
  startVad(state);
  return true;
}

function stopCapture(state) {
  if (state.recognition) {
    try {
      state.recognition.stop();
    } catch { /* 已停止 */ }
    state.recognition = null;
  }
  stopVad(state);
  if (state.recorder && state.recorder.state === 'recording') {
    try {
      state.recorder.stop();
    } catch { /* 已停止 */ }
  }
  state.recorder = null;
}

async function startListening(state) {
  if (state.muted || state.destroyed) return;
  state.onPhase?.(state.speaking ? 'speaking' : 'listening');
  if (startSpeechRecognition(state)) return;
  try {
    await startRecorder(state);
  } catch {
    state.onError?.('无法启动录音，请改用键盘作答');
  }
}

function setMuted(state, nextMuted) {
  state.muted = Boolean(nextMuted);
  clearTimeout(state.eotTimer);
  state.pendingTranscript = '';
  if (state.muted) {
    stopCapture(state);
    state.onPhase?.(state.speaking ? 'speaking' : 'idle');
    return;
  }
  startListening(state);
}

function destroy(state) {
  state.destroyed = true;
  clearTimeout(state.eotTimer);
  cancelAnimationFrame(state.rafId);
  stopSpeaking(state);
  stopCapture(state);
  if (state.micStream) state.micStream.getTracks().forEach((t) => t.stop());
  if (state.audioCtx) state.audioCtx.close().catch(() => {});
}

export function createVoiceEngine(options = {}) {
  const state = createState(options);
  state.rafId = requestAnimationFrame(() => drawWave(state));
  return {
    speak: (text) => speak(state, text),
    stopSpeaking: () => stopSpeaking(state),
    startListening: () => startListening(state),
    setMuted: (next) => setMuted(state, next),
    destroy: () => destroy(state),
  };
}
