// The engraved background and the light that reports state (spec 0020,
// "Texture and motion"). A dedicated Worker draws; this module shows the
// drawings and says when the light runs. CSS moves the light by transform
// and opacity alone, only while the workspace in view works, so an idle
// window draws no frames. While the document is hidden every animation in
// the window pauses. Reduced motion keeps the drawing and drops the light.
import type { Baked, TextureRequest } from "./texture-bake.js";

/** A resize waits this long after the last change before a new drawing. */
export const RESIZE_SETTLE_MS = 120;
/** When a turn ends, the light fades out before it stops. */
export const LIGHT_SETTLE_MS = 700;

export interface Drawing {
  close(): void;
}
export interface Display {
  transferFromImageBitmap(bitmap: Drawing): void;
}
export interface TextureWorker {
  postMessage(message: TextureRequest, transfer?: unknown[]): void;
  onmessage: ((event: { data: Baked<Drawing> }) => void) | null;
}

/** Everything the texture touches, so tests can pass fakes. */
export interface TextureHost {
  /** The texture layer; CSS reads its data attributes. */
  root: HTMLElement;
  /** Carries `data-hidden` while the document is hidden. */
  pause: HTMLElement;
  rest: Display;
  lit: Display;
  worker: TextureWorker;
  image(): Promise<{ image: Drawing; width: number; height: number } | null>;
  size(): { width: number; height: number; pixelRatio: number };
  hidden(): boolean;
  onResize(listener: () => void): void;
  onVisibility(listener: () => void): void;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
  /** Records a User Timing measure, read by the performance report. */
  measure(name: string, start: number, detail: Record<string, unknown>): void;
}

export interface Texture {
  /** Whether the workspace in view has a running turn. */
  setWorking(working: boolean): void;
}

export function createTexture(host: TextureHost): Texture {
  let requested = 0;
  let sentAt = 0;
  let resizeTimer: unknown;
  let lightTimer: unknown;
  let working = false;

  const request = () => {
    resizeTimer = undefined;
    sentAt = host.now();
    host.worker.postMessage({ type: "bake", id: ++requested, ...host.size() });
  };
  host.worker.onmessage = ({ data }) => {
    // A drawing for a size the window has already left is dropped.
    if (data.id !== requested) {
      data.rest.close();
      data.lit.close();
      return;
    }
    const shown = host.now();
    host.rest.transferFromImageBitmap(data.rest);
    host.lit.transferFromImageBitmap(data.lit);
    if (host.root.dataset.baked !== data.key)
      host.root.dataset.baked = data.key;
    host.measure("argent-texture-bake", sentAt, {
      key: data.key,
      cached: data.cached,
      workerMs: Number(data.ms.toFixed(2)),
    });
    host.measure("argent-texture-display", shown, { key: data.key });
  };
  // Until the new drawings arrive, CSS stretches the previous ones to fit.
  host.onResize(() => {
    if (resizeTimer !== undefined) host.clearTimeout(resizeTimer);
    resizeTimer = host.setTimeout(request, RESIZE_SETTLE_MS);
  });
  const visibility = () => {
    const hidden = host.hidden();
    if (hidden === "hidden" in host.pause.dataset) return;
    if (hidden) host.pause.dataset.hidden = "";
    else delete host.pause.dataset.hidden;
  };
  host.onVisibility(visibility);
  visibility();
  void host
    .image()
    .then((source) => {
      if (!source) return;
      host.worker.postMessage(
        {
          type: "source",
          image: source.image,
          width: source.width,
          height: source.height,
        },
        [source.image],
      );
      request();
    })
    .catch(() => {
      /* Without the image the window keeps its plain oxide background. */
    });

  return {
    setWorking(next) {
      if (next === working) return;
      working = next;
      if (lightTimer !== undefined) host.clearTimeout(lightTimer);
      lightTimer = undefined;
      if (next) {
        host.root.dataset.light = "working";
        return;
      }
      host.root.dataset.light = "settling";
      lightTimer = host.setTimeout(() => {
        lightTimer = undefined;
        delete host.root.dataset.light;
      }, LIGHT_SETTLE_MS);
    },
  };
}

const inert: Texture = { setWorking() {} };

/** The texture for this window, or an inert one where it cannot run. */
export function startTexture(): Texture {
  if (
    typeof Worker === "undefined" ||
    typeof OffscreenCanvas === "undefined" ||
    typeof createImageBitmap === "undefined"
  )
    return inert;
  const root = document.getElementById("texture");
  const rest = (
    document.getElementById("texture-rest") as HTMLCanvasElement | null
  )?.getContext("bitmaprenderer");
  const lit = (
    document.getElementById("texture-lit") as HTMLCanvasElement | null
  )?.getContext("bitmaprenderer");
  if (!root || !rest || !lit) return inert;
  let worker: Worker;
  try {
    worker = new Worker("./texture-worker.js", { type: "module" });
  } catch {
    return inert;
  }
  return createTexture({
    root,
    pause: document.documentElement,
    rest: rest as unknown as Display,
    lit: lit as unknown as Display,
    worker: worker as unknown as TextureWorker,
    image: async () => {
      const image = new Image();
      image.src = "./turned-silver.webp";
      await image.decode();
      return {
        image: await createImageBitmap(image),
        width: image.naturalWidth,
        height: image.naturalHeight,
      };
    },
    size: () => ({
      width: innerWidth,
      height: innerHeight,
      pixelRatio: devicePixelRatio || 1,
    }),
    hidden: () => document.hidden,
    onResize: (listener) => addEventListener("resize", listener),
    onVisibility: (listener) =>
      document.addEventListener("visibilitychange", listener),
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (handle) =>
      clearTimeout(handle as ReturnType<typeof setTimeout>),
    now: () => performance.now(),
    measure: (name, start, detail) => {
      try {
        performance.measure(name, { start, end: performance.now(), detail });
      } catch {
        /* Timing is evidence for the report, never required to draw. */
      }
    },
  });
}
