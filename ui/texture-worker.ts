// The texture's dedicated Worker (spec 0020). It draws the engraving off the
// main thread from the bitmap the page passes in, keeps the drawings of the
// last two sizes and returns copies for display. It loads nothing itself: the
// renderer's content security policy forbids it, and none is needed.
import {
  createBaker,
  type Surface,
  type TextureRequest,
} from "./texture-bake.js";

interface WorkerScope {
  onmessage: ((event: { data: TextureRequest }) => void) | null;
  postMessage(message: unknown, transfer: unknown[]): void;
}
const scope = self as unknown as WorkerScope;

const baker = createBaker<ImageBitmap>({
  surface: (width, height) =>
    new OffscreenCanvas(width, height) as unknown as Surface,
  outline: () => new Path2D(),
  snapshot: (surface) =>
    (surface as unknown as OffscreenCanvas).transferToImageBitmap(),
  copy: (bitmap) => createImageBitmap(bitmap),
  release: (bitmap) => bitmap.close(),
  now: () => performance.now(),
});

// Requests are handled in order; a size superseded before its turn is skipped.
let latest = 0;
let queue = Promise.resolve();
scope.onmessage = (event) => {
  const request = event.data;
  if (request.type === "bake") latest = Math.max(latest, request.id);
  queue = queue
    .then(async () => {
      if (request.type === "bake" && request.id !== latest) return;
      const baked = await baker.handle(request);
      if (baked) scope.postMessage(baked, [baked.rest, baked.lit]);
    })
    .catch(() => undefined);
};
