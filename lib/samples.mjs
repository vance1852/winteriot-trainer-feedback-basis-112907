// 脚片样本层：覆盖窗、相容站姿/同一实际动作窗判定、双脚配对与压力差。
import { meanPressure } from './axes.mjs';

/** tick 半开区间 [start, end) 覆盖的整数 tick。 */
export function coveredTicks(span) {
  const [start, end] = span;
  if (end <= start) return [];
  return Array.from({ length: end - start }, (_, i) => start + i);
}

/** 两个覆盖窗共同覆盖的半开 tick 区间。 */
export function overlapTicks(a, b) {
  const start = Math.max(a.span[0], b.span[0]);
  const end = Math.min(a.span[1], b.span[1]);
  return coveredTicks([start, end]);
}

/**
 * 同一实际动作窗：同一 trial、同一站姿、同一动作短码，且时间覆盖确实相交。
 * 短码相同但 trial 不同（换边后旧脚片回传前一套动作）不算同窗。
 */
export function sameActionWindow(a, b) {
  return (
    a.trial === b.trial &&
    a.stance === b.stance &&
    a.marker === b.marker &&
    overlapTicks(a, b).length > 0
  );
}

/**
 * 两脚压力差是否可比较：相容站姿与同一实际动作窗，
 * 且重叠 tick 数达到规则要求的 pairMinTicks。
 */
export function paiable(left, right, rules) {
  if (!left || !right) return false;
  const min = rules?.pairMinTicks ?? 1;
  return sameActionWindow(left, right) && overlapTicks(left, right).length >= min;
}

/** 在对脚样本集合中找重叠最长且满足配对门槛的样本，找不到返回 null。 */
export function bestPairFor(sample, others, rules) {
  let best = null;
  let bestOverlap = 0;
  for (const other of others) {
    if (!sameActionWindow(sample, other)) continue;
    const n = overlapTicks(sample, other).length;
    if (n > bestOverlap) {
      best = other;
      bestOverlap = n;
    }
  }
  return best && bestOverlap >= (rules?.pairMinTicks ?? 1) ? best : null;
}

/** 当前仍缺样的脚别（一脚丢样时调用方据此保留进度但禁用双脚提示）。 */
export function missingFeet(feet) {
  return ['L', 'R'].filter(foot => !(feet[foot] && feet[foot].length > 0));
}

/**
 * 单脚是否足以确认动作已开始：短码属于该 trial，且覆盖窗与允许时长相交。
 * 用于一脚丢样时保留进度。
 */
export function confirmsStart(sample, trial) {
  if (!sample || sample.marker !== trial.marker) return false;
  return overlapTicks(sample, { span: trial.span }).length > 0;
}

/**
 * 两脚有效压力差（带符号）：各自按站姿零点折算取均值，
 * 山侧样本减谷侧样本；正数表示山侧加压。
 */
export function pressureDiff(mountainSample, valleySample, axes, stance) {
  return (
    meanPressure(mountainSample, axes, stance) -
    meanPressure(valleySample, axes, stance)
  );
}

/** 反馈条件 band 按绝对值判定（[min, max] 闭区间）。 */
export function insideBand(diff, band) {
  const abs = Math.abs(diff);
  return abs >= band[0] && abs <= band[1];
}
