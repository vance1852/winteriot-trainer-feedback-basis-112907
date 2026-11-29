import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test("重用动作短码，实显与脚片补回都在下次姿态重置后到达。", async () => {
  const source = new URL('./fixtures/records.json', import.meta.url);
  const records = JSON.parse(await readFile(source, 'utf8'));
  assert.equal(records.trials.T1.marker,records.trials.T2.marker);
  assert.notEqual(records.axes.s1.left,records.axes.s2.left);
  assert.ok(records.events[5].received>records.events[3].at);
});
