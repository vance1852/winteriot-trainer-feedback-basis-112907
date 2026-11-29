// 回环报文层：把分片 TCP 字节流还原成换行分隔的 JSON 信封。
//
// fixtures/wire.json 的分片边界没有消息含义，真正的分隔符是 \n。
// 帧切分必须在连接内部进行，半行要留到下一个分片；
// 会话来源键（session）只用于辨认设备，不参与业务归并，归并靠事件指纹。
import { createServer, connect } from 'node:net';

/** 增量帧切分器：feed(Buffer) → 完整信封数组，剩余半行保留在内部缓冲。 */
export function createFramer() {
  let buffer = Buffer.alloc(0);
  return {
    feed(chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      const records = [];
      let newline;
      while ((newline = buffer.indexOf(0x0a)) !== -1) {
        const line = buffer.subarray(0, newline);
        buffer = buffer.subarray(newline + 1);
        if (line.length > 0) records.push(JSON.parse(line.toString('utf8')));
      }
      return records;
    },
    pending() {
      return buffer.length;
    },
  };
}

/** 本地回环服务器：按顺序重放每个会话的分片，连接结束后自动关闭。 */
export function startRelay(sessions, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    let index = 0;
    const server = createServer(socket => {
      const chunks = sessions[index++];
      for (const chunk of chunks) socket.write(Buffer.from(chunk, 'hex'));
      socket.end();
    });
    server.on('error', reject);
    server.listen({ host, port: 0 }, () => resolve(server));
  });
}

/** 建立一次回环连接并把全部分片帧化为信封（含重连场景）。 */
export async function readSession(port, host = '127.0.0.1') {
  const client = connect({ host, port });
  const framer = createFramer();
  const envelopes = [];
  for await (const chunk of client) envelopes.push(...framer.feed(chunk));
  return { envelopes, pendingBytes: framer.pending() };
}
