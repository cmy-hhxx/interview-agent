/* Doubao-style voice pipeline: edge-tts + speechSynthesis fallback + Web Speech zh-CN + MediaRecorder */

const SILENCE_EOT_MS = 1200;
const BARGE_IN_MIN_CJK = 2;

function countCjk(text) {
  return (String(text || '').match(/[\u4e00-\u9fff]/g) || []).length;
}

export function createVoiceEngine({ canvas, onInterim, onCommit, onBargeIn, onPhase }) {
  let audioCtx = null;
  let analyser = null;
  let activeAudio = null;
  let activeUrl = '';
  let speaking = false;
  let muted = false;
  let destroyed = false;
  let recognition = null;
  let micStream = null;
  let recorder = null;
  let chunks = [];
  let eotTimer = 0;
  let pendingTranscript = '';
  let rafId = 0;

  function ensureAudioCtx() {
    if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctx();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  }

  function drawWave() {
    if (destroyed || !canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || 'currentColor';
    ctx.fillStyle = accent;
    const bars = 24;
    const data = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
    if (analyser && speaking) analyser.getByteFrequencyData(data);
    for (let i = 0; i < bars; i++) {
      const level = data ? data[i % data.length] / 255 : 0.08;
      const barH = Math.max(4, Math.round((speaking || !muted ? level * 0.75 + 0.12 : 0.08) * (h - 8)));
      const x = Math.round(((i + 0.5) / bars) * w) - 3;
      const y = Math.round((h - barH) / 2);
      ctx.fillRect(x, y, 6, barH);
    }
    rafId = requestAnimationFrame(drawWave);
  }

  function stopSpeaking() {
    speaking = false;
    if (activeAudio) {
      activeAudio.pause();
      activeAudio.src = '';
      activeAudio = null;
    }
    if (activeUrl) {
      URL.revokeObjectURL(activeUrl);
      activeUrl = '';
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  }

  function speakViaBrowser(text) {
    return new Promise((resolve) => {
      if (!('speechSynthesis' in window) || destroyed) return resolve();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN';
      u.rate = 1.05;
      u.onend = () => resolve();
      u.onerror = () => resolve();
      window.speechSynthesis.speak(u);
    });
  }

  async function speak(text) {
    if (destroyed || !text) return;
    stopSpeaking();
    speaking = true;
    onPhase?.('speaking');
    try {
      const url = `api/voice/tts?text=${encodeURIComponent(text.slice(0, 500))}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('tts fallback');
      const blob = await res.blob();
      if (destroyed) return;
      ensureAudioCtx();
      activeUrl = URL.createObjectURL(blob);
      const audio = new Audio(activeUrl);
      activeAudio = audio;
      if (audioCtx && analyser) {
        const src = audioCtx.createMediaElementSource(audio);
        src.connect(analyser);
        analyser.connect(audioCtx.destination);
      }
      await new Promise((resolve) => {
        audio.onended = resolve;
        audio.onerror = resolve;
        audio.play().catch(resolve);
      });
    } catch {
      await speakViaBrowser(text);
    } finally {
      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
        activeUrl = '';
      }
      activeAudio = null;
      speaking = false;
      if (!destroyed) onPhase?.(muted ? 'idle' : 'listening');
    }
  }

  function scheduleEot() {
    clearTimeout(eotTimer);
    eotTimer = setTimeout(() => {
      const text = pendingTranscript.trim();
      pendingTranscript = '';
      onInterim?.('');
      if (text && !muted && !destroyed) onCommit?.(text);
    }, SILENCE_EOT_MS);
  }

  function startSpeechRecognition() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec || muted || destroyed) return false;
    recognition = new SpeechRec();
    recognition.lang = 'zh-CN';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      if (muted || destroyed) return;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const seg = res[0]?.transcript || '';
        if (res.isFinal) pendingTranscript += seg;
        else interim += seg;
      }
      const combined = `${pendingTranscript}${interim}`.trim();
      if (speaking && countCjk(combined) >= BARGE_IN_MIN_CJK) {
        stopSpeaking();
        onBargeIn?.();
      }
      onInterim?.(combined);
      if (combined) scheduleEot();
    };
    recognition.onend = () => {
      if (!muted && !destroyed) {
        try { recognition.start(); } catch { /* ignore restart errors */ }
      }
    };
    try {
      recognition.start();
      return true;
    } catch {
      return false;
    }
  }

  async function flushRecorderChunk() {
    if (!chunks.length) return;
    const blob = new Blob(chunks, { type: 'audio/webm' });
    chunks = [];
    if (blob.size < 2048) return;
    const form = new FormData();
    form.append('file', blob, 'speech.webm');
    try {
      const res = await fetch('api/voice/transcribe', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.text) onCommit?.(data.text.trim());
    } catch { /* fallback silence */ }
  }

  async function startListening() {
    if (muted || destroyed) return;
    onPhase?.(speaking ? 'speaking' : 'listening');
    if (startSpeechRecognition()) return;
    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      ensureAudioCtx();
      if (audioCtx && analyser) {
        audioCtx.createMediaStreamSource(micStream).connect(analyser);
      }
      recorder = new MediaRecorder(micStream);
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = flushRecorderChunk;
      recorder.start();
    } catch { /* microphone denied; keyboard fallback stays available */ }
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    clearTimeout(eotTimer);
    pendingTranscript = '';
    if (muted) {
      if (recognition) { try { recognition.stop(); } catch {} recognition = null; }
      if (recorder && recorder.state === 'recording') recorder.stop();
      onPhase?.(speaking ? 'speaking' : 'idle');
    } else {
      startListening();
    }
  }

  function destroy() {
    destroyed = true;
    clearTimeout(eotTimer);
    cancelAnimationFrame(rafId);
    stopSpeaking();
    if (recognition) { try { recognition.stop(); } catch {} }
    if (recorder && recorder.state === 'recording') { try { recorder.stop(); } catch {} }
    if (micStream) micStream.getTracks().forEach((t) => t.stop());
    if (audioCtx) audioCtx.close().catch(() => {});
  }

  rafId = requestAnimationFrame(drawWave);
  return { speak, stopSpeaking, startListening, setMuted, destroy };
}
