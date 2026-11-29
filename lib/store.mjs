// 会话持久化：让下一节能从实际进度继续，教练可为下一节换设备及课程动作。
//
// 写盘走临时文件 + rename 的原子替换；所有读回结构都是纯 JSON，
// 追查时可以直接看到脚别、参照、动作阶段与缺样影响。
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { snapshot } from './session.mjs';
import { tallyCourse, planNextSession } from './course.mjs';

const FILE = 'session-state.json';

/**
 * 保存一节结束后的状态。
 * @param statePath 数据目录（不要放在资料目录里，资料有 SHA-256 原件核对）
 */
export async function saveSession(statePath, session, meta = {}) {
  await mkdir(statePath, { recursive: true });
  const tally = tallyCourse(session, session.course, session.axes, session.rules);
  const payload = {
    version: 1,
    savedAt: meta.savedAt ?? new Date().toISOString(),
    course: session.course,
    rules: session.rules,
    snapshot: snapshot(session),
    tally,
  };
  const target = join(statePath, FILE);
  const tmp = `${target}.tmp-${process.pid}`;
  await writeFile(tmp, JSON.stringify(payload, null, 2));
  await rename(tmp, target);
  return target;
}

export async function loadSession(statePath) {
  const raw = await readFile(join(statePath, FILE), 'utf8');
  return JSON.parse(raw);
}

/**
 * 生成下一节的初始资料（教练可换设备、换动作）。
 * 已确认次数按训练意图与姿态可比性决定沿用还是归零，审计留痕同步返回。
 */
export function continueSession(session, changes = {}) {
  return planNextSession(session, session.course, session.axes, changes);
}
