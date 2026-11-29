import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  createSession,
  ingestEvent,
  ingestRecords,
  snapshot,
  fingerprint,
  arrivalTickOf,
} from '../lib/session.mjs';
import { CueStatus } from '../lib/trials.mjs';

async function loadRecords() {
  return JSON.parse(await readFile('fixtures/records.json', 'utf8'));
}

test('fixtures 全量归约：T1 双脚配对由迟到补回凑齐，T2 保持单脚进度', async () => {
  const session = ingestRecords(await loadRecords());
  const snap = snapshot(session);

  const t1 = snap.trials.T1;
  assert.equal(t1.started, true);
  assert.equal(t1.startBasis, 'pair');
  assert.deepEqual(t1.missingFeet, []);
  assert.equal(t1.sampleCount.backfilled, 1);
  assert.ok(t1.pair, '补回 R 样本后应形成可比较对');
  assert.equal(t1.pair.backfilled, true);

  const t2 = snap.trials.T2;
  assert.equal(t2.started, true);
  assert.equal(t2.startBasis, 'single-foot');
  assert.deepEqual(t2.missingFeet, ['R']);
  assert.equal(t2.pair, null);
  assert.equal(t2.resetSeen, 6);
});

test('越过动作窗到达的回传只登记，不再弹提示，并留下 record-only 痕迹', async () => {
  const session = ingestRecords(await loadRecords());
  const t1 = snapshot(session).trials.T1;
  assert.ok(t1.anomalies.some(a => a.code === 'late-backfill-record-only'));
  const cue = t1.cues.find(c => c.cue === 'C1');
  assert.equal(cue.status, CueStatus.SHOWN);
  assert.equal(cue.lateEvidence, true, '实显证据在窗关闭后到达也要标记迟到');
});

test('实显与提议配对，恢复时不会把已显示提示当成新提示', async () => {
  const session = ingestRecords(await loadRecords());
  const cues = snapshot(session).trials.T1.cues;
  const shown = cues.filter(c => c.status === CueStatus.SHOWN);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].shownAt, 5);
  assert.equal(shown[0].evidenceTick ?? shown[0].shownAt, 5);
});

test('教学台转人工：coach-confirm 在窗口内转为 manual-handoff', async () => {
  const session = ingestRecords(await loadRecords());
  const cue = snapshot(session).trials.T2.cues.find(c => c.kind === 'coach-confirm');
  assert.equal(cue.status, CueStatus.MANUAL_HANDOFF);
});

test('指纹去重：同一信封从回环和文件各来一次只计一次', async () => {
  const records = await loadRecords();
  const session = createSession(records);
  const first = ingestEvent(session, records.events[0]);
  const second = ingestEvent(session, records.events[0]);
  assert.equal(first, true);
  assert.equal(second, false);
  assert.equal(session.order.length, 1);
});

test('换边后旧脚片带前一套短码回传：短码与 trial 声明不符时拒收并留痕', async () => {
  const records = await loadRecords();
  const session = createSession(records);
  const stale = {
    device: 'R',
    kind: 'sample',
    trial: 'T2',
    stance: 's2',
    marker: 99, // T2 声明的 marker 是 3
    span: [7, 10],
    value: [1, 2],
  };
  ingestEvent(session, stale);
  const t2 = snapshot(session).trials.T2;
  assert.ok(t2.anomalies.some(a => a.code === 'marker-reuse-different-trial'));
  assert.equal(t2.sampleCount.R, 0);
});

test('站姿与 trial 声明不一致同样拒收，避免跨站姿直接比压力差', async () => {
  const records = await loadRecords();
  const session = createSession(records);
  ingestEvent(session, {
    device: 'L',
    kind: 'sample',
    trial: 'T1',
    stance: 's2',
    marker: 3,
    span: [2, 5],
    value: [5, 6],
  });
  const t1 = snapshot(session).trials.T1;
  assert.ok(t1.anomalies.some(a => a.code === 'stance-mismatch'));
  assert.equal(t1.sampleCount.L, 0);
});

test('迟到样本的到达 tick 取 received；未标注的按覆盖窗结束', () => {
  assert.equal(arrivalTickOf({ kind: 'sample', span: [3, 5], received: 9 }), 9);
  assert.equal(arrivalTickOf({ kind: 'sample', span: [3, 5] }), 5);
  assert.equal(arrivalTickOf({ kind: 'shown', at: 5, received: 8 }), 8);
  assert.equal(arrivalTickOf({ kind: 'reset', at: 6 }), 6);
});

test('同物理事件的两种封装产生同一指纹', () => {
  const record = { device: 'L', kind: 'sample', trial: 'T1', stance: 's1', marker: 3, span: [2, 5], value: [5, 6] };
  assert.equal(fingerprint(record), fingerprint({ channel: 'events', session: 'L', record }));
});

test('窗口外的 coach-confirm 判为 window-closed，不制造人工接手假象', async () => {
  const records = await loadRecords();
  const session = createSession(records);
  ingestEvent(session, { kind: 'coach-confirm', trial: 'T1', at: 99 });
  const cue = snapshot(session).trials.T1.cues[0];
  assert.equal(cue.status, CueStatus.WINDOW_CLOSED);
});
