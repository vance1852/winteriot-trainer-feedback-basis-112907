import test from 'node:test';
import assert from 'node:assert/strict';
import {
  coveredTicks,
  overlapTicks,
  sameActionWindow,
  paiable,
  bestPairFor,
  missingFeet,
  confirmsStart,
  pressureDiff,
  insideBand,
} from '../lib/samples.mjs';

const rules = { pairMinTicks: 2 };
const axes = {
  s1: { left: 'slope-west', right: 'slope-east', zero: 2 },
  s2: { left: 'slope-east', right: 'slope-west', zero: 4 },
};

test('tick 半开：[2,5) 覆盖 2,3,4，不含 5', () => {
  assert.deepEqual(coveredTicks([2, 5]), [2, 3, 4]);
  assert.deepEqual(coveredTicks([5, 5]), []);
});

test('同窗要求同一 trial/站姿/短码且覆盖相交，换边回传的旧短码不算同窗', () => {
  const a = { trial: 'T1', stance: 's1', marker: 3, span: [2, 5] };
  const b = { trial: 'T1', stance: 's1', marker: 3, span: [3, 5] };
  const otherTrial = { trial: 'T2', stance: 's2', marker: 3, span: [3, 5] };
  assert.deepEqual(overlapTicks(a, b), [3, 4]);
  assert.equal(sameActionWindow(a, b), true);
  assert.equal(sameActionWindow(a, otherTrial), false);
  assert.equal(sameActionWindow(a, { ...b, marker: 9 }), false);
});

test('配对门槛：重叠 1 tick 不足 pairMinTicks=2，补回样本后才可比', () => {
  const left = { trial: 'T1', stance: 's1', marker: 3, span: [2, 5] };
  const short = { trial: 'T1', stance: 's1', marker: 3, span: [2, 3] };
  const backfill = { trial: 'T1', stance: 's1', marker: 3, span: [3, 5] };
  assert.equal(paiable(left, short, rules), false);
  assert.equal(paiable(left, backfill, rules), true);
  assert.equal(bestPairFor(left, [short, backfill], rules), backfill);
});

test('缺样识别与单脚动作开始确认', () => {
  assert.deepEqual(missingFeet({ L: [{}], R: [] }), ['R']);
  assert.deepEqual(missingFeet({ L: [], R: [] }), ['L', 'R']);
  const trial = { marker: 3, span: [0, 6] };
  assert.equal(confirmsStart({ marker: 3, span: [7, 10] }, trial), false);
  assert.equal(confirmsStart({ marker: 3, span: [2, 5] }, trial), true);
  assert.equal(confirmsStart({ marker: 8, span: [2, 5] }, trial), false);
});

test('压力差带符号：山侧减谷侧，按各自站姿零点折算', () => {
  const mountain = { value: [5, 6] }; // 均值 5.5 - zero 2 = 3.5
  const valley = { value: [1, 2] }; // 均值 1.5 - zero 2 = -0.5
  assert.equal(pressureDiff(mountain, valley, axes, 's1'), 4);
  assert.equal(insideBand(4, [1, 3]), false);
  assert.equal(insideBand(2, [1, 3]), true);
  assert.equal(insideBand(-2, [1, 3]), true);
});
