import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createSession, ingestEvent, ingestRecords } from '../lib/session.mjs';
import { decideForceCue, classifyRecovery } from '../lib/feedback.mjs';
import { CueStatus } from '../lib/trials.mjs';

async function loadRecords() {
  return JSON.parse(await readFile('fixtures/records.json', 'utf8'));
}

function trialStateOf(session, id) {
  return session.trials[id];
}

test('提示优先级：条数上限 > 动作窗关闭 > 人工观察时段 > 单脚缺样 > 不可比', async () => {
  const records = await loadRecords();
  const base = createSession(records);
  const t1 = records.trials.T1;
  const rules = records.rules;

  // 空状态、窗内、非静默：此时双脚都缺样
  assert.equal(
    decideForceCue(trialStateOf(base, 'T1'), t1, rules, 2).status,
    CueStatus.SINGLE_FOOT,
  );

  // 人工观察时段优先于缺样判定
  assert.equal(
    decideForceCue(trialStateOf(base, 'T1'), t1, rules, 5).status,
    CueStatus.SUPPRESSED_QUIET,
  );

  // 动作窗关闭优先于静默
  assert.equal(
    decideForceCue(trialStateOf(base, 'T1'), t1, rules, 9).status,
    CueStatus.WINDOW_CLOSED,
  );

  // 条数上限优先级最高
  const limited = createSession(records);
  limited.trials.T1.cues.push({ cue: 'X' });
  assert.equal(
    decideForceCue(trialStateOf(limited, 'T1'), t1, rules, 2).status,
    CueStatus.LIMIT_REACHED,
  );
});

test('双脚同窗但重叠不足：判 no-comparable-pair，不允许比较压力差', async () => {
  const records = await loadRecords();
  const session = createSession(records);
  ingestEvent(session, {
    device: 'L', kind: 'sample', trial: 'T1', stance: 's1', marker: 3,
    span: [2, 5], value: [5, 6],
  });
  ingestEvent(session, {
    device: 'R', kind: 'sample', trial: 'T1', stance: 's1', marker: 3,
    span: [2, 3], value: [1, 2], // 只重叠 1 tick，低于 pairMinTicks=2
  });
  const decision = decideForceCue(trialStateOf(session, 'T1'), records.trials.T1, records.rules, 4);
  assert.equal(decision.status, CueStatus.NO_COMPARABLE_PAIR);
});

test('配对成立后 decideForceCue 放行，交由 band 反馈条件判定', async () => {
  const records = await loadRecords();
  const session = createSession(records);
  ingestEvent(session, {
    device: 'L', kind: 'sample', trial: 'T1', stance: 's1', marker: 3,
    span: [2, 5], value: [5, 6],
  });
  ingestEvent(session, {
    device: 'R', kind: 'sample', trial: 'T1', stance: 's1', marker: 3,
    span: [3, 5], value: [1, 2],
  });
  const decision = decideForceCue(trialStateOf(session, 'T1'), records.trials.T1, records.rules, 4);
  assert.equal(decision.status, null);
  assert.ok(decision.pair);
});

test('恢复分流：已显示 / 人工接手 / 补回只登记 三向不混淆', async () => {
  const session = ingestRecords(await loadRecords());
  const recovery = classifyRecovery(session, session.rules, session.axes, session.course);

  assert.deepEqual(recovery.shown.map(s => s.cue), ['C1']);
  assert.equal(recovery.shown[0].lateEvidence, true);

  assert.deepEqual(recovery.manual.map(m => m.trialId), ['T2']);

  assert.equal(recovery.backfilled.length, 1);
  assert.equal(recovery.backfilled[0].device, 'R');
  assert.equal(recovery.backfilled[0].recordedOnly, true);

  // 没有任何窗口仍然开放且满足全部条件的新提示可发
  assert.ok(recovery.newCue.every(c => c.eligible === false));
});

test('恢复时已显示的提示不会重新出现在可尝试新提示里', async () => {
  const session = ingestRecords(await loadRecords());
  const recovery = classifyRecovery(session, session.rules, session.axes, session.course);
  assert.ok(!recovery.newCue.some(c => c.cue === 'C1'));
});
