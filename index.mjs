// 本地联调入口（Node.js 标准库，无第三方依赖）。
//
// 流程：
//   1. readInput 核对 SHA-256 后读出规程与合成记录；
//   2. 在回环地址重放 fixtures/wire.json 的两次 TCP 连接，帧化为信封；
//   3. 信封与 records.json 事件合并，靠事件指纹幂等去重后归约；
//   4. 输出动作窗快照、恢复分流、山侧加压熟练计数与下一节接续方案；
//   5. 原子落盘到 data/，下一节能从实际进度继续。
//
// 用法：
//   node index.mjs [资料目录] [状态目录]
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { readInput } from './input.mjs';
import { startRelay, readSession, createFramer } from './lib/wire.mjs';
import { createSession, ingestRecords, ingestEvent, snapshot } from './lib/session.mjs';
import { classifyRecovery } from './lib/feedback.mjs';
import { tallyCourse, planNextSession } from './lib/course.mjs';
import { saveSession } from './lib/store.mjs';

async function collectWireEnvelopes() {
  const sessions = JSON.parse(await readFile('fixtures/wire.json', 'utf8'));
  const server = await startRelay(sessions);
  try {
    const { port } = server.address();
    const collected = [];
    // 每个会话重连一次，模拟反馈终端掉线后的回传。
    for (let i = 0; i < sessions.length; i += 1) {
      const { envelopes, pendingBytes } = await readSession(port);
      assertFramerDrained(pendingBytes);
      collected.push(...envelopes);
    }
    return collected;
  } finally {
    server.close();
    await once(server, 'close');
  }
}

function assertFramerDrained(pending) {
  if (pending !== 0) throw new Error(`帧缓冲残留 ${pending} 字节：分片未以完整换行结束`);
}

function mergeIntoSession(session, wireEnvelopes, records) {
  const report = { wire: 0, wireDuplicate: 0, file: 0, fileDuplicate: 0 };
  for (const envelope of wireEnvelopes) {
    report[ingestEvent(session, envelope) ? 'wire' : 'wireDuplicate'] += 1;
  }
  for (const record of records.events) {
    report[ingestEvent(session, record) ? 'file' : 'fileDuplicate'] += 1;
  }
  for (const offer of records.offers ?? []) {
    report[ingestEvent(session, offer) ? 'file' : 'fileDuplicate'] += 1;
  }
  return report;
}

async function main() {
  const folder = process.argv[2] ?? 'fixtures';
  const statePath = resolve(process.argv[3] ?? 'data');
  const { records } = await readInput(folder);

  // 基准归约：仅资料文件。
  const fileSession = ingestRecords(records);

  // 联调归约：先建空会话，回环报文先到（模拟实时连接），文件记录随后补入，
  // 靠事件指纹保证重复的回传/补回只计一次。
  const wireEnvelopes = await collectWireEnvelopes();
  const merged = createSession(records);
  const mergeReport = mergeIntoSession(merged, wireEnvelopes, records);

  const recovery = classifyRecovery(merged, merged.rules, merged.axes, merged.course);
  const tally = tallyCourse(merged, merged.course, merged.axes, merged.rules);
  const nextSession = planNextSession(merged, merged.course, merged.axes);
  const savedTo = await saveSession(statePath, merged);

  const output = {
    framing: {
      wireEnvelopes: wireEnvelopes.length,
      mergeReport,
      idempotent: fingerprintSetsEqual(fileSession, merged),
    },
    trials: snapshot(merged).trials,
    recovery,
    course: tally,
    nextSession,
    savedTo,
  };
  console.log(JSON.stringify(output, null, 2));
}

function fingerprintSetsEqual(a, b) {
  const setA = new Set(a.order.map(e => e.fp));
  const setB = new Set(b.order.map(e => e.fp));
  if (setA.size !== setB.size) return false;
  for (const fp of setA) if (!setB.has(fp)) return false;
  return true;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(err => {
    console.error(err);
    process.exitCode = 1;
  });
}

export { collectWireEnvelopes, mergeIntoSession, createFramer };
