export const MAX_VIDEO_BACKGROUND_FILE_SIZE = 3 * 1024 * 1024;
export const MAX_VIDEO_BACKGROUND_SOURCE_SIZE = 32 * 1024 * 1024;
const GRID_BUDGET = 384 * 1024;

export interface ProfileBackgroundImages {
  dataUrl: string;
  gridDataUrl: string;
}

export function backgroundDataBlob(dataUrl: string) {
  const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,([a-z0-9+/=]+)$/i.exec(dataUrl);
  if (!match) throw new Error("Invalid background image data.");
  const bytes = atob(match[2]);
  const buffer = new Uint8Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) buffer[index] = bytes.charCodeAt(index);
  return new Blob([buffer], { type: match[1].toLowerCase() });
}

function fit(width: number, height: number, maxWidth: number, maxHeight: number) {
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function canvasAt(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image processing is unavailable.");
  context.imageSmoothingQuality = "high";
  return { canvas, context };
}

function encodeCanvas(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error("Could not optimize the image.")), type, quality,
  ));
}

async function optimizeStill(source: Blob) {
  const url = URL.createObjectURL(source);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const width = image.naturalWidth, height = image.naturalHeight;
    if (!width || !height || width * height > 64_000_000) throw new Error("Image dimensions are too large.");

    async function variant(maxWidth: number, maxHeight: number, budget: number): Promise<Blob> {
      const size = fit(width, height, maxWidth, maxHeight);
      if (size.width === width && size.height === height && source.size <= budget) return source;
      const { canvas, context } = canvasAt(size.width, size.height);
      context.drawImage(image, 0, 0, size.width, size.height);
      const type = source.type === "image/jpeg" ? source.type : "image/webp";
      for (const quality of [.91, .78, .62, .46]) {
        const blob = await encodeCanvas(canvas, type, quality);
        if (blob.size <= budget) return blob;
        if (blob.type !== type) break;
      }
      // Some browsers fall back to PNG when encoding WebP. Preserve transparency at a smaller size.
      if (maxWidth <= 120 || maxHeight <= 68) throw new Error("Could not fit the optimized image within the size limit.");
      return variant(Math.round(maxWidth * .75), Math.round(maxHeight * .75), budget);
    }

    const stage = await variant(1920, 1080, MAX_VIDEO_BACKGROUND_FILE_SIZE);
    const grid = await variant(640, 360, GRID_BUDGET);
    return { stage, grid };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function optimizeGif(source: Blob) {
  const { decode, decodeFrames, Encoder } = await import("modern-gif");
  const bytes = await source.arrayBuffer();
  const gif = decode(bytes);
  const { width, height } = gif;
  if (width && height && gif.frames.length && width <= 640 && height <= 360 && source.size <= GRID_BUDGET) {
    return { stage: source, grid: source };
  }
  if (!width || !height || !gif.frames.length || width * height * gif.frames.length > 64_000_000) {
    throw new Error("The GIF has too many pixels or frames to resize in this browser.");
  }
  const frames = decodeFrames(bytes, { gif });
  const original = canvasAt(width, height);
  const rgba = original.context.createImageData(width, height);

  async function variant(maxWidth: number, maxHeight: number, budget: number): Promise<Blob> {
    const size = fit(width, height, maxWidth, maxHeight);
    if (size.width === width && size.height === height && source.size <= budget) return source;
    const { context } = canvasAt(size.width, size.height);
    const encoder = new Encoder({
      ...size, looped: gif.looped ?? false, loopCount: gif.loopCount ?? 0, maxColors: 128,
    });
    for (const frame of frames) {
      rgba.data.set(frame.data);
      original.context.putImageData(rgba, 0, 0);
      context.clearRect(0, 0, size.width, size.height);
      context.drawImage(original.canvas, 0, 0, size.width, size.height);
      await encoder.encode({ data: context.getImageData(0, 0, size.width, size.height).data, delay: frame.delay, disposal: 2 });
    }
    const blob = await encoder.flush("blob");
    if (blob.size <= budget) return blob;
    if (maxWidth <= 120 || maxHeight <= 68) throw new Error("Could not fit the optimized GIF within the size limit.");
    return variant(Math.round(maxWidth * .75), Math.round(maxHeight * .75), budget);
  }

  const stage = await variant(1920, 1080, MAX_VIDEO_BACKGROUND_FILE_SIZE);
  const grid = await variant(640, 360, GRID_BUDGET);
  return { stage, grid };
}

function readDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function optimizeProfileBackground(source: Blob): Promise<ProfileBackgroundImages> {
  const { stage, grid } = await (source.type === "image/gif" ? optimizeGif(source) : optimizeStill(source));
  const dataUrl = await readDataUrl(stage);
  return { dataUrl, gridDataUrl: stage === grid ? dataUrl : await readDataUrl(grid) };
}
