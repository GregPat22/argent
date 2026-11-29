// The engraved background of spec 0020: parallel lines about 5 px apart,
// rising gently to the right with a slow wave, whose thickness follows the
// tone of `turned-silver.webp`. Drawn twice per size, at rest and lit, with
// the same geometry so the two stay registered, and cached for two sizes.
// Pure: the Worker passes real canvases, the Node tests pass fakes.

/** The pixel ratio is capped at 2: sharper lines cost memory, not clarity. */
export const MAX_PIXEL_RATIO = 2;
/** Drawings are kept for at most two window sizes. */
export const CACHED_SIZES = 2;

export interface Size {
  width: number;
  height: number;
  pixelRatio: number;
}

/** What the Worker receives: the decoded image once, then sizes to draw. */
export type TextureRequest =
  | { type: "source"; image: unknown; width: number; height: number }
  | {
      type: "bake";
      id: number;
      width: number;
      height: number;
      pixelRatio: number;
    };

export interface Baked<Bitmap> {
  type: "baked";
  id: number;
  key: string;
  rest: Bitmap;
  lit: Bitmap;
  /** Served from the cache, without drawing. */
  cached: boolean;
  /** Time spent in the Worker for this request. */
  ms: number;
  width: number;
  height: number;
  pixelRatio: number;
}

// The parts of a 2D canvas the drawing uses; OffscreenCanvas provides them.
export interface Pen {
  filter: string;
  fillStyle: unknown;
  globalAlpha: number;
  setTransform(
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
  ): void;
  drawImage(image: unknown, x: number, y: number, w: number, h: number): void;
  getImageData(
    x: number,
    y: number,
    w: number,
    h: number,
  ): { data: ArrayLike<number> };
  createImageData(w: number, h: number): { data: Uint8ClampedArray };
  putImageData(image: unknown, x: number, y: number): void;
  createPattern(image: unknown, repetition: string): unknown;
  fillRect(x: number, y: number, w: number, h: number): void;
  fill(path: unknown): void;
}
export interface Surface {
  width: number;
  height: number;
  getContext(kind: "2d"): Pen | null;
}
export interface Outline {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
}
export interface Tools<Bitmap> {
  surface(width: number, height: number): Surface;
  outline(): Outline;
  /** The finished drawing, kept in the cache. */
  snapshot(surface: Surface): Bitmap;
  /** A copy to hand over for display; the cached drawing stays. */
  copy(bitmap: Bitmap): Promise<Bitmap>;
  /** Frees a drawing that left the cache. */
  release(bitmap: Bitmap): void;
  now(): number;
}

/** Whole CSS pixels and a ratio between 1 and 2, or null for no window. */
export function normalise(
  width: number,
  height: number,
  pixelRatio: number,
): Size | null {
  const w = Math.round(width);
  const h = Math.round(height);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) return null;
  const ratio = Number.isFinite(pixelRatio) ? pixelRatio : 1;
  return {
    width: Math.min(w, 8192),
    height: Math.min(h, 8192),
    pixelRatio: Math.min(MAX_PIXEL_RATIO, Math.max(1, ratio)),
  };
}

export function bakeKey(size: Size): string {
  return `${size.width}x${size.height}@${size.pixelRatio}`;
}

const GAP = 5;
const RISE = -0.18;
const WAVE = 2.2;
const STEP = 3;
const BANDS = 6;

const smooth = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const mix = (from: number, to: number, t: number) =>
  Math.round(from + (to - from) * t);

interface Source {
  image: unknown;
  width: number;
  height: number;
}

/**
 * The line geometry for one size, grouped into tone bands so each drawing is
 * a handful of fills instead of thousands of strokes.
 */
function engrave<Bitmap>(
  tools: Tools<Bitmap>,
  source: Source,
  size: Size,
): Outline[] {
  const { width, height } = size;
  // The photograph's tone at half resolution, covering the window from its
  // lower right, where the turned metal is brightest.
  const cols = Math.ceil(width / 2);
  const rows = Math.ceil(height / 2);
  const sample = tools.surface(cols, rows);
  const pen = sample.getContext("2d");
  const bands = Array.from({ length: BANDS }, () => tools.outline());
  if (!pen) return bands;
  const scale = Math.max(cols / source.width, rows / source.height);
  const w = source.width * scale;
  const h = source.height * scale;
  pen.filter = "blur(1px)";
  pen.drawImage(source.image, cols - w, rows - h, w, h);
  const pixels = pen.getImageData(0, 0, cols, rows).data;
  const tone = (x: number, y: number) => {
    const cx = Math.min(cols - 1, Math.max(0, Math.floor(x / 2)));
    const cy = Math.min(rows - 1, Math.max(0, Math.floor(y / 2)));
    const i = (cy * cols + cx) * 4;
    const luminance =
      ((pixels[i] ?? 0) * 0.2126 +
        (pixels[i + 1] ?? 0) * 0.7152 +
        (pixels[i + 2] ?? 0) * 0.0722) /
      255;
    return smooth(0.07, 0.9, luminance);
  };
  const count = Math.ceil((height + width * Math.abs(RISE)) / GAP) + 2;
  for (let line = 0; line < count; line++) {
    let top: [number, number][] = [];
    let bottom: [number, number][] = [];
    let sum = 0;
    const close = () => {
      if (top.length > 1) {
        const band =
          bands[Math.min(BANDS - 1, Math.floor((sum / top.length) * BANDS))]!;
        band.moveTo(top[0]![0], top[0]![1]);
        for (const [x, y] of top) band.lineTo(x, y);
        for (let i = bottom.length - 1; i >= 0; i--)
          band.lineTo(bottom[i]![0], bottom[i]![1]);
        band.closePath();
      }
      top = [];
      bottom = [];
      sum = 0;
    };
    for (let x = 0; x <= width + STEP; x += STEP) {
      const y = line * GAP + x * RISE + WAVE * Math.sin(x / 46 + line * 0.21);
      const t = y < -GAP || y > height + GAP ? 0 : tone(x, y);
      if (t < 0.03) {
        close();
        continue;
      }
      const half = (0.25 + t * GAP * 0.42) / 2;
      top.push([x, y - half]);
      bottom.push([x, y + half]);
      sum += t;
    }
    close();
  }
  return bands;
}

/** A fixed 128 px grain tile, the same pixels every time, against banding. */
function grain<Bitmap>(tools: Tools<Bitmap>): Surface | null {
  const tile = tools.surface(128, 128);
  const pen = tile.getContext("2d");
  if (!pen) return null;
  const image = pen.createImageData(128, 128);
  let seed = 0x9e3779b9;
  for (let i = 0; i < image.data.length; i += 4) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = 255;
    image.data[i + 3] = (seed >>> 0) % 11;
  }
  pen.putImageData(image, 0, 0);
  return tile;
}

function paint<Bitmap>(
  tools: Tools<Bitmap>,
  size: Size,
  bands: Outline[],
  lit: boolean,
): Bitmap {
  const surface = tools.surface(
    Math.round(size.width * size.pixelRatio),
    Math.round(size.height * size.pixelRatio),
  );
  const pen = surface.getContext("2d");
  if (pen) {
    pen.setTransform(size.pixelRatio, 0, 0, size.pixelRatio, 0, 0);
    bands.forEach((band, index) => {
      const t = (index + 0.5) / BANDS;
      pen.fillStyle = lit
        ? `rgba(${mix(226, 250, t)}, ${mix(232, 252, t)}, ${mix(242, 255, t)}, ${(0.5 + t * 0.45).toFixed(3)})`
        : `rgba(${mix(150, 232, t)}, ${mix(157, 236, t)}, ${mix(168, 242, t)}, ${(0.06 + t * 0.22).toFixed(3)})`;
      pen.fill(band);
    });
    const tile = lit ? null : grain(tools);
    const pattern = tile && pen.createPattern(tile, "repeat");
    if (pattern) {
      pen.fillStyle = pattern;
      pen.fillRect(0, 0, size.width, size.height);
    }
  }
  return tools.snapshot(surface);
}

/**
 * Draws on request and keeps the drawings of the last two sizes, most
 * recently used last. A cached size is returned as copies without drawing.
 */
export function createBaker<Bitmap>(tools: Tools<Bitmap>) {
  let source: Source | null = null;
  const cache = new Map<string, { rest: Bitmap; lit: Bitmap }>();
  let drawn = 0;
  const evict = (key: string) => {
    const entry = cache.get(key);
    cache.delete(key);
    if (entry) {
      tools.release(entry.rest);
      tools.release(entry.lit);
    }
  };
  return {
    /** How many sizes are cached, and how many drawings were made. */
    get cachedSizes(): number {
      return cache.size;
    },
    get drawings(): number {
      return drawn;
    },
    async handle(request: TextureRequest): Promise<Baked<Bitmap> | null> {
      if (request.type === "source") {
        source = {
          image: request.image,
          width: request.width,
          height: request.height,
        };
        for (const key of [...cache.keys()]) evict(key);
        return null;
      }
      const size = normalise(request.width, request.height, request.pixelRatio);
      if (!source || !size || source.width < 1 || source.height < 1)
        return null;
      const started = tools.now();
      const key = bakeKey(size);
      let entry = cache.get(key);
      const cached = !!entry;
      if (entry) cache.delete(key);
      else {
        const bands = engrave(tools, source, size);
        entry = {
          rest: paint(tools, size, bands, false),
          lit: paint(tools, size, bands, true),
        };
        drawn++;
      }
      cache.set(key, entry);
      while (cache.size > CACHED_SIZES) evict(cache.keys().next().value!);
      const [rest, lit] = await Promise.all([
        tools.copy(entry.rest),
        tools.copy(entry.lit),
      ]);
      return {
        type: "baked",
        id: request.id,
        key,
        rest,
        lit,
        cached,
        ms: tools.now() - started,
        ...size,
      };
    },
  };
}
