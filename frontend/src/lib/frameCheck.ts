/** True when the image is (near-)black or uniform, e.g. a covered or not-yet-started camera. */
export async function isBlankImage(blob: Blob): Promise<boolean> {
  try {
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(bmp, 0, 0, 64, 64);
    bmp.close();
    const { data } = ctx.getImageData(0, 0, 64, 64);
    let sum = 0;
    let sumSq = 0;
    const n = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      sum += y;
      sumSq += y * y;
    }
    const mean = sum / n;
    const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
    return std < 5 || mean < 8;
  } catch {
    return false;
  }
}

export const BLANK_FRAME_MESSAGE =
  'That frame is blank or black. Check the camera is uncovered and has finished starting, then capture again.';
