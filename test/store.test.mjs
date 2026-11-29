import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile as readFixture } from 'node:fs/promises';
import { ingestRecords } from '../lib/session.mjs';
import { saveSession, loadSession, continueSession } from '../lib/store.mjs';

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'ski-state-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function loadSessionFromFixtures() {
  const records = JSON.parse(await readFixture('fixtures/records.json', 'utf8'));
  return ingestRecords(records);
}

test('状态可原子落盘并原样读回，含熟练计数与动作窗快照', async () => {
  await withTempDir(async dir => {
    const session = await loadSessionFromFixtures();
    const target = await saveSession(dir, session);
    const loaded = await loadSession(dir);
    assert.equal(target, join(dir, 'session-state.json'));
    assert.equal(loaded.version, 1);
    assert.equal(loaded.tally.unlocked, true);
    assert.deepEqual(loaded.tally.earned, ['T1']);
    assert.equal(loaded.snapshot.trials.T2.startBasis, 'single-foot');
    assert.ok(loaded.snapshot.trials.T1.anomalies.some(a => a.code === 'late-backfill-record-only'));
  });
});

test('下一节换设备：读回状态后沿用确认数，审计可追查设备变更', async () => {
  await withTempDir(async dir => {
    const session = await loadSessionFromFixtures();
    await saveSession(dir, session);
    const plan = continueSession(session, { devices: { L: 'new-pad-L' } });
    assert.equal(plan.carryConfirmed, true);
    assert.equal(plan.nextCourse.priorConfirmed, 2);
    assert.ok(plan.audit.some(a => a.kind === 'device-swap'));
  });
});

test('下一节改课程动作：意图变化时确认数归零，进度不跨意图沿用', async () => {
  const session = await loadSessionFromFixtures();
  const plan = continueSession(session, { course: { intent: 'carving' } });
  assert.equal(plan.carryConfirmed, false);
  assert.equal(plan.nextCourse.priorConfirmed, 0);
});

test('落盘是纯 JSON 文件，教练可直接打开追查脚别/参照/缺样', async () => {
  await withTempDir(async dir => {
    const session = await loadSessionFromFixtures();
    await saveSession(dir, session);
    const raw = await readFile(join(dir, 'session-state.json'), 'utf8');
    const parsed = JSON.parse(raw);
    assert.equal(parsed.snapshot.trials.T2.missingFeet[0], 'R');
    assert.equal(parsed.snapshot.resets[0].stance, 's2');
  });
});
