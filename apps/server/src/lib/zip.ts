import { Readable } from 'node:stream';
import { crc32, createDeflateRaw } from 'node:zlib';

export interface Entry {
  name: string;
  /** Text in pieces is packed while it is written. Bytes at hand, such as pictures, are stored as they are. */
  content: Buffer | AsyncIterable<string>;
}
const MOST = 0xffff_fffe;

/** Writes a ZIP file piece by piece, so nothing larger than one entry's current piece is ever in memory. */
export async function* zip(entries: AsyncIterable<Entry>, now = new Date()): AsyncGenerator<Buffer> {
  const date = ((Math.max(1980, now.getUTCFullYear()) - 1980) << 9) | ((now.getUTCMonth() + 1) << 5) | now.getUTCDate();
  const time = (now.getUTCHours() << 11) | (now.getUTCMinutes() << 5) | (now.getUTCSeconds() >> 1);
  const directory: Buffer[] = [];
  let at = 0;
  let count = 0;
  for await (const { name, content } of entries) {
    const title = Buffer.from(name);
    const start = at;
    const packed = !Buffer.isBuffer(content);
    // Names are UTF-8. The sizes of packed entries follow behind them.
    const flags = 0x0800 | (packed ? 0x0008 : 0);
    let [sum, size, stored] = packed ? [0, 0, 0] : [crc32(content), content.length, content.length];
    const facts = () => {
      const head = Buffer.alloc(26);
      [20, flags, packed ? 8 : 0, time, date].forEach((value, index) => head.writeUInt16LE(value, index * 2));
      head.writeUInt32LE(sum, 10);
      head.writeUInt32LE(stored, 14);
      head.writeUInt32LE(size, 18);
      head.writeUInt16LE(title.length, 22);
      return head;
    };
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), facts(), title]);
    yield local;
    at += local.length;
    if (packed) {
      const pack = createDeflateRaw();
      const source = Readable.from(
        (async function* () {
          for await (const text of content) {
            const piece = Buffer.from(text);
            sum = crc32(piece, sum);
            size += piece.length;
            yield piece;
          }
        })(),
      );
      source.once('error', (error) => pack.destroy(error));
      for await (const piece of source.pipe(pack) as AsyncIterable<Buffer>) {
        stored += piece.length;
        yield piece;
      }
      const tail = Buffer.alloc(16);
      tail.write('PK\x07\x08', 'latin1');
      tail.writeUInt32LE(sum, 4);
      tail.writeUInt32LE(stored, 8);
      tail.writeUInt32LE(size, 12);
      yield tail;
      at += stored + tail.length;
    } else {
      yield content;
      at += stored;
    }
    if (at > MOST || ++count > 0xfffe) throw new Error('This export is too large for one file');
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(start, 10);
    directory.push(Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.from([20, 3]), facts(), rest, title]));
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  yield list;
  yield end;
}
