// 课程层：按“山侧加压”累计熟练次数，并决定下一节能否继续/解锁。
//
// 关键约束：
//   - 翻转后的同侧脚动作可能恰好反义，反向练习不能提前解锁；
//   - 反向练习能否沿用已确认动作，取决于训练意图与姿态是否可比；
//   - 单脚可保留进度，但需要双脚力度的动作不能算成熟练次数。
import { mountainFoot, valleyFoot, postureComparable } from './axes.mjs';
import { paiable, pressureDiff, insideBand } from './samples.mjs';

/** 反向 trial：direction 与正向（取最早开始的 trial）相反。 */
export function isReversed(trials, trialId) {
  const ids = Object.keys(trials);
  if (ids.length === 0) return false;
  const forward = ids
    .map(id => trials[id])
    .sort((a, b) => a.span[0] - b.span[0])[0];
  return trials[trialId].direction !== forward.direction;
}

/**
 * 判定一个 trial 是否可计入山侧加压熟练次数。
 * 不能计入时返回 { eligible:false, reasons:[...] }，便于教练从反馈追查。
 */
export function evaluateTrial(trialId, trial, session, course, axes, rules) {
  const reasons = [];
  const state = session.trials[trialId];
  const reversed = isReversed(session.plan, trialId);

  if (reversed) {
    const forwardId = Object.keys(session.plan)
      .map(id => ({ id, t: session.plan[id] }))
      .sort((a, b) => a.t.span[0] - b.t.span[0])[0].id;
    const comparable = postureComparable(
      axes,
      trial.stance,
      session.plan[forwardId].stance,
    );
    if (!comparable) {
      reasons.push('reversed-posture-not-comparable');
    }
    if (course.intent !== 'mountain-loading') {
      reasons.push('reversed-intent-mismatch');
    }
  }

  const mountain = mountainFoot(axes, trial.stance, course.mountainSide);
  const valley = valleyFoot(axes, trial.stance, course.mountainSide);
  if (!mountain || !valley) {
    reasons.push('mountain-side-not-mapped');
  }

  const mSamples = state?.feet?.[mountain] ?? [];
  const vSamples = state?.feet?.[valley] ?? [];
  let pair = null;
  if (mountain && valley) {
    for (const ms of mSamples) {
      const vs = vSamples.find(candidate => paiable(ms, candidate, rules));
      if (vs) {
        pair = { mountainSample: ms, valleySample: vs };
        break;
      }
    }
  }

  if (!pair) {
    const missing = state ? ['L', 'R'].filter(f => state.feet[f].length === 0) : ['L', 'R'];
    if (missing.length > 0) {
      reasons.push(`missing-${missing.join('')}-sample`);
    } else {
      reasons.push('no-comparable-pair');
    }
  } else {
    const diff = pressureDiff(
      pair.mountainSample,
      pair.valleySample,
      axes,
      trial.stance,
    );
    // 熟练次数按“山侧加压”累计：山侧净压力为正即成立。
    if (diff <= 0) {
      reasons.push('mountain-side-not-loaded');
    }
    // band 是反馈条件不是计数门槛：越界只提示纠正，不抹掉已成立的熟练次数。
    pair.diff = diff;
    pair.outsideBand = !insideBand(diff, trial.band);
  }

  return {
    trialId,
    reversed,
    eligible: reasons.length === 0,
    reasons,
    pair,
    mountain,
    valley,
  };
}

/**
 * 汇总整节的熟练次数：上一节已确认数 + 本节可计入的 trial。
 * 每个 trial 最多贡献一次，反向且姿态不可比的 trial 被排除。
 */
export function tallyCourse(session, course, axes, rules) {
  const decisions = Object.keys(session.plan)
    .sort((a, b) => session.plan[a].span[0] - session.plan[b].span[0])
    .map(id => evaluateTrial(id, session.plan[id], session, course, axes, rules));

  const earned = decisions
    .filter(d => d.eligible)
    .map(d => d.trialId);
  const rejected = decisions
    .filter(d => !d.eligible)
    .map(d => ({ trialId: d.trialId, reasons: d.reasons, reversed: d.reversed }));

  const count = course.priorConfirmed + earned.length;
  return {
    priorConfirmed: course.priorConfirmed,
    earned,
    rejected,
    count,
    requiresToAdvance: course.requiresToAdvance,
    unlocked: count >= course.requiresToAdvance,
    decisions,
  };
}

/**
 * 规划下一节：教练可以换设备、换课程动作。
 * 旧的已确认次数只有在训练意图相同且姿态可比时才能沿用，否则归零并留痕。
 */
export function planNextSession(session, course, axes, changes = {}) {
  const nextCourse = { ...course, ...changes.course };
  const nextAxes = changes.axes ?? axes;
  const plan = session.plan;
  const forwardId = Object.keys(plan)
    .map(id => ({ id, t: plan[id] }))
    .sort((a, b) => a.t.span[0] - b.t.span[0])[0].id;

  const deviceChanges = changes.devices ?? null;
  const intentSame = nextCourse.intent === course.intent;
  // 跨节沿用只看正向站姿在新参照里是否保留同一山/谷映射：
  // 反向练习本身不产生确认数，其翻转姿态不能反过来否决下一节沿用。
  const forwardStance = plan[forwardId].stance;
  const oldAxis = axes[forwardStance];
  const newAxis = nextAxes[forwardStance];
  const postureSame = Boolean(
    newAxis && newAxis.left === oldAxis.left && newAxis.right === oldAxis.right,
  );
  // 换脚片/训练垫是设备维护，不影响训练意图与姿态，因此不清零；
  // 只有意图变更或参照翻转才让旧的已确认次数失去可比性。
  const carry = intentSame && postureSame;
  const audit = [];
  if (deviceChanges) audit.push({ kind: 'device-swap', devices: deviceChanges, keptCount: carry });
  if (!intentSame) audit.push({ kind: 'intent-reset', from: course.intent, to: nextCourse.intent });
  if (!postureSame) audit.push({ kind: 'posture-reset' });

  const tally = tallyCourse(session, course, axes, session.rules);
  return {
    nextCourse: {
      ...nextCourse,
      priorConfirmed: carry ? tally.count : 0,
    },
    carryConfirmed: carry,
    carriedCount: carry ? tally.count : 0,
    unlocked: tally.unlocked,
    audit,
  };
}
