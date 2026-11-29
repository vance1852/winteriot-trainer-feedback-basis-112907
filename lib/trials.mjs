// 动作窗与提示台账的状态常量。tick 一律半开：[start, end)。

export const CueStatus = Object.freeze({
  /** 教学台已提议，尚未拿到实显证据 */
  OFFERED: 'offered',
  /** 已有实显证据（无论证据是否迟到） */
  SHOWN: 'shown',
  /** 落在教练人工观察时段，自动提示被抑制 */
  SUPPRESSED_QUIET: 'suppressed-quiet',
  /** 动作窗已越过，旧提示不得再弹 */
  WINDOW_CLOSED: 'window-closed',
  /** 单脚有效，禁止需要双脚力度的纠正提示 */
  SINGLE_FOOT: 'blocked-single-foot',
  /** 两脚都在但不满足相容站姿/同窗/最少重叠，压力差不可比 */
  NO_COMPARABLE_PAIR: 'no-comparable-pair',
  /** 一个动作周期的提示条数已达上限 */
  LIMIT_REACHED: 'limit-reached',
  /** 教学台转人工，需要教练观察接手 */
  MANUAL_HANDOFF: 'manual-handoff',
});

/** 动作窗在某 tick 的状态：未开始 / 进行中 / 已越过。 */
export function windowState(trial, tick) {
  const [start, end] = trial.span;
  if (tick < start) return 'before';
  if (tick >= end) return 'closed';
  return 'open';
}

export function inWindow(trial, tick) {
  return windowState(trial, tick) === 'open';
}

/** 一个动作周期最多一条当前提示。 */
export function cueLimitReached(trialState, rules) {
  return (trialState.cues ?? []).length >= (rules?.limitPerTrial ?? 1);
}

/** tick 是否落在教练人工观察时段（半开区间，连续提示也要留白）。 */
export function inQuiet(tick, rules) {
  return (rules?.manualQuiet ?? []).some(([start, end]) => tick >= start && tick < end);
}
