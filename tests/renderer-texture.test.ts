import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CACHED_SIZES,
  createBaker,
  type Outline,
  type Pen,
  type Surface,
  type TextureRequest,
  type Tools,
} from "../ui/texture-bake.js";
import {
  LIGHT_SETTLE_MS,
  RESIZE_SETTLE_MS,
  createTexture,
  startTexture,
  type Drawing,
  type TextureHost,
} from "../ui/texture.js";

// ------------------------------------------------------------- the Worker

interface Bitmap {
  id: number;
  width: number;
  height: number;
  copy: boolean;
  closed: boolean;
}

/** Canvases that record what was drawn; `tone` is the photograph's grey. */
function fakeTools(tone = 200) {
  let made = 0;
  const released: Bitmap[] = [];
  const outlines: { moves: number; curves: number }[] = [];
  const maskAlphas: number[] = [];
  const maskedDrawings: unknown[] = [];
  const pen = (): Pen => ({
    filter: "",
    fillStyle: "",
    lineWidth: 1,
    strokeStyle: "",
    globalCompositeOperation: "source-over",
    setTransform() {},
    drawImage(image) {
      if (this.globalCompositeOperation === "destination-in")
        maskedDrawings.push(image);
    },
    getImageData: (_x, _y, w, h) => ({
      data: new Uint8ClampedArray(w * h * 4).fill(tone),
    }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(image) {
      maskAlphas.push(image.data[3]!);
    },
    createPattern: () => "grain",
    fillRect() {},
    stroke() {},
  });
  const tools: Tools<Bitmap> = {
    surface: (width, height): Surface => {
      const context = pen();
      return { width, height, getContext: () => context };
    },
    outline: (): Outline => {
      const record = { moves: 0, curves: 0 };
      outlines.push(record);
      return {
        moveTo: () => void record.moves++,
        bezierCurveTo: () => void record.curves++,
      };
    },
    snapshot: (surface) => ({
      id: ++made,
      width: surface.width,
      height: surface.height,
      copy: false,
      closed: false,
    }),
    copy: async (bitmap) => ({ ...bitmap, copy: true }),
    release: (bitmap) => {
      bitmap.closed = true;
      released.push(bitmap);
    },
    now: () => 0,
  };
  return { tools, released, outlines, maskAlphas, maskedDrawings };
}

const source: TextureRequest = {
  type: "source",
  image: "photograph",
  width: 1536,
  height: 1024,
};
let id = 0;
const bake = (width: number, height: number, pixelRatio = 1) =>
  ({ type: "bake", id: ++id, width, height, pixelRatio }) as const;

test("each window size is drawn once, then served from the cache", async () => {
  const { tools, released } = fakeTools();
  const baker = createBaker(tools);
  assert.equal(await baker.handle(source), null);
  const first = await baker.handle(bake(320, 200));
  assert.ok(first);
  assert.equal(first.cached, false);
  assert.equal(first.key, "320x200@1");
  assert.equal(baker.drawings, 1);
  // The drawing kept in the cache is not the one handed over for display.
  assert.equal(first.rest.copy, true);
  assert.equal(first.lit.copy, true);
  assert.notEqual(first.rest.id, first.lit.id);

  const again = await baker.handle(bake(320, 200));
  assert.equal(again?.cached, true);
  assert.equal(again?.rest.id, first.rest.id);
  assert.equal(baker.drawings, 1);
  assert.deepEqual(released, []);
});

test("two sizes stay cached and the least recently used one is freed", async () => {
  const { tools, released } = fakeTools();
  const baker = createBaker(tools);
  await baker.handle(source);
  const a = (await baker.handle(bake(300, 200)))!;
  const b = (await baker.handle(bake(200, 300)))!;
  assert.equal((await baker.handle(bake(300, 200)))?.cached, true);
  await baker.handle(bake(400, 400));
  assert.equal(baker.cachedSizes, CACHED_SIZES);
  // The second size was used least recently: both its drawings are freed.
  assert.deepEqual(
    released.map((bitmap) => bitmap.id),
    [b.rest.id, b.lit.id],
  );
  assert.equal((await baker.handle(bake(300, 200)))?.rest.id, a.rest.id);
  assert.equal((await baker.handle(bake(200, 300)))?.cached, false);
  assert.equal(baker.drawings, 4);
});

test("sizes are whole pixels and the pixel ratio is capped at 2", async () => {
  const { tools } = fakeTools();
  const baker = createBaker(tools);
  await baker.handle(source);
  const sharp = await baker.handle(bake(320.4, 199.6, 3));
  assert.equal(sharp?.key, "320x200@2");
  assert.deepEqual([sharp?.rest.width, sharp?.rest.height], [640, 400]);
  assert.equal((await baker.handle(bake(320, 200, 0.5)))?.key, "320x200@1");
});

test("nothing is drawn without the photograph or a window", async () => {
  const { tools } = fakeTools();
  const baker = createBaker(tools);
  assert.equal(await baker.handle(bake(320, 200)), null);
  await baker.handle(source);
  assert.equal(await baker.handle(bake(0, 200)), null);
  assert.equal(await baker.handle(bake(320, Number.NaN)), null);
  assert.equal(baker.drawings, 0);
});

test("a new photograph frees every cached drawing", async () => {
  const { tools, released } = fakeTools();
  const baker = createBaker(tools);
  await baker.handle(source);
  await baker.handle(bake(300, 200));
  await baker.handle(bake(200, 300));
  await baker.handle(source);
  assert.equal(baker.cachedSizes, 0);
  assert.equal(released.length, 4);
  assert.equal((await baker.handle(bake(300, 200)))?.cached, false);
});

test("lines follow the photograph's tone; its dark side stays dark", async () => {
  const engraved = async (tone: number) => {
    const fake = fakeTools(tone);
    const baker = createBaker(fake.tools);
    await baker.handle(source);
    await baker.handle(bake(200, 120));
    assert.ok(
      fake.outlines.some(
        (outline) => outline.moves > 20 && outline.curves >= outline.moves,
      ),
    );
    assert.equal(fake.maskedDrawings.length, 2);
    assert.ok(fake.maskedDrawings[0]);
    assert.equal(fake.maskedDrawings[0], fake.maskedDrawings[1]);
    return fake.maskAlphas[0]!;
  };
  assert.equal(await engraved(4), 0);
  const midtone = await engraved(120);
  assert.ok(midtone > 0 && midtone < 255);
  assert.equal(await engraved(245), 255);
});

// ------------------------------------------------------------- the window

class Shown implements Drawing {
  closed = false;
  constructor(readonly name: string) {}
  close(): void {
    this.closed = true;
  }
}

function fakeHost(options: { image?: boolean; hidden?: boolean } = {}) {
  const posted: { message: TextureRequest; transfer?: unknown[] }[] = [];
  const timers = new Map<number, { callback: () => void; ms: number }>();
  let nextTimer = 0;
  let resize = () => {};
  let visibility = () => {};
  let hidden = options.hidden ?? false;
  const size = { width: 1380, height: 900, pixelRatio: 2 };
  const displayed: { rest: Drawing[]; lit: Drawing[] } = { rest: [], lit: [] };
  const measures: string[] = [];
  const root = { dataset: {} as Record<string, string> };
  const pause = { dataset: {} as Record<string, string> };
  const worker: TextureHost["worker"] = {
    onmessage: null,
    postMessage: (message, transfer) =>
      void posted.push({ message, ...(transfer ? { transfer } : {}) }),
  };
  const host: TextureHost = {
    root: root as unknown as HTMLElement,
    pause: pause as unknown as HTMLElement,
    rest: { transferFromImageBitmap: (bitmap) => displayed.rest.push(bitmap) },
    lit: { transferFromImageBitmap: (bitmap) => displayed.lit.push(bitmap) },
    worker,
    image: async () =>
      options.image === false
        ? null
        : { image: new Shown("photograph"), width: 1536, height: 1024 },
    size: () => ({ ...size }),
    hidden: () => hidden,
    onResize: (listener) => void (resize = listener),
    onVisibility: (listener) => void (visibility = listener),
    setTimeout: (callback, ms) => {
      timers.set(++nextTimer, { callback, ms });
      return nextTimer;
    },
    clearTimeout: (handle) => void timers.delete(handle as number),
    now: () => 0,
    measure: (name) => void measures.push(name),
  };
  return {
    host,
    posted,
    timers,
    displayed,
    measures,
    root,
    pause,
    size,
    resize: () => resize(),
    setHidden(value: boolean) {
      hidden = value;
      visibility();
    },
    /** Runs every pending timer, as if its delay had passed. */
    elapse() {
      const due = [...timers.values()];
      timers.clear();
      for (const timer of due) timer.callback();
    },
    reply(bake: TextureRequest, cached = false) {
      assert.equal(bake.type, "bake");
      const rest = new Shown("rest");
      const lit = new Shown("lit");
      worker.onmessage?.({
        data: {
          type: "baked",
          id: bake.id,
          key: `${bake.width}x${bake.height}@${bake.pixelRatio}`,
          rest,
          lit,
          cached,
          ms: 12,
          width: bake.width,
          height: bake.height,
          pixelRatio: bake.pixelRatio,
        },
      });
      return { rest, lit };
    },
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the photograph is handed to the Worker once, then this size is drawn", async () => {
  const window = fakeHost();
  createTexture(window.host);
  await settle();
  const [source, first] = window.posted;
  assert.equal(source?.message.type, "source");
  // The decoded bitmap moves to the Worker instead of being copied.
  assert.equal(source?.transfer?.length, 1);
  assert.deepEqual(first?.message, {
    type: "bake",
    id: 1,
    width: 1380,
    height: 900,
    pixelRatio: 2,
  });
  const shown = window.reply(first!.message);
  assert.deepEqual(window.displayed, { rest: [shown.rest], lit: [shown.lit] });
  assert.equal(window.root.dataset.baked, "1380x900@2");
  assert.deepEqual(window.measures, [
    "argent-texture-bake",
    "argent-texture-display",
  ]);
});

test("without the photograph the window keeps its plain background", async () => {
  const window = fakeHost({ image: false });
  createTexture(window.host);
  await settle();
  assert.deepEqual(window.posted, []);
});

test("a resize is drawn once, after the window settles", async () => {
  const window = fakeHost();
  createTexture(window.host);
  await settle();
  window.reply(window.posted[1]!.message);
  for (const width of [1300, 1100, 900]) {
    window.size.width = width;
    window.resize();
  }
  assert.equal(window.posted.length, 2, "nothing is drawn while resizing");
  assert.deepEqual(
    [...window.timers.values()].map((timer) => timer.ms),
    [RESIZE_SETTLE_MS],
  );
  window.elapse();
  assert.equal(window.posted.length, 3);
  assert.deepEqual(window.posted[2]!.message, {
    type: "bake",
    id: 2,
    width: 900,
    height: 900,
    pixelRatio: 2,
  });
});

test("a drawing for a size the window has left is freed, not shown", async () => {
  const window = fakeHost();
  createTexture(window.host);
  await settle();
  const first = window.posted[1]!.message;
  window.size.width = 900;
  window.resize();
  window.elapse();
  const second = window.posted[2]!.message;
  const stale = window.reply(first);
  assert.equal(stale.rest.closed, true);
  assert.equal(stale.lit.closed, true);
  assert.deepEqual(window.displayed, { rest: [], lit: [] });
  assert.equal(window.root.dataset.baked, undefined);
  const current = window.reply(second, true);
  assert.deepEqual(window.displayed.rest, [current.rest]);
  assert.equal(window.root.dataset.baked, "900x900@2");
});

test("the light runs only while the workspace in view works", () => {
  const window = fakeHost();
  const texture = createTexture(window.host);
  assert.equal(window.root.dataset.light, undefined, "idle: no light");
  texture.setWorking(true);
  assert.equal(window.root.dataset.light, "working");
  texture.setWorking(false);
  // The light fades before it stops; then nothing is left to animate.
  assert.equal(window.root.dataset.light, "settling");
  assert.deepEqual(
    [...window.timers.values()].map((timer) => timer.ms),
    [LIGHT_SETTLE_MS],
  );
  texture.setWorking(true);
  assert.equal(window.root.dataset.light, "working");
  assert.equal(window.timers.size, 0, "a new turn keeps the light running");
  texture.setWorking(false);
  window.elapse();
  assert.equal(window.root.dataset.light, undefined);
  texture.setWorking(false);
  assert.equal(window.timers.size, 0);
});

test("a hidden window pauses every animation", () => {
  const window = fakeHost({ hidden: true });
  createTexture(window.host);
  assert.equal(window.pause.dataset.hidden, "", "hidden at launch");
  window.setHidden(false);
  assert.equal("hidden" in window.pause.dataset, false);
  window.setHidden(true);
  assert.equal(window.pause.dataset.hidden, "");
});

test("where a Worker cannot run, the texture is inert", () => {
  const texture = startTexture();
  texture.setWorking(true);
  texture.setWorking(false);
});
