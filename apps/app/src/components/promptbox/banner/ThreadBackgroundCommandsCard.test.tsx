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
  workflowRow,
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

describe("ThreadBackgroundCommandsCard", () => {
  it("summarizes and expands a single background command in compact mode", () => {
    const description = "Poll all CI runs for batching head until completion";
    const setIntervalSpy = vi.spyOn(window, "setInterval");

    function CompactCard() {
      const [isExpanded, setIsExpanded] = useState(false);
      return (
        <CompactViewportOverrideProvider isCompactViewport>
          <ThreadBackgroundCommandsCard
            commands={[
              backgroundCommandRow({
                description,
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

    render(<CompactCard />);

    const toggle = screen.getByRole("button", {
      name: "Running 1 background command",
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(setIntervalSpy).not.toHaveBeenCalled();

    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(description).textContent).toBe(description);
    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
  });

  it("lists every command, the newest included, as a drawer row and offers Stop only where the provider can stop it", () => {
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    const onStop = vi.fn();
    const devServer = backgroundCommandRow({
      id: "bg-dev-server",
      description: "Run the dev server",
      startedAt: 1,
      status: "pending",
      stoppable: true,
      taskStatus: "running",
    });
    const tests = backgroundCommandRow({
      id: "bg-tests",
      description: "Watch tests",
      startedAt: 2,
      status: "pending",
      stoppable: false,
      taskStatus: "running",
    });
    const logs = backgroundCommandRow({
      id: "bg-logs",
      description: "Tail the log",
      startedAt: 3,
      status: "pending",
      stoppable: true,
      taskStatus: "running",
    });
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <ThreadBackgroundCommandsCard
          commands={[devServer, tests, logs]}
          isExpanded
          onToggle={() => {}}
          onStop={onStop}
        />
      </CompactViewportOverrideProvider>,
    );

    expect(
      screen.getByRole("button", { name: "Running 3 background commands" }),
    ).not.toBeNull();
    expect(
      screen
        .getAllByRole("button", { name: /^Stop background command/ })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual([
      "Stop background command: Run the dev server",
      "Stop background command: Tail the log",
    ]);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Stop background command: Tail the log",
      }),
    );
    expect(onStop).toHaveBeenCalledExactlyOnceWith(logs);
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

    const tail = screen.getByLabelText(/^Background command output:/);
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

    expect(screen.queryByLabelText(/^Background command output:/)).toBeNull();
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

  it("summarizes and expands a single background agent in compact mode", () => {
    const description = "Inspect mobile background banner";

    function CompactCard() {
      const [isExpanded, setIsExpanded] = useState(false);
      return (
        <CompactViewportOverrideProvider isCompactViewport>
          <ThreadBackgroundCommandsCard
            commands={[
              workflowRow({
                description,
                model: "haiku",
                startedAt: 1,
                status: "pending",
                taskStatus: "running",
                taskType: "local_agent",
                workflowName: null,
              }),
            ]}
            isExpanded={isExpanded}
            onToggle={() => setIsExpanded((value) => !value)}
            onStop={() => {}}
          />
        </CompactViewportOverrideProvider>
      );
    }

    render(<CompactCard />);

    const toggle = screen.getByRole("button", {
      name: "Running 1 background agent",
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(description).textContent).toBe(description);
    expect(screen.getByTitle("Model: haiku").textContent).toBe("haiku");
  });

  it("keeps the detailed single-agent summary on wider screens", () => {
    const description = "Inspect mobile background banner";
    render(
      <CompactViewportOverrideProvider isCompactViewport={false}>
        <ThreadBackgroundCommandsCard
          commands={[
            workflowRow({
              description,
              model: "haiku",
              startedAt: Date.now() - 2_000,
              status: "pending",
              taskStatus: "running",
              taskType: "local_agent",
              workflowName: null,
            }),
          ]}
          isExpanded={false}
          onToggle={() => {}}
          onStop={() => {}}
        />
      </CompactViewportOverrideProvider>,
    );

    const item = screen.getByLabelText(
      `Background agent: ${description} · Model haiku`,
    );
    expect(item.textContent).toContain("Running background agent:");
    expect(item.textContent).toContain(description);
    expect(screen.getByTitle("Model: haiku").textContent).toBe("haiku");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("prompt-stack card bodies", () => {
  it("does not mount per-row live durations for a collapsed background-activity card", () => {
    vi.useFakeTimers();
    const setInterval = vi.spyOn(globalThis, "setInterval");
    const startedAt = Date.now() - 5_000;
    function Card() {
      const [isExpanded, setIsExpanded] = useState(false);
      return (
        <ThreadBackgroundCommandsCard
          commands={[1, 2, 3].map((index) =>
            workflowRow({
              id: `wf_${index}`,
              description: `Background agent ${index}`,
              model: "haiku",
              startedAt,
              status: "pending",
              taskStatus: "running",
              taskType: "local_agent",
              workflowName: null,
            }),
          )}
          isExpanded={isExpanded}
          onToggle={() => setIsExpanded((value) => !value)}
          onStop={() => {}}
        />
      );
    }
    render(<Card />);
    expect(
      screen.getByRole("button", {
        name: "Running 3 background agents: Background agent 1",
      }),
    ).not.toBeNull();
    expect(screen.queryByText("Background agent 2")).toBeNull();
    expect(setInterval).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getByText("Background agent 2")).not.toBeNull();
    expect(setInterval).toHaveBeenCalledTimes(1);
  });
});
