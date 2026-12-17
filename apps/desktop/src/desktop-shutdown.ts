export type DesktopShutdownSignal = "SIGINT" | "SIGTERM";
export type DesktopSignalListener = NodeJS.SignalsListener;

interface DesktopShutdownState {
  inProgress: boolean;
}

export interface DesktopSignalProcess {
  listeners(signal: DesktopShutdownSignal): DesktopSignalListener[];
  on(signal: DesktopShutdownSignal, listener: DesktopSignalListener): void;
  removeListener(
    signal: DesktopShutdownSignal,
    listener: DesktopSignalListener,
  ): void;
}

interface HandleDesktopShutdownSignalArgs {
  exitProcess(code: number): void;
  quitApplication(): void;
  signal: DesktopShutdownSignal;
  state: DesktopShutdownState;
  stopOwnedRuntime(): Promise<void>;
}

interface RegisterDesktopShutdownSignalHandlersArgs {
  exitProcess(code: number): void;
  processEvents: DesktopSignalProcess;
  quitApplication(): void;
  stopOwnedRuntime(): Promise<void>;
}

interface SignalExitCodeArgs {
  signal: DesktopShutdownSignal;
}

function signalExitCode(args: SignalExitCodeArgs): number {
  return args.signal === "SIGINT" ? 130 : 143;
}

async function handleDesktopShutdownSignal(
  args: HandleDesktopShutdownSignalArgs,
): Promise<void> {
  if (args.state.inProgress) {
    return;
  }

  args.state.inProgress = true;
  await args.stopOwnedRuntime();
  args.exitProcess(signalExitCode({ signal: args.signal }));
  args.quitApplication();
}

function detachSignalListenersSoNodeReinstallsItsHandler(
  processEvents: DesktopSignalProcess,
  signal: DesktopShutdownSignal,
): DesktopSignalListener[] {
  const listeners = processEvents.listeners(signal);
  for (const listener of listeners) {
    processEvents.removeListener(signal, listener);
  }
  return listeners;
}

export function registerDesktopShutdownSignalHandlersAfterAppReady(
  args: RegisterDesktopShutdownSignalHandlersArgs,
): void {
  const state: DesktopShutdownState = { inProgress: false };
  const signals: DesktopShutdownSignal[] = ["SIGINT", "SIGTERM"];
  for (const signal of signals) {
    const listenersToReattach = detachSignalListenersSoNodeReinstallsItsHandler(
      args.processEvents,
      signal,
    );
    args.processEvents.on(signal, () => {
      void handleDesktopShutdownSignal({
        exitProcess: args.exitProcess,
        quitApplication: args.quitApplication,
        signal,
        state,
        stopOwnedRuntime: args.stopOwnedRuntime,
      });
    });
    for (const listener of listenersToReattach) {
      args.processEvents.on(signal, listener);
    }
  }
}
