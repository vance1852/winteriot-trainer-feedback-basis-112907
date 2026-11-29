import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ingestRecords, createSession, ingestEvent } from '../lib/session.mjs';
import { tallyCourse, isReversed, planNextSession } from '../lib/course.mjs';
import { CueStatus } from '../lib/trials.mjs';

async function loadRecords() {
  return JSON.parse(await readFile('fixtures/records.json', 'utf8'));
}

test('T1 正向、T2 反向：方向相反即识别为 reversed', async () => {
  const records = await loadRecords();
  const session = ingestRecords(records);
  assert.equal(isReversed(session.plan, 'T1'), false);
  assert.equal(isReversed(session.plan, 'T2'), true);
});

test('山侧加压计数：T1 补回后成立，越过 2 次门槛解锁；band 越界不清零', async () => {
  const session = ingestRecords(await loadRecords());
  const tally = tallyCourse(session, session.course, session.axes, session.rules);
  assert.deepEqual(tally.earned, ['T1']);
  assert.equal(tally.count, 2);
  assert.equal(tally.unlocked, true);
  const t1 = tally.decisions.find(d => d.trialId === 'T1');
  assert.equal(t1.pair.diff, 4);
  assert.equal(t1.pair.outsideBand, true, 'band 越界只作反馈条件，不否决熟练次数');
});

test('翻转后的同侧脚动作反义且单脚缺样：T2 不能提前解锁', async () => {
  const session = ingestRecords(await loadRecords());
  const tally = tallyCourse(session, session.course, session.axes, session.rules);
  const t2 = tally.rejected.find(r => r.trialId === 'T2');
  assert.ok(t2.reasons.includes('reversed-posture-not-comparable'));
  assert.ok(t2.reasons.includes('missing-R-sample'));
  assert.equal(t2.reversed, true);
});

test('单脚保留进度但需要双脚力度的动作不计熟练次数', async () => {
  const records = await loadRecords();
  const session = createSession(records);
  // 只喂 T2 的 L 脚，R 全程缺样
  ingestEvent(session, records.events.find(e => e.trial === 'T2' && e.device === 'L'));
  const tally = tallyCourse(session, session.course, session.axes, session.rules);
  assert.ok(!tally.earned.includes('T2'));
});

test('下一节同意图同姿态：换设备不清零，已确认次数沿用', async () => {
  const session = ingestRecords(await loadRecords());
  const plan = planNextSession(session, session.course, session.axes, {
    devices: { L: 'pad-L2', R: 'pad-R2' },
  });
  assert.equal(plan.carryConfirmed, true);
  assert.equal(plan.carriedCount, 2);
  assert.deepEqual(plan.audit[0], { kind: 'device-swap', devices: { L: 'pad-L2', R: 'pad-R2' }, keptCount: true });
  assert.equal(plan.nextCourse.priorConfirmed, 2);
});

test('下一节改训练意图：旧确认数归零并留 intent-reset 审计', async () => {
  const session = ingestRecords(await loadRecords());
  const plan = planNextSession(session, session.course, session.axes, {
    course: { intent: 'edge-control' },
  });
  assert.equal(plan.carryConfirmed, false);
  assert.equal(plan.nextCourse.priorConfirmed, 0);
  assert.ok(plan.audit.some(a => a.kind === 'intent-reset'));
});

test('下一节参照翻转：姿态不可比，旧确认数归零', async () => {
  const session = ingestRecords(await loadRecords());
  // 翻转正向站姿 s1 的山/谷映射（T1 是正向 trial）
  const flippedAxes = {
    s1: { left: 'slope-east', right: 'slope-west', zero: 2 },
    s2: session.axes.s2,
  };
  const plan = planNextSession(session, session.course, session.axes, { axes: flippedAxes });
  assert.equal(plan.carryConfirmed, false);
  assert.ok(plan.audit.some(a => a.kind === 'posture-reset'));
});

test('手动状态机保护：manual-handoff 与 shown 是不同终态', () => {
  assert.notEqual(CueStatus.MANUAL_HANDOFF, CueStatus.SHOWN);
});
