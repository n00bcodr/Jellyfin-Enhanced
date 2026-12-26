// Length-prefixed frames: [u32 length][u8 type][data]. Between a suite and the full run for a process on another
// machine (link.cjs), and, with a stream number at the start of the data, between the full run and that machine (agent.mjs).
const TYPE = { message: 1, kill: 2, stdout: 3, stderr: 4, exit: 5, open: 10, input: 11, inputEnd: 12, hello: 13 };

function write(stream, type, ...data) {
  const head = Buffer.allocUnsafe(5);
  head.writeUInt32LE(data.reduce((sum, part) => sum + part.length, 0), 0);
  head[4] = type;
  stream.cork();
  stream.write(head);
  for (const part of data) stream.write(part);
  stream.uncork();
}

/** Calls `each(type, data)` for every frame that `stream` delivers. */
function frames(stream, each) {
  let parts = [], size = 0;
  stream.on('data', chunk => {
    parts.push(chunk); size += chunk.length;
    while (size >= 5) {
      if (parts[0].length < 5) parts = [Buffer.concat(parts)];
      const length = parts[0].readUInt32LE(0);
      if (size < 5 + length) return;
      const all = parts.length === 1 ? parts[0] : Buffer.concat(parts);
      each(all[4], all.subarray(5, 5 + length));
      const rest = all.subarray(5 + length);
      parts = rest.length ? [rest] : []; size = rest.length;
    }
  });
}

module.exports = { TYPE, frames, write };
