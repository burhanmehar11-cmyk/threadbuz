import { LIMITS } from '@threadbuz/contracts';
import { ApiError } from '../data/api.ts';

export const megabytes = (bytes: number) => `${Math.floor(bytes / 1_048_576)} MB`;
/** A camera's photo loses nothing anyone would miss. In a design every pixel can matter, so it is never changed here. */
export const mayShrink = (file: File) => file.type === 'image/jpeg';

/** The photo itself if the server takes it, otherwise a copy small enough. */
export async function fit(file: File, limit: number): Promise<File> {
  if (!mayShrink(file) || file.size <= Math.min(limit, 2_000_000)) return file;
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) throw new ApiError('unsupported_media', 'This picture can’t be read.');
  try {
    const pixels = picture.width * picture.height;
    if (file.size <= limit && pixels <= LIMITS.picturePixels) return file;
    for (const most of [12_000_000, 6_000_000, 3_000_000, 1_500_000]) {
      const scale = Math.min(1, Math.sqrt(most / pixels));
      const canvas = new OffscreenCanvas(Math.round(picture.width * scale), Math.round(picture.height * scale));
      canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
      const copy = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
      if (copy.size <= limit) return new File([copy], file.name, { type: copy.type });
    }
  } finally {
    picture.close();
  }
  throw new ApiError('too_large', `Larger than ${megabytes(limit)}.`);
}
