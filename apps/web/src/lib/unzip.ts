/** The entries of a ZIP file that somebody chose. Each is unpacked only when it is read. */
export interface Packed {
  name: string;
  size: number;
  text: () => Promise<string>;
}
/** One file inside may not unpack to more than this, so a small file can't fill the memory. */
const MOST = 200_000_000;
const DAMAGED = 'This file isn’t a complete ZIP file. Download the export again.';

export async function unzip(file: Blob): Promise<Packed[]> {
  const tailStart = Math.max(0, file.size - 65_557);
  const tail = new DataView(await file.slice(tailStart).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error(DAMAGED);
  const count = tail.getUint16(end + 10, true);
  const start = tail.getUint32(end + 16, true);
  if (start === 0xffffffff || count === 0xffff) throw new Error('This export is too large to read here. Export a shorter time and import it in parts.');
  const directory = new DataView(await file.slice(start, start + tail.getUint32(end + 12, true)).arrayBuffer());
  const names = new TextDecoder();
  const entries: Packed[] = [];
  for (let at = 0, left = count; left; left--) {
    if (at + 46 > directory.byteLength || directory.getUint32(at, true) !== 0x02014b50) throw new Error(DAMAGED);
    const method = directory.getUint16(at + 10, true);
    const packed = directory.getUint32(at + 20, true);
    const size = directory.getUint32(at + 24, true);
    const nameLength = directory.getUint16(at + 28, true);
    const where = directory.getUint32(at + 42, true);
    entries.push({
      name: names.decode(new Uint8Array(directory.buffer, at + 46, nameLength)),
      size,
      async text() {
        if (size > MOST) throw new Error('One of the files in this export is too large.');
        const local = new DataView(await file.slice(where, where + 30).arrayBuffer());
        if (local.byteLength < 30 || local.getUint32(0, true) !== 0x04034b50) throw new Error(DAMAGED);
        const from = where + 30 + local.getUint16(26, true) + local.getUint16(28, true);
        const bytes = file.slice(from, from + packed).stream();
        if (method !== 0 && method !== 8) throw new Error(DAMAGED);
        const reader = (method === 8 ? bytes.pipeThrough(new DecompressionStream('deflate-raw')) : bytes).getReader();
        const decoder = new TextDecoder();
        let out = '';
        for (let read = 0; ; ) {
          const { done, value } = await reader.read();
          if (done) return out + decoder.decode();
          read += value.byteLength;
          if (read > MOST) throw new Error('One of the files in this export is too large.');
          out += decoder.decode(value, { stream: true });
        }
      },
    });
    at += 46 + nameLength + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true);
  }
  return entries;
}
