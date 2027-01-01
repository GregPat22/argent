import type { EventEmitter } from "node:events";

// Only for the disposable smoke process. Its caller exits on rejection even
// when the renderer is still waiting for a frame or a visibility change.
export async function withSmokeSession(
  monitor: EventEmitter & { getSystemIdleState(seconds: number): string },
  walk: () => Promise<void>,
): Promise<void> {
  let rejectRun: (error: Error) => void;
  const interrupt = (reason: string) =>
    rejectRun(
      new Error(
        `Desktop smoke inconclusive (${reason}). Rerun with the Mac awake, unlocked and the display on.`,
      ),
    );
  const lock = () => interrupt("screen locked");
  const suspend = () => interrupt("system suspended");
  const resume = () => interrupt("system resumed");
  return new Promise<void>((resolve, reject) => {
    rejectRun = reject;
    monitor.on("lock-screen", lock);
    monitor.on("suspend", suspend);
    monitor.on("resume", resume);
    if (monitor.getSystemIdleState(1) === "locked") return lock();
    walk().then(resolve, reject);
  }).finally(() => {
    monitor.off("lock-screen", lock);
    monitor.off("suspend", suspend);
    monitor.off("resume", resume);
  });
}
