import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readInput } from '../input.mjs';
import { createSession, ingestEvent, snapshot } from '../lib/session.mjs';
import { startRelay, readSession } from '../lib/wire.mjs';
import { classifyRecovery } from '../lib/feedback.mjs';
import { tallyCourse } from '../lib/course.mjs';
import { saveSession, loadSession } from '../lib/store.mjs';
import { once } from 'node:events';

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'ski-integration-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('端到端：回环报文 + 文件合并幂等，反馈分流与持久化一致', async () => {
  const { records } = await readInput();
  const wireSessions = JSON.parse(await readFile('fixtures/wire.json', 'utf8'));

  const server = await startRelay(wireSessions);
  let session;
  try {
    const { port } = server.address();
    session = createSession(records);
    for (let i = 0; i < wireSessions.length; i += 1) {
      const { envelopes } = await readSession(port);
      for (const envelope of envelopes) ingestEvent(session, envelope);
    }
  } finally {
    server.close();
    await once(server, 'close');
  }

  // 回环 7 个事件先到；文件里 7 个事件全部重复，1 个 offer 为新增，合并后仍幂等
  const before = session.order.length;
  assert.equal(before, 7);
  for (const record of records.events) ingestEvent(session, record);
  for (const offer of records.offers) ingestEvent(session, offer);
  assert.equal(session.order.length, 8, '重复指纹不得二次计入，仅新增 offer');

  const snap = snapshot(session);
  assert.equal(snap.ingestedCount, 8);

  const recovery = classifyRecovery(session, session.rules, session.axes, session.course);
  assert.equal(recovery.shown.length, 1);
  assert.equal(recovery.manual.length, 1);
  assert.equal(recovery.backfilled.length, 1);

  const tally = tallyCourse(session, session.course, session.axes, session.rules);
  assert.equal(tally.unlocked, true);

  await withTempDir(async dir => {
    await saveSession(dir, session);
    const loaded = await loadSession(dir);
    assert.deepEqual(loaded.tally.earned, tally.earned);
    assert.equal(loaded.snapshot.trials.T1.cues[0].status, 'shown');
    assert.equal(loaded.snapshot.trials.T2.cues[0].status, 'manual-handoff');
  });
});

test('资料目录参数化：迁移后的副本同样可驱动完整归约', async () => {
  const src = await mkdtemp(join(tmpdir(), 'ski-input-copy-'));
  try {
    const { cp } = await import('node:fs/promises');
    await cp('fixtures', src, { recursive: true });
    const { records } = await readInput(src);
    const session = createSession(records);
    for (const record of records.events) ingestEvent(session, record);
    for (const offer of records.offers ?? []) ingestEvent(session, offer);
    assert.equal(snapshot(session).ingestedCount, 8);
  } finally {
    await rm(src, { recursive: true, force: true });
  }
});
