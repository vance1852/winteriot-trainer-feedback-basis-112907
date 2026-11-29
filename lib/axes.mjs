// 姿态参照层。
//
// 方向有两套语言，严禁直接比较：
//   - 教学台上的“左/右”来自面向雪道的训练方向（雪坡方向 slope-*）；
//   - 脚片上的“左/右”是佩戴者脚别（L/R）。
// 同一脚别在不同站姿下可能对应相反的雪坡方向（s1 与 s2 的参照翻转）。
// 训练垫还会为不同脚距调整零点，因此每个站姿有自己的 zero，
// 原始压力数值必须先扣除所属站姿的零点才能进入比较。

/** 脚别（佩戴者 L/R）→ 该站姿下的雪坡方向（教学台语言）。 */
export function footSlope(axes, stance, foot) {
  const axis = axes?.[stance];
  if (!axis) throw new Error(`缺少站姿 ${stance} 的姿态参照`);
  const key = foot === 'L' ? 'left' : foot === 'R' ? 'right' : null;
  if (!key || !(key in axis)) throw new Error(`站姿 ${stance} 未定义脚别 ${foot} 的雪坡方向`);
  return axis[key];
}

/** 山侧脚别：该站姿下贴山侧的那只脚；参照无法对应山侧时返回 null。 */
export function mountainFoot(axes, stance, mountainSide) {
  const axis = axes?.[stance];
  if (!axis) return null;
  if (axis.left === mountainSide) return 'L';
  if (axis.right === mountainSide) return 'R';
  return null;
}

/** 谷侧脚别，与山侧脚相对。 */
export function valleyFoot(axes, stance, mountainSide) {
  const mountain = mountainFoot(axes, stance, mountainSide);
  if (mountain === 'L') return 'R';
  if (mountain === 'R') return 'L';
  return null;
}

/** 按站姿零点折算原始数值（脚距变化只改零点，不改比较口径）。 */
export function adjustedValue(raw, axes, stance) {
  const zero = axes?.[stance]?.zero ?? 0;
  return raw - zero;
}

/**
 * 样本合成压力：value 是覆盖窗内的抽象合成值（无真实教学用途），
 * 取端点均值后扣除站姿零点。
 */
export function meanPressure(sample, axes, stance) {
  const [a, b] = sample.value;
  return adjustedValue((a + b) / 2, axes, stance);
}

/**
 * 两个站姿的姿态是否可比：左右脚别对应的雪坡方向完全一致。
 * 参照翻转（s1↔s2）即不可比——翻转后的同侧脚动作可能恰好反义。
 */
export function postureComparable(axes, stanceA, stanceB) {
  const a = axes?.[stanceA];
  const b = axes?.[stanceB];
  if (!a || !b) return false;
  return a.left === b.left && a.right === b.right;
}
