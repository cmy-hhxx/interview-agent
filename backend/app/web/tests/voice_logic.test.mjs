import assert from 'node:assert/strict';
import test from 'node:test';
import { VAD_DEFAULTS, countCjk, createVad, isSilent, rmsLevel, shouldBargeIn } from '../voice_logic.js';

function tone(level, size = 64) {
  const data = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) data[i] = Math.round(128 + level * 127);
  return data;
}

test('rmsLevel：静音帧能量为 0，响帧明显高于阈值', () => {
  assert.equal(rmsLevel(new Uint8Array(64).fill(128)), 0);
  assert.equal(rmsLevel(new Uint8Array(0)), 0);
  const loud = rmsLevel(tone(0.5));
  assert.ok(loud > VAD_DEFAULTS.threshold, `响帧能量 ${loud} 应高于阈值`);
});

test('isSilent：按阈值判定静音', () => {
  assert.equal(isSilent(0), true);
  assert.equal(isSilent(VAD_DEFAULTS.threshold), true);
  assert.equal(isSilent(0.2), false);
  assert.equal(isSilent(0.05, 0.1), true);
});

test('createVad：一直没有语音就不 flush', () => {
  const vad = createVad({ silenceMs: 900 });
  for (let t = 0; t <= 5000; t += 250) {
    assert.equal(vad.push(0.001, t), 'silence');
  }
});

test('createVad：说话后静音满 silenceMs 才 flush，且只 flush 一次', () => {
  const vad = createVad({ silenceMs: 900 });
  assert.equal(vad.push(0.4, 0), 'speech');
  assert.equal(vad.push(0.4, 250), 'speech');
  assert.equal(vad.push(0.001, 500), 'silence');
  assert.equal(vad.push(0.001, 1000), 'silence');
  assert.equal(vad.push(0.001, 1400), 'flush');
  assert.equal(vad.push(0.001, 1800), 'silence');
  assert.equal(vad.push(0.001, 4000), 'silence');
});

test('createVad：中途又说话会重置静音计时', () => {
  const vad = createVad({ silenceMs: 900 });
  vad.push(0.4, 0);
  vad.push(0.001, 500);
  assert.equal(vad.push(0.4, 750), 'speech');
  assert.equal(vad.push(0.001, 1000), 'silence');
  assert.equal(vad.push(0.001, 1800), 'silence');
  assert.equal(vad.push(0.001, 1900), 'flush');
});

test('createVad：单段持续说话超过 maxMs 也 flush，避免分片无限增长', () => {
  const vad = createVad({ silenceMs: 900, maxMs: 3000 });
  vad.push(0.4, 0);
  assert.equal(vad.push(0.4, 2500), 'speech');
  assert.equal(vad.push(0.4, 3000), 'flush');
});

test('createVad：reset 后重新开始判定', () => {
  const vad = createVad({ silenceMs: 900 });
  vad.push(0.4, 0);
  vad.reset();
  assert.equal(vad.push(0.001, 1000), 'silence');
  assert.equal(vad.push(0.001, 3000), 'silence');
});

test('shouldBargeIn：播报中且达到汉字阈值才打断', () => {
  assert.equal(countCjk('你好'), 2);
  assert.equal(shouldBargeIn({ text: '你好', speaking: true }), true);
  assert.equal(shouldBargeIn({ text: '你', speaking: true }), false);
  assert.equal(shouldBargeIn({ text: 'hello', speaking: true }), false);
  assert.equal(shouldBargeIn({ text: '你好', speaking: false }), false);
  assert.equal(shouldBargeIn({ text: '你好世界', speaking: true, minCjk: 4 }), true);
  assert.equal(shouldBargeIn({ text: '你好', speaking: true, minCjk: 4 }), false);
});
