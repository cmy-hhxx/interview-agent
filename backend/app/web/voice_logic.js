/* 语音判定的纯逻辑（无 DOM）：能量 VAD 与抢答阈值。 */

export const VAD_DEFAULTS = { threshold: 0.02, silenceMs: 900, maxMs: 60000 };

export function countCjk(text) {
  return (String(text || '').match(/[\u4e00-\u9fff]/g) || []).length;
}

export function shouldBargeIn({ text, speaking, minCjk = 2 }) {
  return Boolean(speaking) && countCjk(text) >= minCjk;
}

/** 时域字节（0..255，128 为静音）→ 0..1 的均方根能量。 */
export function rmsLevel(bytes) {
  const data = bytes || [];
  const n = data.length;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const v = (data[i] - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / n);
}

export function isSilent(level, threshold = VAD_DEFAULTS.threshold) {
  return Number(level) <= threshold;
}

/** 说话后静音满 silenceMs（或单段超 maxMs）即返回 'flush'，供录音分片提交转写。 */
export function createVad({ threshold = VAD_DEFAULTS.threshold, silenceMs = VAD_DEFAULTS.silenceMs, maxMs = VAD_DEFAULTS.maxMs } = {}) {
  let hadSpeech = false;
  let silenceStart = null;
  let speechStart = null;

  function reset() {
    hadSpeech = false;
    silenceStart = null;
    speechStart = null;
  }

  return {
    reset,
    push(level, nowMs) {
      const t = Number(nowMs) || 0;
      if (!isSilent(level, threshold)) {
        silenceStart = null;
        if (!hadSpeech) {
          hadSpeech = true;
          speechStart = t;
        }
        if (speechStart !== null && t - speechStart >= maxMs) {
          reset();
          return 'flush';
        }
        return 'speech';
      }
      if (silenceStart === null) silenceStart = t;
      if (hadSpeech && t - silenceStart >= silenceMs) {
        reset();
        return 'flush';
      }
      return 'silence';
    },
  };
}
