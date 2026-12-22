/**
 * Streaming ZIP writer. Each entry is deflated and written before the next file is built,
 * so a large Logs download does not keep every PDF in memory.
 */
import { crc32 } from "node:zlib";
import { deflateRawSync } from "node:zlib";

function dosTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const time =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((Math.floor(date.getSeconds() / 2) & 0x1f));
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

function u16(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n >>> 0, 0);
  return b;
}
function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0, 0);
  return b;
}

export function createZipWriter(write) {
  const entries = [];
  let offset = 0;

  async function emit(buf) {
    await write(buf);
    offset += buf.length;
  }

  return {
    async add(name, body) {
      const data = Buffer.isBuffer(body) ? body : Buffer.from(body);
      const compressed = deflateRawSync(data);
      const nameBuf = Buffer.from(String(name), "utf8");
      const crc = crc32(data) >>> 0;
      const { time, day } = dosTime();
      const localOffset = offset;
      const header = Buffer.concat([
        u32(0x04034b50),
        u16(20),
        u16(0x0800),
        u16(8),
        u16(time),
        u16(day),
        u32(crc),
        u32(compressed.length),
        u32(data.length),
        u16(nameBuf.length),
        u16(0),
        nameBuf,
      ]);
      await emit(header);
      await emit(compressed);
      entries.push({ nameBuf, crc, compressed: compressed.length, size: data.length, time, day, localOffset });
    },
    async finish() {
      const centralStart = offset;
      for (const entry of entries) {
        const central = Buffer.concat([
          u32(0x02014b50),
          u16(20),
          u16(20),
          u16(0x0800),
          u16(8),
          u16(entry.time),
          u16(entry.day),
          u32(entry.crc),
          u32(entry.compressed),
          u32(entry.size),
          u16(entry.nameBuf.length),
          u16(0),
          u16(0),
          u16(0),
          u16(0),
          u32(0),
          u32(entry.localOffset),
          entry.nameBuf,
        ]);
        await emit(central);
      }
      const centralSize = offset - centralStart;
      await emit(
        Buffer.concat([
          u32(0x06054b50),
          u16(0),
          u16(0),
          u16(entries.length),
          u16(entries.length),
          u32(centralSize),
          u32(centralStart),
          u16(0),
        ])
      );
    },
  };
}
