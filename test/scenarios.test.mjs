// 场景测试：用合成事件流重放题面中的关键教学时刻，验证反馈时序。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession, ingestEvent } from '../lib/session.mjs';
import { decideForceCue } from '../lib/feedback.mjs';
import { CueStatus } from '../lib/trials.mjs';

function baseRules() {
  return { pairMinTicks: 2, manualQuiet: [[5, 7]], limitPerTrial: 1 };
}

function baseRecords() {
  return {
    trials: {
      T1: { marker: 3, direction: 'down', span: [0, 12], stance: 's1', band: [1, 3] },
    },
    axes: { s1: { left: 'slope-west', right: 'slope-east', zero: 2 } },
    rules: baseRules(),
    course: { mountainSide: 'slope-west', requiresToAdvance: 2, intent: 'mountain-loading', priorConfirmed: 0 },
    events: [],
    offers: [],
  };
}

const L = (span, value) => ({
  device: 'L', kind: 'sample', trial: 'T1', stance: 's1', marker: 3, span, value,
});
const R = (span, value) => ({
  device: 'R', kind: 'sample', trial: 'T1', stance: 's1', marker: 3, span, value,
});

test('场景：窗内双脚配对成立且在静默时段外，允许给出纠正提示', () => {
  const records = baseRecords();
  const session = createSession(records);
  ingestEvent(session, L([2, 5], [5, 6]));
  ingestEvent(session, R([3, 5], [1, 2]));
  const decision = decideForceCue(session.trials.T1, records.trials.T1, records.rules, 4);
  assert.equal(decision.status, null);
  assert.deepEqual(Object.keys(decision.pair).sort(), ['L', 'R']);
});

test('场景：同样配对但落在人工观察时段，提示被抑制且记录原因', () => {
  const records = baseRecords();
  const session = createSession(records);
  ingestEvent(session, L([2, 5], [5, 6]));
  ingestEvent(session, R([3, 5], [1, 2]));
  const decision = decideForceCue(session.trials.T1, records.trials.T1, records.rules, 5);
  assert.equal(decision.status, CueStatus.SUPPRESSED_QUIET);
});

test('场景：动作窗关闭后即使配对完整也不再弹提示', () => {
  const records = baseRecords();
  const session = createSession(records);
  ingestEvent(session, L([2, 5], [5, 6]));
  ingestEvent(session, { ...R([3, 5], [1, 2]), received: 13 }); // 窗 [0,12) 关闭后补回
  const decision = decideForceCue(session.trials.T1, records.trials.T1, records.rules, 13);
  assert.equal(decision.status, CueStatus.WINDOW_CLOSED);
  // 但补回样本仍完善记录并形成配对
  assert.ok(session.trials.T1.pair);
  assert.equal(session.trials.T1.pair.R.late, true);
});

test('场景：连续提示受每周期一条上限约束，第二条被拦截', () => {
  const records = baseRecords();
  const session = createSession(records);
  ingestEvent(session, L([2, 5], [5, 6]));
  ingestEvent(session, R([3, 5], [1, 2]));
  session.trials.T1.cues.push({ cue: 'C1', status: CueStatus.SHOWN });
  const decision = decideForceCue(session.trials.T1, records.trials.T1, records.rules, 4);
  assert.equal(decision.status, CueStatus.LIMIT_REACHED);
});

test('场景：一脚全程缺样，单脚确认动作开始但拿不到任何双脚力度提示', () => {
  const records = baseRecords();
  const session = createSession(records);
  ingestEvent(session, L([2, 5], [5, 6]));
  assert.equal(session.trials.T1.started, true);
  assert.equal(session.trials.T1.startBasis, 'single-foot');
  const decision = decideForceCue(session.trials.T1, records.trials.T1, records.rules, 4);
  assert.equal(decision.status, CueStatus.SINGLE_FOOT);
  assert.deepEqual(decision.missing, ['R']);
});
