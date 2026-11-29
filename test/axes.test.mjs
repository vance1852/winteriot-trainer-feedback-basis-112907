import test from 'node:test';
import assert from 'node:assert/strict';
import {
  footSlope,
  mountainFoot,
  valleyFoot,
  adjustedValue,
  meanPressure,
  postureComparable,
} from '../lib/axes.mjs';

const axes = {
  s1: { left: 'slope-west', right: 'slope-east', zero: 2 },
  s2: { left: 'slope-east', right: 'slope-west', zero: 4 },
};

test('脚别按所属站姿翻译成雪坡方向，翻转站姿下同一脚别方向相反', () => {
  assert.equal(footSlope(axes, 's1', 'L'), 'slope-west');
  assert.equal(footSlope(axes, 's2', 'L'), 'slope-east');
  assert.equal(footSlope(axes, 's1', 'R'), 'slope-east');
  assert.equal(footSlope(axes, 's2', 'R'), 'slope-west');
});

test('山侧脚别随参照翻转而换位：s1 山侧是 L，s2 山侧是 R', () => {
  assert.equal(mountainFoot(axes, 's1', 'slope-west'), 'L');
  assert.equal(valleyFoot(axes, 's1', 'slope-west'), 'R');
  assert.equal(mountainFoot(axes, 's2', 'slope-west'), 'R');
  assert.equal(valleyFoot(axes, 's2', 'slope-west'), 'L');
});

test('压力数值先扣站姿零点，不同脚距的零点互不混用', () => {
  assert.equal(adjustedValue(5, axes, 's1'), 3);
  assert.equal(adjustedValue(5, axes, 's2'), 1);
  // value 端点均值 (5+6)/2=5.5，再扣零点
  assert.equal(meanPressure({ value: [5, 6] }, axes, 's1'), 3.5);
  assert.equal(meanPressure({ value: [6, 7] }, axes, 's2'), 2.5);
});

test('姿态可比性：s1 与 s2 参照翻转，判为不可比', () => {
  assert.equal(postureComparable(axes, 's1', 's1'), true);
  assert.equal(postureComparable(axes, 's1', 's2'), false);
});

test('未知站姿或脚别直接报错，不允许悄悄按名字猜方向', () => {
  assert.throws(() => footSlope(axes, 's9', 'L'), /s9/);
  assert.throws(() => footSlope(axes, 's1', 'X'), /X/);
});
