// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  backgroundCommandRow,
  backgroundScriptRow,
} from "@/test/fixtures/thread-timeline-rows";
import type { TimelineWorkflowWorkRow } from "@bb/server-contract";
import { CompactViewportOverrideProvider } from "@bb/shared-ui/hooks/use-compact-viewport";
import { ThreadBackgroundCommandsCard } from "./ThreadBackgroundCommandsCard";

let resizeObserverCallback: ResizeObserverCallback | null = null;
let resizeObserver: TestResizeObserver | null = null;

class TestResizeObserver implements ResizeObserver {
  constructor(callback: ResizeObserverCallback) {
    resizeObserverCallback = callback;
    resizeObserver = this;
  }

  observe() {}
  unobserve() {}
  disconnect() {}
}

function reportCardWidth(target: Element, width: number): void {
  if (!resizeObserverCallback || !resizeObserver) {
    throw new Error("Expected the background card to observe its width.");
  }
  const callback = resizeObserverCallback;
  const observer = resizeObserver;
  const size: ResizeObserverSize = { inlineSize: width, blockSize: 32 };
  const entry: ResizeObserverEntry = {
    target,
    contentRect: new DOMRect(0, 0, width, 32),
    borderBoxSize: [size],
    contentBoxSize: [size],
    devicePixelContentBoxSize: [size],
  };
  act(() => callback([entry], observer));
}

function rowCommandBlock(command: string): HTMLElement {
  const matches = Array.from(
    document.querySelectorAll<HTMLElement>(".bb-code-highlight"),
  ).filter((element) => element.textContent === command);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resizeObserverCallback = null;
  resizeObserver = null;
});

function scriptRow(
  args: Parameters<typeof backgroundScriptRow>[0] = {},
): TimelineWorkflowWorkRow {
  return backgroundScriptRow({
    startedAt: 1,
    status: "pending",
    taskStatus: "running",
    stoppable: true,
    ...args,
  });
}

describe("ThreadBackgroundCommandsCard", () => {
  it("names a background script as one, on one line with its Stop until it is opened", () => {
    const onStop = vi.fn();
    const onToggle = vi.fn();
    const row = scriptRow({
      script: {
        jobId: "j_42",
        startedAt: null,
        currentCall: 'bash {"command":"pnpm test"}',
        lastNotice: "half way",
        outputTail: "83 passed, 1 failed\n",
        outputBytes: 20,
        result: null,
      },
    });
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <ThreadBackgroundCommandsCard
          commands={[row]}
          isExpanded={false}
          onToggle={onToggle}
          onStop={onStop}
        />
      </CompactViewportOverrideProvider>,
    );

    expect(
      screen.getByRole("region", { name: "Background scripts" }),
    ).not.toBeNull();
    const toggle = screen.getByRole("button", {
      name: "Background scripts: Running the integration suite",
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Stop background script: Running the integration suite",
      }),
    );
    expect(onStop).toHaveBeenCalledWith(row);
    expect(onToggle).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("shows what an opened background script waits for, said and printed, and stops it", () => {
    const onStop = vi.fn();
    const row = scriptRow({
      script: {
        jobId: "j_42",
        startedAt: null,
        currentCall: 'bash {"command":"pnpm test"}',
        lastNotice: "half way",
        outputTail: "83 passed, 1 failed\n",
        outputBytes: 20,
        result: null,
      },
    });
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <ThreadBackgroundCommandsCard
          commands={[row]}
          isExpanded
          onToggle={() => {}}
          onStop={onStop}
        />
      </CompactViewportOverrideProvider>,
    );

    const details = screen.getByLabelText(
      "What Running the integration suite is doing",
    );
    expect(details.textContent).toContain(
      'Waiting forbash {"command":"pnpm test"}',
    );
    expect(details.textContent).toContain("Saidhalf way");
    expect(
      screen.getByLabelText("Output of Running the integration suite")
        .textContent,
    ).toBe("83 passed, 1 failed");
    expect(details.textContent).not.toContain("Nothing printed yet");

    fireEvent.click(
      screen.getByRole("button", {
        name: "Stop background script: Running the integration suite",
      }),
    );
    expect(onStop).toHaveBeenCalledWith(row);
  });

  it("keeps a background script's output to the same last eight lines as a command's", () => {
    const lines = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`);
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <ThreadBackgroundCommandsCard
          commands={[
            scriptRow({
              script: {
                jobId: "j_43",
                startedAt: null,
                currentCall: null,
                lastNotice: null,
                outputTail: `${lines.join("\n")}\n`,
                outputBytes: 80,
                result: null,
              },
            }),
          ]}
          isExpanded
          onToggle={() => {}}
          onStop={() => {}}
        />
      </CompactViewportOverrideProvider>,
    );

    expect(
      screen.getByLabelText("Output of Running the integration suite")
        .textContent,
    ).toBe(lines.slice(-8).join("\n"));
    expect(
      screen.queryByLabelText("What Running the integration suite is doing"),
    ).toBeNull();
  });

  it("says that a background script printed nothing yet, and gives a command no details", () => {
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <ThreadBackgroundCommandsCard
          commands={[
            scriptRow({ id: "script", description: "Waiting for the deploy" }),
            backgroundCommandRow({
              id: "command",
              description: "Run the dev server",
              startedAt: 1,
              status: "pending",
              taskStatus: "running",
            }),
          ]}
          isExpanded
          onToggle={() => {}}
          onStop={() => {}}
        />
      </CompactViewportOverrideProvider>,
    );

    expect(
      screen.getByRole("region", { name: "Background activity" }),
    ).not.toBeNull();
    expect(
      screen.getByLabelText("What Waiting for the deploy is doing").textContent,
    ).toBe("Nothing printed yet");
    expect(
      screen.queryByLabelText("What Run the dev server is doing"),
    ).toBeNull();
  });

  it("shows the command line in the header and stops a command from its row", () => {
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    const onStop = vi.fn();
    const command = "for i in $(seq 1 100); do echo tick $i; sleep 1; done";
    const row = backgroundCommandRow({
      command,
      description: "Count ticks",
      startedAt: 1,
      status: "pending",
      stoppable: true,
      taskStatus: "running",
    });
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <ThreadBackgroundCommandsCard
          commands={[row]}
          isExpanded
          onToggle={() => {}}
          onStop={onStop}
        />
      </CompactViewportOverrideProvider>,
    );

    expect(screen.queryByText("Count ticks")).toBeNull();
    const header = screen.getByRole("button", {
      name: `Background commands: ${command}`,
    });
    const stops = screen.getAllByRole("button", {
      name: `Stop background command: ${command}`,
    });
    expect(stops).toHaveLength(1);
    expect(header.contains(stops[0]!)).toBe(false);
    expect(
      document
        .getElementById("thread-background-commands-card-body")!
        .contains(stops[0]!),
    ).toBe(true);

    fireEvent.click(stops[0]!);
    expect(onStop).toHaveBeenCalledWith(row);
  });

  it("keeps the collapsed header free of the stop control", () => {
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <ThreadBackgroundCommandsCard
          commands={[
            backgroundCommandRow({
              command: "sleep 300",
              startedAt: 1,
              status: "pending",
              stoppable: true,
              taskStatus: "running",
            }),
          ]}
          isExpanded={false}
          onToggle={() => {}}
          onStop={() => {}}
        />
      </CompactViewportOverrideProvider>,
    );

    expect(
      screen.queryByRole("button", { name: /^Stop background command/ }),
    ).toBeNull();
  });

  it("can be expanded to read the only running command in full", () => {
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    const command = "for i in $(seq 1 100); do echo tick $i; sleep 1; done";

    function Card() {
      const [isExpanded, setIsExpanded] = useState(false);
      return (
        <CompactViewportOverrideProvider isCompactViewport={false}>
          <ThreadBackgroundCommandsCard
            commands={[
              backgroundCommandRow({
                command,
                startedAt: 1,
                status: "pending",
                taskStatus: "running",
              }),
            ]}
            isExpanded={isExpanded}
            onToggle={() => setIsExpanded((value) => !value)}
            onStop={() => {}}
          />
        </CompactViewportOverrideProvider>
      );
    }

    render(<Card />);
    const toggle = screen.getByRole("button", {
      name: `Background commands: ${command}`,
    });
    const headerText = Array.from(toggle.querySelectorAll("span")).find(
      (element) => element.textContent === command,
    );
    expect(headerText?.className).toContain("truncate");

    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const wrapped = rowCommandBlock(command);
    expect(wrapped.className).toContain("whitespace-pre-wrap");
    expect(wrapped.className).toContain("font-mono");
    expect(wrapped.className).not.toContain("truncate");
  });

  it("shows the last eight lines of a running command's output when expanded", () => {
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    const lines = Array.from({ length: 12 }, (_, i) => `tick ${i + 1}`);
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <ThreadBackgroundCommandsCard
          commands={[
            backgroundCommandRow({
              command: "for i in $(seq 1 12); do echo tick $i; sleep 1; done",
              output: `${lines.join("\n")}\n`,
              startedAt: 1,
              status: "pending",
              taskStatus: "running",
            }),
          ]}
          isExpanded
          onToggle={() => {}}
          onStop={() => {}}
        />
      </CompactViewportOverrideProvider>,
    );

    const tail = screen.getByLabelText(/^Output of /);
    expect(tail.textContent).toContain("tick 12");
    expect(tail.textContent).toContain("tick 5");
    expect(tail.textContent).not.toContain("tick 4");
  });

  it("shows no output block for a command that has not printed anything", () => {
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <ThreadBackgroundCommandsCard
          commands={[
            backgroundCommandRow({
              command: "sleep 30",
              output: "",
              startedAt: 1,
              status: "pending",
              taskStatus: "running",
            }),
          ]}
          isExpanded
          onToggle={() => {}}
          onStop={() => {}}
        />
      </CompactViewportOverrideProvider>,
    );

    expect(screen.queryByLabelText(/^Output of /)).toBeNull();
  });

  it("clamps a long command line to three lines until its row is expanded", () => {
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    const command = Array.from(
      { length: 40 },
      (_, index) => `echo "step ${index + 1}"`,
    ).join("\n");
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <ThreadBackgroundCommandsCard
          commands={[
            backgroundCommandRow({
              command,
              id: "cmd-1",
              startedAt: 1,
              status: "pending",
              taskStatus: "running",
            }),
            backgroundCommandRow({
              command: "sleep 30",
              id: "cmd-2",
              startedAt: 1,
              status: "pending",
              taskStatus: "running",
            }),
          ]}
          isExpanded
          onToggle={() => {}}
          onStop={() => {}}
        />
      </CompactViewportOverrideProvider>,
    );

    const long = rowCommandBlock(command);
    expect(long.className).toContain("line-clamp-3");
    expect(long.className).toContain("bb-code-highlight--flowing-lines");
    expect(long.getAttribute("title")).toBe(command);
    expect(long.querySelector(".sh__token--string")?.textContent).toBe(
      '"step 1"',
    );
    const short = rowCommandBlock("sleep 30");
    expect(short.className).not.toContain("line-clamp-3");
    expect(
      screen.getAllByRole("button", { name: "Show full command" }),
    ).toHaveLength(1);

    const reveal = screen.getByRole("button", { name: "Show full command" });
    expect(reveal.getAttribute("aria-controls")).toBe(long.id);
    fireEvent.click(reveal);

    expect(long.className).not.toContain("line-clamp-3");
    expect(
      screen
        .getByRole("button", { name: "Show less" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
  });

  it("keeps the header outside the capped scroll region of the expanded body", () => {
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    const commands = Array.from({ length: 12 }, (_, index) =>
      backgroundCommandRow({
        command: `for i in $(seq 1 60); do echo "${index} tick $i"; sleep 10; done`,
        id: `cmd-${index}`,
        output: Array.from({ length: 8 }, (_, line) => `tick ${line}`).join(
          "\n",
        ),
        startedAt: 1,
        status: "pending",
        taskStatus: "running",
      }),
    );
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <ThreadBackgroundCommandsCard
          commands={commands}
          isExpanded
          onToggle={() => {}}
          onStop={() => {}}
        />
      </CompactViewportOverrideProvider>,
    );

    const toggle = screen.getByRole("button", {
      name: "Running 12 background commands",
    });
    const rows = screen.getByTestId("thread-background-commands-card-rows");
    expect(rows.className).toContain("max-h-80");
    expect(rows.className).toContain("overflow-y-auto");
    expect(rows.contains(toggle)).toBe(false);
    expect(rows.contains(rowCommandBlock(commands[11]!.command!))).toBe(true);
  });

  it("uses the card width when a narrow composer sits in a wide viewport, even when the first command starts after mount", () => {
    const description = "Poll all CI runs for batching head until completion";
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    const renderCard = (commands: TimelineWorkflowWorkRow[]) => (
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <ThreadBackgroundCommandsCard
          commands={commands}
          isExpanded={false}
          onToggle={() => {}}
          onStop={() => {}}
        />
      </CompactViewportOverrideProvider>
    );
    const { rerender } = render(renderCard([]));
    rerender(
      renderCard([
        backgroundCommandRow({
          description,
          startedAt: 1,
          status: "pending",
          taskStatus: "running",
        }),
      ]),
    );

    const card = screen.getByRole("region", { name: "Background commands" });
    expect(screen.queryByRole("button")).toBeNull();

    reportCardWidth(card, 320);

    expect(
      screen.getByRole("button", { name: "Running 1 background command" }),
    ).not.toBeNull();
  });
});
