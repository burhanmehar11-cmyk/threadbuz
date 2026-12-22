export type Presence = 'online' | 'away' | 'offline';

/** Stable small hash, so a person keeps the same tile color everywhere. */
export function hashIndex(value: string, buckets: number): number {
  let hash = 0;
  for (const char of value) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return hash % buckets;
}

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words.at(-1)] : [words[0]];
  return letters.map((word) => [...(word ?? '')][0] ?? '').join('').toLocaleUpperCase() || '?';
}

interface AvatarProps {
  id: string;
  name: string;
  src?: string | null;
  size?: number;
  presence?: Presence;
}

/** Decorative. The person's name is always next to it or on the button around it. */
export function Avatar({ id, name, src, size = 39, presence }: AvatarProps) {
  return (
    <span className={`avatar t${hashIndex(id, 8)}`} data-initials={src ? undefined : initials(name)} style={{ width: size, height: size, fontSize: size * 0.37 }} aria-hidden="true">
      {src ? <img src={src} alt="" width={size} height={size} draggable={false} /> : null}
      {presence ? <i className={`presence ${presence}`} /> : null}
    </span>
  );
}
