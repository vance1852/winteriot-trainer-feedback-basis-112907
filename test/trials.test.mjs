import test from 'node:test';
import assert from 'node:assert/strict';
import { CueStatus, windowState, inWindow, inQuiet, cueLimitReached } from '../lib/trials.mjs';

const trial = { span: [0, 6] };
const rules = { limitPerTrial: 1, manualQuiet: [[5, 7]] };

test('动作窗半开状态：起点在窗内、终点 tick 已关闭', () => {
  assert.equal(windowState(trial, -1), 'before');
  assert.equal(windowState(trial, 0), 'open');
  assert.equal(windowState(trial, 5), 'open');
  assert.equal(windowState(trial, 6), 'closed');
  assert.equal(inWindow(trial, 5), true);
  assert.equal(inWindow(trial, 6), false);
});

test('人工观察时段也是半开：[5,7) 含 5、6，不含 7', () => {
  assert.equal(inQuiet(4, rules), false);
  assert.equal(inQuiet(5, rules), true);
  assert.equal(inQuiet(6, rules), true);
  assert.equal(inQuiet(7, rules), false);
});

test('一个动作周期最多一条当前提示', () => {
  assert.equal(cueLimitReached({ cues: [] }, rules), false);
  assert.equal(cueLimitReached({ cues: [{}] }, rules), true);
});

test('提示状态枚举稳定，调用方依赖字符串值做分流', () => {
  assert.equal(CueStatus.WINDOW_CLOSED, 'window-closed');
  assert.equal(CueStatus.SINGLE_FOOT, 'blocked-single-foot');
  assert.equal(CueStatus.MANUAL_HANDOFF, 'manual-handoff');
});
