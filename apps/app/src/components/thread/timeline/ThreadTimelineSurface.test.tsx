// @vitest-environment jsdom

import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { BottomAnchorContext } from "@/components/ui/bottom-anchored-scroll-body.js";
import {
  conversationRow,
  systemRow,
  toolRow,
} from "@/test/fixtures/thread-timeline-rows";
import { ThreadTimelineSurface } from "./ThreadTimelineSurface";
import { createInertScrollPositionKeeper } from "@/test/scroll-position-keeper";

vi.mock("@/hooks/queries/system-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/queries/system-queries")>()),
  useSystemConfig: () => ({ data: undefined }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("ThreadTimelineSurface load-older control", () => {
  it("resumes auto-loading after a context boundary replaces a timeline whose older page failed", async () => {
    const observers = new Set<{
      callback: IntersectionObserverCallback;
      targets: Set<Element>;
    }>();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        private readonly entry = {
          callback: (() => {}) as IntersectionObserverCallback,
          targets: new Set<Element>(),
        };
        constructor(callback: IntersectionObserverCallback) {
          this.entry.callback = callback;
          observers.add(this.entry);
        }
        observe(target: Element): void {
          this.entry.targets.add(target);
        }
        unobserve(target: Element): void {
          this.entry.targets.delete(target);
        }
        disconnect(): void {
          this.entry.targets.clear();
          observers.delete(this.entry);
        }
      },
    );
    const emitLatestSentinelIntersection = () => {
      act(() => {
        for (const observer of observers) {
          if (observer.targets.size === 0) continue;
          observer.callback(
            [...observer.targets].map(
              (target) =>
                ({ target, isIntersecting: true }) as IntersectionObserverEntry,
            ),
            {} as IntersectionObserver,
          );
        }
      });
    };
    const scrollElement = document.createElement("div");
    vi.spyOn(scrollElement, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 100, 500),
    );
    const anchor = {
      positionKeeper: createInertScrollPositionKeeper(),
      holdContentPosition: vi.fn(),
      getScrollElement: () => scrollElement,
      isAtBottom: false,
      scrollElementIntoView: vi.fn(),
      scrollToBottom: vi.fn(),
    };
    const onLoadOlderRows = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("Server error"))
      .mockReturnValue(new Promise(() => {}));
    const surface = (contextBoundarySeq: number | null) => (
      <BottomAnchorContext.Provider value={anchor}>
        <ThreadTimelineSurface
          activeThinking={null}
          contextBoundarySeq={contextBoundarySeq}
          hasOlderTimelineRows
          isThreadTimelinePending={false}
          onLoadOlderRows={onLoadOlderRows}
          showOngoingIndicator={false}
          threadId="thread-1"
          threadRuntimeDisplayStatus="idle"
          timelineError={false}
          timelineRows={[]}
        />
      </BottomAnchorContext.Provider>
    );
    const view = render(surface(null));

    emitLatestSentinelIntersection();
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Load older messages" }),
      ).not.toBeNull();
    });

    view.rerender(surface(10));
    expect(screen.getByRole("status")).not.toBeNull();

    emitLatestSentinelIntersection();
    await waitFor(() => {
      expect(onLoadOlderRows).toHaveBeenCalledTimes(2);
    });
  });
});

describe("ThreadTimelineSurface thinking status line", () => {
  function renderSurface(
    props: Partial<Parameters<typeof ThreadTimelineSurface>[0]>,
  ) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const element = (
      nextProps: Partial<Parameters<typeof ThreadTimelineSurface>[0]>,
    ) => (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ThreadTimelineSurface
            activeThinking={null}
            contextBoundarySeq={null}
            isThreadTimelinePending={false}
            showOngoingIndicator={true}
            threadId="thread-1"
            threadRuntimeDisplayStatus="active"
            timelineError={false}
            timelineRows={[]}
            {...nextProps}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const view = render(element(props));
    const topLevelRows = () => {
      const list = view.container.querySelector<HTMLElement>(
        '[data-timeline-row-list="top-level"]',
      );
      if (list === null) {
        throw new Error("Expected top-level timeline row list");
      }
      return within(list);
    };
    return {
      ...view,
      topLevelRows,
      rerenderWith(
        nextProps: Partial<Parameters<typeof ThreadTimelineSurface>[0]>,
      ) {
        view.rerender(element(nextProps));
      },
    };
  }

  it("shows the latest thinking heading in rollup mode and holds it across the post-reasoning gap", () => {
    const user = conversationRow({
      id: "user-1",
      role: "user",
      text: "Check the config",
      seq: 1,
    });
    const doneTool = toolRow({
      id: "tool-1",
      toolName: "codemode",
      toolArgs: { description: "Listing machines" },
      status: "completed",
      seq: 2,
    });
    const completedThought = {
      ...systemRow({
        id: "thought-2",
        systemKind: "operation",
        operationKind: "reasoning",
        title: "Thought",
        detail:
          "**Inspecting config**\n\nChecking files.\n\n**Verifying port settings**\n\nReading env.",
        status: "completed",
        seq: 3,
        startedAt: 1_000,
        completedAt: 2_000,
      }),
      reasoningId: "thread-1:op:reasoning:turn-1:r2",
    };
    const nextTool = {
      ...toolRow({
        id: "tool-2",
        toolName: "codemode",
        toolArgs: { description: "Updating port config" },
        status: "pending",
        seq: 4,
      }),
      presentation: {
        icon: { glyph: "Code" },
        label: {
          pending: "Updating port config",
          completed: "Updating port config",
        },
      },
    };

    const view = renderSurface({
      activeTurnDisplay: "rollup",
      activeThinking: {
        id: "thread-1:op:reasoning:turn-1:r2",
        text: "**Inspecting config**\n\nChecking files.\n\n**Verifying port settings**",
        textLength: 0,
        startedAt: 1_000,
        updatedAt: 1_500,
      },
      timelineRows: [user, doneTool],
    });
    expect(
      view
        .topLevelRows()
        .getByRole("button", { name: "Verifying port settings" }),
    ).toBeTruthy();

    view.rerenderWith({
      activeTurnDisplay: "rollup",
      activeThinking: null,
      timelineRows: [user, doneTool, completedThought],
    });
    expect(
      view
        .topLevelRows()
        .getByRole("button", { name: "Verifying port settings" }),
    ).toBeTruthy();
    expect(
      view.topLevelRows().queryByRole("button", { name: "Working..." }),
    ).toBeNull();

    view.rerenderWith({
      activeTurnDisplay: "rollup",
      activeThinking: null,
      timelineRows: [user, doneTool, completedThought, nextTool],
    });
    expect(
      view
        .topLevelRows()
        .getByRole("button", { name: /^Updating port config/ }),
    ).toBeTruthy();

    view.rerenderWith({
      activeTurnDisplay: "rollup",
      activeThinking: null,
      timelineRows: [
        user,
        doneTool,
        completedThought,
        { ...nextTool, status: "completed" },
      ],
    });
    expect(
      view.topLevelRows().getByRole("button", { name: "Working..." }),
    ).toBeTruthy();
  });

  it("retains the live thinking heading in rollup mode when the settled reasoning detail is deferred", () => {
    const user = conversationRow({
      id: "user-1",
      role: "user",
      text: "Analyze everything",
      seq: 1,
    });
    const doneTool = toolRow({
      id: "tool-1",
      toolName: "codemode",
      toolArgs: { description: "Reading repo" },
      status: "completed",
      seq: 2,
    });
    const deferredThought = {
      ...systemRow({
        id: "thought-deferred",
        systemKind: "operation",
        operationKind: "reasoning",
        title: "Thought",
        detail: null,
        status: "completed",
        seq: 3,
        startedAt: 1_000,
        completedAt: 5_000,
      }),
      reasoningId: "thread-1:op:reasoning:turn-1:big",
      contentDeferred: true as const,
    };

    const view = renderSurface({
      activeTurnDisplay: "rollup",
      activeThinking: {
        id: "thread-1:op:reasoning:turn-1:big",
        text: "**Mapping architecture**\n\nLong analysis...",
        textLength: 0,
        startedAt: 1_000,
        updatedAt: 4_000,
      },
      timelineRows: [user, doneTool],
    });
    expect(
      view.topLevelRows().getByRole("button", { name: "Mapping architecture" }),
    ).toBeTruthy();

    view.rerenderWith({
      activeTurnDisplay: "rollup",
      activeThinking: null,
      timelineRows: [user, doneTool, deferredThought],
    });
    expect(
      view.topLevelRows().getByRole("button", { name: "Mapping architecture" }),
    ).toBeTruthy();
  });

  it("keeps explicit ongoingIndicatorLabel ahead of thinking text and shows headings in non-rollup mode", () => {
    const view = renderSurface({
      activeThinking: {
        id: "thread-1:op:reasoning:turn-1:r1",
        text: "**Preparing test suite**",
        textLength: 0,
        startedAt: 1_000,
        updatedAt: 1_100,
      },
      timelineRows: [
        conversationRow({
          id: "user-1",
          role: "user",
          text: "Run tests",
          seq: 1,
        }),
      ],
    });
    expect(
      screen.getByRole("button", { name: "Preparing test suite" }),
    ).toBeTruthy();

    view.rerenderWith({
      activeThinking: {
        id: "thread-1:op:reasoning:turn-1:r1",
        text: "**Preparing test suite**",
        textLength: 0,
        startedAt: 1_000,
        updatedAt: 1_100,
      },
      ongoingIndicatorLabel: "Compacting context…",
      timelineRows: [
        conversationRow({
          id: "user-1",
          role: "user",
          text: "Run tests",
          seq: 1,
        }),
      ],
    });
    expect(screen.getByText("Compacting context…")).toBeTruthy();
    expect(screen.queryByText("Preparing test suite")).toBeNull();
  });
});

describe("ThreadTimelineSurface thinking token count", () => {
  const loadedRows = [
    conversationRow({ id: "request", role: "user", seq: 1, text: "Go" }),
  ];

  function thinking(text: string, textLength: number) {
    return { id: "thinking-1", text, textLength, startedAt: 1, updatedAt: 2 };
  }

  function surface(activeThinking: ReturnType<typeof thinking> | null) {
    return (
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <ThreadTimelineSurface
            activeThinking={activeThinking}
            contextBoundarySeq={null}
            isThreadTimelinePending={false}
            showOngoingIndicator
            threadId="thinking"
            threadRuntimeDisplayStatus="active"
            timelineError={false}
            timelineRows={loadedRows}
          />
        </QueryClientProvider>
      </MemoryRouter>
    );
  }

  function tokenCountText(): string | null {
    return (
      document.querySelector("[data-thinking-token-count]")?.textContent ?? null
    );
  }

  it("shows an approximate count estimated from the streamed thinking text", () => {
    render(surface(thinking("Planning the change.", 3_400)));

    expect(screen.getByText("Planning the change.")).not.toBeNull();
    expect(tokenCountText()).toBe("~850 summary tokens");
  });

  it("shows no count while thinking has streamed no text", () => {
    render(surface(thinking("", 0)));

    expect(screen.getByText("Thinking…")).not.toBeNull();
    expect(tokenCountText()).toBeNull();
  });

  it("shows no count on the Working indicator", () => {
    render(surface(null));

    expect(screen.getByText("Working...")).not.toBeNull();
    expect(tokenCountText()).toBeNull();
  });

  it("throttles count updates while thinking streams", async () => {
    vi.useFakeTimers();
    try {
      const view = render(surface(thinking("", 400)));
      expect(tokenCountText()).toBe("~100 summary tokens");

      view.rerender(surface(thinking("", 4_800)));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(tokenCountText()).toBe("~1.2k summary tokens");

      view.rerender(surface(thinking("", 8_000)));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      view.rerender(surface(thinking("", 9_000)));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300);
      });
      expect(tokenCountText()).toBe("~1.2k summary tokens");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(tokenCountText()).toBe("~2.2k summary tokens");
    } finally {
      vi.useRealTimers();
    }
  });
});
