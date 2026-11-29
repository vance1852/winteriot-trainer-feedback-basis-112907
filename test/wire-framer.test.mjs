import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createFramer, startRelay, readSession } from '../lib/wire.mjs';

test('分片边界没有消息含义：半行跨分片缓冲，换行才切出完整信封', () => {
  const framer = createFramer();
  const first = Buffer.from('{"a":1}\n{"b":');
  const second = Buffer.from('2}\n{"c":3}');
  assert.deepEqual(framer.feed(first), [{ a: 1 }]);
  assert.equal(framer.pending(), '{"b":'.length);
  // 第二段里 {"c":3} 没有结尾换行，必须继续留在缓冲等下一分片
  assert.deepEqual(framer.feed(second), [{ b: 2 }]);
  assert.equal(framer.pending(), '{"c":3}'.length);
  assert.deepEqual(framer.feed(Buffer.from('\n')), [{ c: 3 }]);
  assert.equal(framer.pending(), 0);
});

test('空行被忽略，残缺尾部保留等待下一分片', () => {
  const framer = createFramer();
  assert.deepEqual(framer.feed(Buffer.from('\n\n{"x"')), []);
  assert.equal(framer.pending(), 4);
  assert.deepEqual(framer.feed(Buffer.from(':1}\n')), [{ x: 1 }]);
});

test('回环重放两次 TCP 会话：帧化为 7 个信封且无字节残留', async () => {
  const sessions = JSON.parse(await readFile('fixtures/wire.json', 'utf8'));
  const server = await startRelay(sessions);
  try {
    const { port } = server.address();
    const all = [];
    for (let i = 0; i < sessions.length; i += 1) {
      const { envelopes, pendingBytes } = await readSession(port);
      assert.equal(pendingBytes, 0);
      all.push(...envelopes);
    }
    assert.equal(all.length, 7);
    assert.equal(all[0].channel, 'events');
    assert.equal(all[0].record.device, 'L');
    assert.equal(all.at(-1).record.received, 9);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
