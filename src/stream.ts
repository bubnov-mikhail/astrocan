const RAW_MAGIC = [0x41, 0x43, 0x46, 0x31];

let grabCanvas: HTMLCanvasElement | null = null;
let grabCtx: CanvasRenderingContext2D | null = null;

function grabContext(width: number, height: number): CanvasRenderingContext2D | null {
  if (!grabCanvas) {
    grabCanvas = document.createElement("canvas");
    grabCtx = grabCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!grabCtx || !grabCanvas) return null;
  if (grabCanvas.width !== width) grabCanvas.width = width;
  if (grabCanvas.height !== height) grabCanvas.height = height;
  return grabCtx;
}

export function drawSource(
  target: HTMLCanvasElement,
  source: CanvasImageSource,
  width: number,
  height: number,
  mirrorHorizontal = false,
  mirrorVertical = false,
) {
  if (target.width !== width) target.width = width;
  if (target.height !== height) target.height = height;
  const ctx = target.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(
    mirrorHorizontal ? -1 : 1,
    0,
    0,
    mirrorVertical ? -1 : 1,
    mirrorHorizontal ? width : 0,
    mirrorVertical ? height : 0,
  );
  ctx.drawImage(source, 0, 0, width, height);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

export function packRawFrame(source: CanvasImageSource, width: number, height: number): Uint8Array {
  if (!width || !height) return new Uint8Array();
  const ctx = grabContext(width, height);
  if (!ctx || !grabCanvas) return new Uint8Array();
  ctx.drawImage(source, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const out = new Uint8Array(12 + rgba.length);
  out.set(RAW_MAGIC, 0);
  const view = new DataView(out.buffer);
  view.setUint32(4, width, true);
  view.setUint32(8, height, true);
  out.set(rgba, 12);
  return out;
}

export function frameMime(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  return "application/octet-stream";
}

export function sourceSize(source: CanvasImageSource): { w: number; h: number } {
  if (source instanceof HTMLVideoElement) {
    return { w: source.videoWidth, h: source.videoHeight };
  }
  if (source instanceof HTMLImageElement) {
    return { w: source.naturalWidth, h: source.naturalHeight };
  }
  if (source instanceof HTMLCanvasElement) {
    return { w: source.width, h: source.height };
  }
  if (typeof ImageBitmap !== "undefined" && source instanceof ImageBitmap) {
    return { w: source.width, h: source.height };
  }
  if (typeof OffscreenCanvas !== "undefined" && source instanceof OffscreenCanvas) {
    return { w: source.width, h: source.height };
  }
  return { w: 0, h: 0 };
}

export function sourceReady(source: CanvasImageSource | null): source is CanvasImageSource {
  if (!source) return false;
  if (source instanceof HTMLImageElement) return source.complete && source.naturalWidth > 0;
  if (source instanceof HTMLVideoElement) return source.readyState >= 2 && source.videoWidth > 0;
  const size = sourceSize(source);
  return size.w > 0 && size.h > 0;
}
