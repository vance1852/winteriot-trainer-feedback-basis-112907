// 反馈决策层：提示在什么条件下能显示，以及恢复后如何分流。
import { inWindow, inQuiet, cueLimitReached, CueStatus } from './trials.mjs';
import { missingFeet, bestPairFor, insideBand } from './samples.mjs';
import { mountainFoot, valleyFoot, meanPressure } from './axes.mjs';

/**
 * 评估在某个动作窗内是否可以给出新的“需要双脚力度”的纠正提示。
 * 顺序即优先级，返回的 status 也是教练追查缺样影响的依据。
 *
 * @returns {{status:string, reason:string, pair?:object}}
 */
export function decideForceCue(trialState, trial, rules, tick) {
  if (cueLimitReached(trialState, rules)) {
    return { status: CueStatus.LIMIT_REACHED, reason: '一个动作周期最多一条当前提示' };
  }
  if (!inWindow(trial, tick)) {
    return { status: CueStatus.WINDOW_CLOSED, reason: '动作窗已越过，旧提示不得再弹' };
  }
  if (inQuiet(tick, rules)) {
    return { status: CueStatus.SUPPRESSED_QUIET, reason: '教练人工观察时段' };
  }

  const missing = missingFeet(trialState.feet);
  if (missing.length > 0) {
    return {
      status: CueStatus.SINGLE_FOOT,
      reason: `缺样脚别 ${missing.join('/')}：保留进度但禁止双脚力度纠正`,
      missing,
    };
  }

  const [left] = trialState.feet.L;
  const rightPartner = bestPairFor(left, trialState.feet.R, rules);
  if (!rightPartner) {
    return { status: CueStatus.NO_COMPARABLE_PAIR, reason: '站姿/动作窗/重叠不足，压力差不可比' };
  }
  return { status: null, reason: '可比较，进入反馈条件判定', pair: { L: left, R: rightPartner } };
}

/**
 * 恢复后的三向分流（反馈终端显示后掉线，姿态台随后补发实际重置与原始压力片）：
 *   - shown：已显示的提示，只登记，绝不重弹；
 *   - manual：需要教练人工继续接手的动作；
 *   - newCue：窗口仍有效、满足条件才可以尝试的新提示。
 */
export function classifyRecovery(session, rules, axes, course) {
  const shown = [];
  const manual = [];
  const newCue = [];
  const backfilled = [];

  for (const [trialId, trial] of Object.entries(session.plan)) {
    const state = session.trials[trialId];

    for (const cue of state.cues) {
      if (cue.status === CueStatus.SHOWN) {
        shown.push({
          trialId,
          cue: cue.cue,
          shownAt: cue.shownAt,
          offeredAt: cue.offeredAt,
          lateEvidence: cue.lateEvidence ?? false,
        });
      }
      if (cue.status === CueStatus.MANUAL_HANDOFF) {
        manual.push({ trialId, cue: cue.cue, offeredAt: cue.offeredAt });
      }
    }

    for (const sample of state.allSamples) {
      if (sample.arrivalTick >= trial.span[1]) {
        backfilled.push({
          trialId,
          device: sample.device,
          span: sample.span,
          arrivalTick: sample.arrivalTick,
          recordedOnly: true,
        });
      }
    }

    const decision = decideForceCue(state, trial, rules, session.nowTick);
    if (decision.status === null && state.pair) {
      const mountain = mountainFoot(axes, trial.stance, course.mountainSide);
      const valley = valleyFoot(axes, trial.stance, course.mountainSide);
      const ms = state.feet[mountain][0];
      const vs = state.feet[valley][0];
      const diff = meanPressure(ms, axes, trial.stance) - meanPressure(vs, axes, trial.stance);
      newCue.push({
        trialId,
        eligible: true,
        diff,
        outsideBand: !insideBand(diff, trial.band),
      });
    } else if (decision.status && decision.status !== CueStatus.LIMIT_REACHED) {
      newCue.push({ trialId, eligible: false, status: decision.status, reason: decision.reason });
    }
  }

  return { shown, manual, newCue, backfilled };
}
