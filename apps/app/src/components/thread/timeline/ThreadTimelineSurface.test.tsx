// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BottomAnchorContext } from "@/components/ui/bottom-anchored-scroll-body.js";
import { conversationRow } from "@/test/fixtures/thread-timeline-rows";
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
    const intersectionCallbacks: IntersectionObserverCallback[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          intersectionCallbacks.push(callback);
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    const emitLatestSentinelIntersection = () => {
      act(() => {
        intersectionCallbacks.at(-1)?.(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          {} as IntersectionObserver,
        );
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

    expect(screen.getByText("Thinking…")).not.toBeNull();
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
