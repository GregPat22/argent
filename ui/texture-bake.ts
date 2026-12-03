// Silver cuts follow the fold in the packaged artwork. Resting and lit
// drawings share their geometry and are cached for two window sizes.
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
  strokeStyle: string;
  lineWidth: number;
  globalCompositeOperation: GlobalCompositeOperation;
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
  ): { data: Uint8ClampedArray };
  createImageData(w: number, h: number): { data: Uint8ClampedArray };
  putImageData(image: { data: Uint8ClampedArray }, x: number, y: number): void;
  createPattern(image: unknown, repetition: string): unknown;
  fillRect(x: number, y: number, w: number, h: number): void;
  stroke(path: unknown): void;
}
export interface Surface {
  width: number;
  height: number;
  getContext(kind: "2d"): Pen | null;
}
export interface Outline {
  moveTo(x: number, y: number): void;
  bezierCurveTo(
    cx1: number,
    cy1: number,
    cx2: number,
    cy2: number,
    x: number,
    y: number,
  ): void;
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

const GAP = 8;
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

interface Engraving {
  bands: Outline[];
  mask: Surface;
}

/**
 * The line geometry for one size, grouped into tone bands so each drawing is
 * a handful of strokes regardless of the window size.
 */
function engrave<Bitmap>(
  tools: Tools<Bitmap>,
  source: Source,
  size: Size,
): Engraving {
  const { width, height } = size;
  // The photograph's tone at half resolution, covering the window from its
  // lower right, where the turned metal is brightest.
  const cols = Math.ceil(width / 2);
  const rows = Math.ceil(height / 2);
  const sample = tools.surface(cols, rows);
  const pen = sample.getContext("2d");
  const bands = Array.from({ length: BANDS }, () => tools.outline());
  if (!pen) return { bands, mask: sample };
  const scale = Math.max(cols / source.width, rows / source.height);
  const w = source.width * scale;
  const h = source.height * scale;
  pen.filter = "blur(1px)";
  pen.drawImage(source.image, cols - w, rows - h, w, h);
  // Mask the cuts with photographic luminance. Even the faintest lines
  // keep a continuous antialiased edge as they disappear into shadow.
  const mask = pen.getImageData(0, 0, cols, rows);
  const pixels = mask.data;
  for (let i = 0; i < pixels.length; i += 4) {
    const luminance =
      (pixels[i]! * 0.2126 +
        pixels[i + 1]! * 0.7152 +
        pixels[i + 2]! * 0.0722) /
      255;
    pixels[i + 3] = 255 * smooth(0.08, 0.9, luminance);
  }
  pen.putImageData(mask, 0, 0);

  // Trace the folded edge with two tangent cubic spans in the photograph's
  // coordinates. Every cut is an offset copy under the same cover crop.
  const x = (fraction: number) => 2 * (cols - w + fraction * w);
  const y = (fraction: number) => 2 * (rows - h + fraction * h);
  const top = x(0.354),
    shoulder = x(0.856),
    foot = x(0.887);
  const upper1 = x(0.456),
    upper2 = x(0.698);
  const lower1 = x(1.014),
    lower2 = x(0.915);
  // The control points bound the entire curve, including its widest bend.
  const first = Math.floor(-lower1 / GAP);
  const last = Math.ceil((width - top) / GAP);
  for (let line = first; line <= last; line++) {
    const offset = line * GAP;
    const shine = 1 - smooth(0, 0.036 * w, Math.abs(offset));
    const band = bands[Math.round(shine * (BANDS - 1))]!;
    band.moveTo(top + offset, y(0));
    band.bezierCurveTo(
      upper1 + offset,
      y(1 / 6),
      upper2 + offset,
      y(1 / 3),
      shoulder + offset,
      y(0.5),
    );
    band.bezierCurveTo(
      lower1 + offset,
      y(2 / 3),
      lower2 + offset,
      y(5 / 6),
      foot + offset,
      y(1),
    );
  }
  return { bands, mask: sample };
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
    image.data[i + 3] = (seed >>> 0) % 4;
  }
  pen.putImageData(image, 0, 0);
  return tile;
}

function paint<Bitmap>(
  tools: Tools<Bitmap>,
  size: Size,
  engraving: Engraving,
  lit: boolean,
): Bitmap {
  const surface = tools.surface(
    Math.round(size.width * size.pixelRatio),
    Math.round(size.height * size.pixelRatio),
  );
  const pen = surface.getContext("2d");
  if (pen) {
    pen.setTransform(size.pixelRatio, 0, 0, size.pixelRatio, 0, 0);
    engraving.bands.forEach((band, index) => {
      const t = (index + 0.5) / BANDS;
      pen.lineWidth = 1.3 + 0.5 * t;
      pen.strokeStyle = lit
        ? `rgba(${mix(226, 250, t)}, ${mix(232, 252, t)}, ${mix(242, 255, t)}, ${(0.5 + t * 0.45).toFixed(3)})`
        : `rgba(${mix(192, 230, t)}, ${mix(199, 236, t)}, ${mix(210, 242, t)}, ${(0.25 + t * 0.2).toFixed(3)})`;
      pen.stroke(band);
    });
    pen.globalCompositeOperation = "destination-in";
    pen.drawImage(engraving.mask, 0, 0, size.width, size.height);
    pen.globalCompositeOperation = "source-over";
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
        const engraving = engrave(tools, source, size);
        entry = {
          rest: paint(tools, size, engraving, false),
          lit: paint(tools, size, engraving, true),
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
