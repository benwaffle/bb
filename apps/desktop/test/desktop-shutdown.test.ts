import { describe, expect, it } from "vitest";
import {
  registerDesktopShutdownSignalHandlersAfterAppReady,
  type DesktopSignalListener,
  type DesktopSignalProcess,
  type DesktopShutdownSignal,
} from "../src/desktop-shutdown.js";

class FakeSignalProcess implements DesktopSignalProcess {
  readonly handlerInstalls: Record<DesktopShutdownSignal, number> = {
    SIGINT: 0,
    SIGTERM: 0,
  };
  private registered: Record<DesktopShutdownSignal, DesktopSignalListener[]> = {
    SIGINT: [],
    SIGTERM: [],
  };

  emit(signal: DesktopShutdownSignal): void {
    for (const listener of [...this.registered[signal]]) {
      listener(signal);
    }
  }

  listeners(signal: DesktopShutdownSignal): DesktopSignalListener[] {
    return [...this.registered[signal]];
  }

  on(signal: DesktopShutdownSignal, listener: DesktopSignalListener): void {
    if (this.registered[signal].length === 0) {
      this.handlerInstalls[signal] += 1;
    }
    this.registered[signal].push(listener);
  }

  removeListener(
    signal: DesktopShutdownSignal,
    listener: DesktopSignalListener,
  ): void {
    this.registered[signal] = this.registered[signal].filter(
      (registered) => registered !== listener,
    );
  }
}

async function flushPromises(): Promise<void> {
  await new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, 0);
  });
}

describe("desktop shutdown supervision", () => {
  it.each([
    ["SIGINT", "SIGTERM", 130],
    ["SIGTERM", "SIGINT", 143],
  ] as const)(
    "stops the owned runtime before quitting once on %s",
    async (first, second, expectedExitCode) => {
      const fakeProcess = new FakeSignalProcess();
      const calls: string[] = [];
      let exitCode: number | null = null;

      registerDesktopShutdownSignalHandlersAfterAppReady({
        exitProcess(code) {
          exitCode = code;
        },
        processEvents: fakeProcess,
        quitApplication() {
          calls.push("quit");
        },
        async stopOwnedRuntime() {
          calls.push("stop");
        },
      });

      fakeProcess.emit(first);
      await flushPromises();
      fakeProcess.emit(second);
      await flushPromises();

      expect(calls).toEqual(["stop", "quit"]);
      expect(exitCode).toBe(expectedExitCode);
    },
  );

  it("reinstalls the signal handler when listeners already exist", async () => {
    const fakeProcess = new FakeSignalProcess();
    const received: string[] = [];
    fakeProcess.on("SIGTERM", () => received.push("existing"));
    const installsBefore = fakeProcess.handlerInstalls.SIGTERM;

    registerDesktopShutdownSignalHandlersAfterAppReady({
      exitProcess() {},
      processEvents: fakeProcess,
      quitApplication() {
        received.push("quit");
      },
      async stopOwnedRuntime() {
        received.push("stop");
      },
    });

    expect(fakeProcess.handlerInstalls.SIGTERM).toBe(installsBefore + 1);
    expect(fakeProcess.handlerInstalls.SIGINT).toBe(1);

    fakeProcess.emit("SIGTERM");
    await flushPromises();

    expect(received).toEqual(["stop", "existing", "quit"]);
  });
});
