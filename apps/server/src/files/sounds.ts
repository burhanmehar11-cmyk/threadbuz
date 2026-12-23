export type SoundMime = 'audio/webm' | 'audio/mp4';
/** The two forms in which browsers record. Told by the bytes, whatever the sender says. A film in one of them is refused. */
export function soundType(bytes: Buffer): SoundMime | null {
  const head = bytes.toString('latin1', 0, Math.min(bytes.length, 4096));
  if (head.startsWith('\x1a\x45\xdf\xa3') && head.includes('webm')) return head.includes('A_OPUS') && !/V_(?:VP|AV|MPEG)/.test(head) ? 'audio/webm' : null;
  if (head.slice(4, 8) === 'ftyp') {
    const all = bytes.toString('latin1');
    return all.includes('soun') && !all.includes('vide') ? 'audio/mp4' : null;
  }
  return null;
}
