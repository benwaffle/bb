import { describe, expect, it } from "vitest";
import { buildTimelineViewRows } from "@bb/thread-view";
import {
  ECHO_RECEIPT_PRESENTATION,
  commandRow,
  conversationRow,
  delegationRow,
  extensionRow,
  fileReadRow,
  imageViewRow,
  searchRow,
  systemRow,
  workflowRow,
} from "@/test/fixtures/thread-timeline-rows";
import {
  collectTimelineAutoExpansionRowIds,
  isRowExpandable,
} from "@bb/client-core";

interface CollectAutoExpandedIdsArgs {
  rows: ReturnType<typeof buildTimelineViewRows>;
  scopeActive: boolean;
}

function collectAutoExpandedIds({
  rows,
  scopeActive,
}: CollectAutoExpandedIdsArgs): Set<string> {
  const { liveExpandedRowIds, terminalFrontierRowIds } =
    collectTimelineAutoExpansionRowIds({
      rows,
      scopeActive,
    });
  return new Set([...liveExpandedRowIds, ...terminalFrontierRowIds]);
}

const extensionPresentation = {
  ...ECHO_RECEIPT_PRESENTATION,
  icon: { glyph: "Check" },
};

describe("isRowExpandable", () => {
  it.each([
    {
      label: "an error-only degraded workflow row",
      row: workflowRow({
        error: "agent abandoned: user requested retry on all 3 attempts",
        status: "error",
        taskStatus: "failed",
      }),
      expandable: true,
    },
    {
      label: "a degraded workflow row without workflow, summary, or error",
      row: workflowRow({ status: "pending", taskStatus: "running" }),
      expandable: false,
    },
    ...[undefined, "", "   ", "\n\t "].map((detail) => ({
      label: `an extension row with detail ${JSON.stringify(detail)}`,
      row: extensionRow({
        presentation: { ...extensionPresentation, detail },
      }),
      expandable: false,
    })),
    {
      label: "an extension row with detail text",
      row: extensionRow({
        presentation: { ...extensionPresentation, detail: "Echoed **2**" },
      }),
      expandable: true,
    },
    {
      label: "a search row",
      row: searchRow({ mode: "content", query: "TODO", path: "src" }),
      expandable: true,
    },
    {
      label: "a file-read row",
      row: fileReadRow({ path: "src/index.ts" }),
      expandable: true,
    },
    {
      label: "a command row summarized by an exploration intent",
      row: commandRow({
        command: "ls src",
        activityIntents: [
          { type: "list_files", command: "ls src", path: "src" },
        ],
      }),
      expandable: true,
    },
  ])("treats $label as expandable: $expandable", ({ row, expandable }) => {
    expect(isRowExpandable(row)).toBe(expandable);
  });
});

describe("collectTimelineAutoExpansionRowIds", () => {
  it("returns no auto-expanded ids when the scope is inactive", () => {
    const rows = buildTimelineViewRows([
      commandRow({
        id: "command-1",
        command: "pnpm test",
        output: "first output",
        sourceSeqStart: 1,
        status: "pending",
      }),
    ]);

    const ids = collectAutoExpandedIds({
      rows,
      scopeActive: false,
    });

    expect(Array.from(ids)).toEqual([]);
  });

  it("auto-expands a trailing bundle in an active scope without expanding its children", () => {
    const rows = buildTimelineViewRows([
      commandRow({
        id: "command-pending-1",
        command: "pnpm test",
        sourceSeqStart: 1,
        status: "pending",
      }),
      commandRow({
        id: "command-pending-2",
        command: "pnpm lint",
        sourceSeqStart: 2,
        status: "pending",
      }),
    ]);

    expect(rows).toHaveLength(1);
    const bundle = rows[0];
    if (!bundle || bundle.kind !== "bundle-summary") {
      throw new Error("expected the trailing row to be a bundle-summary");
    }

    const ids = collectAutoExpandedIds({
      rows,
      scopeActive: true,
    });

    expect(Array.from(ids)).toEqual([bundle.id]);
    for (const child of bundle.children) {
      expect(ids.has(child.id)).toBe(false);
    }
  });

  it("leaves a rolled-up open step closed, so a running turn reads as one line", () => {
    const rows = buildTimelineViewRows(
      [
        commandRow({
          id: "command-done",
          command: "pnpm test",
          sourceSeqStart: 1,
        }),
        delegationRow({
          id: "script-running",
          sourceSeqStart: 2,
          status: "pending",
        }),
      ],
      { rollUpOpenStep: true },
    );
    expect(rows.map((row) => row.kind)).toEqual(["bundle-summary"]);
    expect(collectAutoExpandedIds({ rows, scopeActive: true }).size).toBe(0);
  });

  it("auto-expands a trailing pending system row with detail in an active scope", () => {
    const rows = buildTimelineViewRows([
      systemRow({
        id: "system-with-detail",
        detail: "provider transcript",
        status: "pending",
      }),
    ]);

    const ids = collectAutoExpandedIds({
      rows,
      scopeActive: true,
    });

    expect(Array.from(ids)).toEqual(["system-with-detail"]);
  });

  it("does not live-auto-expand a completed system row with detail in an active scope", () => {
    const rows = buildTimelineViewRows([
      systemRow({
        id: "completed-system-with-detail",
        detail: "completed transcript",
        status: "completed",
      }),
    ]);

    const { liveExpandedRowIds, terminalFrontierRowIds } =
      collectTimelineAutoExpansionRowIds({
        rows,
        scopeActive: true,
      });

    expect(Array.from(liveExpandedRowIds)).toEqual([]);
    expect(Array.from(terminalFrontierRowIds)).toEqual([]);
  });

  it("does not auto-expand a terminal system error after a follow-up makes the scope active", () => {
    const rows = buildTimelineViewRows([
      systemRow({
        id: "provider-rate-limit",
        detail:
          "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again later.",
        status: "error",
        systemKind: "error",
        title: "Provider rate limit reached",
        sourceSeqStart: 1,
      }),
      conversationRow({
        id: "follow-up",
        role: "user",
        text: "please keep going",
        sourceSeqStart: 2,
        turnRequest: { isGrouped: false, kind: "message", status: "accepted" },
      }),
    ]);

    const ids = collectAutoExpandedIds({
      rows,
      scopeActive: true,
    });

    expect(Array.from(ids)).toEqual([]);
  });

  it("auto-expands a terminal system error when it is the tail row after the turn ends", () => {
    const rows = buildTimelineViewRows([
      systemRow({
        id: "provider-rate-limit",
        detail:
          "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again later.",
        status: "error",
        systemKind: "error",
        title: "Provider rate limit reached",
      }),
    ]);

    const ids = collectAutoExpandedIds({
      rows,
      scopeActive: false,
    });

    expect(Array.from(ids)).toEqual(["provider-rate-limit"]);
  });

  it("auto-expands a pending delegation child terminal system error as a terminal frontier", () => {
    const rows = buildTimelineViewRows([
      delegationRow({
        id: "pending-delegation-with-terminal-error",
        status: "pending",
        childRows: [
          commandRow({
            id: "nested-command",
            command: "pnpm test",
            output: "command output",
            sourceSeqStart: 1,
          }),
          systemRow({
            id: "nested-provider-error",
            detail: "Provider rate limit reached",
            status: "error",
            systemKind: "error",
            title: "Provider error",
            sourceSeqStart: 2,
          }),
        ],
      }),
    ]);

    const { liveExpandedRowIds, terminalFrontierRowIds } =
      collectTimelineAutoExpansionRowIds({
        rows,
        scopeActive: false,
      });

    expect(Array.from(terminalFrontierRowIds)).toEqual([
      "nested-provider-error",
    ]);
    expect(Array.from(liveExpandedRowIds)).toEqual([]);
  });

  it("does not auto-expand a trailing command row in an active scope", () => {
    const rows = buildTimelineViewRows([
      commandRow({
        id: "command-1",
        command: "pnpm test",
        output: "first output",
        sourceSeqStart: 1,
        status: "pending",
      }),
    ]);

    const ids = collectAutoExpandedIds({
      rows,
      scopeActive: true,
    });

    expect(Array.from(ids)).toEqual([]);
  });

  it("auto-expands a trailing image view row in an active scope", () => {
    const rows = buildTimelineViewRows([
      imageViewRow({
        id: "image-view-1",
        sourceSeqStart: 1,
        status: "pending",
      }),
    ]);

    const ids = collectAutoExpandedIds({
      rows,
      scopeActive: true,
    });

    expect(Array.from(ids)).toEqual(["image-view-1"]);
  });

  it("auto-expands a trailing completed image view row in an active scope", () => {
    const rows = buildTimelineViewRows([
      imageViewRow({
        durationMs: 500,
        id: "image-view-1",
        sourceSeqStart: 1,
        status: "completed",
      }),
    ]);

    const ids = collectAutoExpandedIds({
      rows,
      scopeActive: true,
    });

    expect(Array.from(ids)).toEqual(["image-view-1"]);
  });

  it("does not auto-expand a displaced completed bundle in an active scope", () => {
    const rows = buildTimelineViewRows([
      commandRow({
        id: "command-1",
        command: "pnpm test",
        sourceSeqStart: 1,
      }),
      commandRow({
        id: "command-2",
        command: "pnpm lint",
        sourceSeqStart: 2,
      }),
      commandRow({
        id: "explore-1",
        command: "cat src/app.ts",
        activityIntents: [
          {
            type: "read",
            command: "cat src/app.ts",
            name: "app.ts",
            path: "src/app.ts",
          },
        ],
        sourceSeqStart: 3,
      }),
      commandRow({
        id: "explore-2",
        command: "cat src/other.ts",
        activityIntents: [
          {
            type: "read",
            command: "cat src/other.ts",
            name: "other.ts",
            path: "src/other.ts",
          },
        ],
        sourceSeqStart: 4,
      }),
    ]);

    expect(rows).toHaveLength(2);
    const [displaced, trailing] = rows;
    if (!displaced || displaced.kind !== "bundle-summary") {
      throw new Error("expected the first row to be a bundle-summary");
    }
    if (!trailing || trailing.kind !== "bundle-summary") {
      throw new Error("expected the trailing row to be a bundle-summary");
    }

    const ids = collectAutoExpandedIds({
      rows,
      scopeActive: true,
    });

    expect(ids.has(trailing.id)).toBe(true);
    expect(ids.has(displaced.id)).toBe(false);
  });

  it("does not auto-expand anything when an assistant message is the frontier", () => {
    const rows = buildTimelineViewRows([
      commandRow({
        id: "command-pending-1",
        command: "pnpm test",
        sourceSeqStart: 1,
        status: "pending",
      }),
      commandRow({
        id: "command-pending-2",
        command: "pnpm lint",
        sourceSeqStart: 2,
        status: "pending",
      }),
      conversationRow({
        id: "assistant-final",
        role: "assistant",
        text: "All done.",
      }),
    ]);

    const ids = collectAutoExpandedIds({
      rows,
      scopeActive: true,
    });

    expect(Array.from(ids)).toEqual([]);
  });

  it("looks past trailing user conversation rows when finding the frontier", () => {
    const rows = buildTimelineViewRows([
      commandRow({
        id: "command-pending-1",
        command: "pnpm test",
        sourceSeqStart: 1,
        status: "pending",
      }),
      commandRow({
        id: "command-pending-2",
        command: "pnpm lint",
        sourceSeqStart: 2,
        status: "pending",
      }),
      conversationRow({
        id: "pending-steer-1",
        role: "user",
        text: "Keep this in mind",
        turnRequest: { isGrouped: false, kind: "steer", status: "pending" },
      }),
    ]);

    const bundle = rows.find((row) => row.kind === "bundle-summary");
    if (!bundle) {
      throw new Error("expected a bundle-summary row in the view");
    }

    const ids = collectAutoExpandedIds({
      rows,
      scopeActive: true,
    });

    expect(ids.has(bundle.id)).toBe(true);
  });

  it("does not auto-expand a pending delegation's frontier on an idle thread", () => {
    const rows = buildTimelineViewRows([
      delegationRow({
        id: "idle-pending-delegation",
        status: "pending",
        childRows: [
          commandRow({
            id: "nested-pending-command",
            command: "pnpm test",
            output: "still running",
            sourceSeqStart: 50,
            status: "pending",
          }),
        ],
      }),
    ]);

    const ids = collectAutoExpandedIds({
      rows,
      scopeActive: false,
    });

    expect(Array.from(ids)).toEqual([]);
  });

  it("auto-expands a pending delegation's frontier when the top-level scope is active", () => {
    const rows = buildTimelineViewRows([
      delegationRow({
        id: "active-pending-delegation",
        status: "pending",
        childRows: [
          commandRow({
            id: "nested-pending-command",
            command: "pnpm test",
            output: "still running",
            sourceSeqStart: 50,
            status: "pending",
          }),
        ],
      }),
    ]);

    const ids = collectAutoExpandedIds({
      rows,
      scopeActive: true,
    });

    expect(ids.has("active-pending-delegation")).toBe(true);
    expect(ids.has("nested-pending-command")).toBe(false);
  });

  describe("running background delegations", () => {
    function backgroundAgent(id: string, seq: number) {
      return delegationRow({
        id,
        background: true,
        status: "pending",
        output: "",
        seq,
        childRows: [
          commandRow({
            id: `${id}-done`,
            command: "pnpm test",
            seq: seq + 100,
          }),
          commandRow({
            id: `${id}-running`,
            command: "pnpm test",
            seq: seq + 101,
            status: "pending",
          }),
        ],
      });
    }

    const activeTurnRows = () =>
      buildTimelineViewRows([
        commandRow({ id: "command-1", command: "pnpm test", seq: 1 }),
        commandRow({ id: "command-2", command: "pnpm test", seq: 2 }),
        backgroundAgent("agent-1", 3),
        commandRow({ id: "command-3", command: "pnpm test", seq: 4 }),
        backgroundAgent("agent-2", 5),
        conversationRow({
          id: "assistant",
          role: "assistant",
          seq: 6,
          text: "Still surveying.",
        }),
        commandRow({
          id: "command-4",
          command: "pnpm test",
          seq: 7,
          status: "pending",
        }),
      ]);

    it.each([true, false])(
      "keeps every running background agent open when the scope active is %s",
      (scopeActive) => {
        const { liveExpandedRowIds } = collectTimelineAutoExpansionRowIds({
          rows: activeTurnRows(),
          scopeActive,
        });

        expect(liveExpandedRowIds.has("agent-1")).toBe(true);
        expect(liveExpandedRowIds.has("agent-2")).toBe(true);
      },
    );

    it("treats a running background agent's child rows as an active scope on an idle thread", () => {
      const rows = buildTimelineViewRows([
        delegationRow({
          id: "agent",
          background: true,
          status: "pending",
          output: "",
          childRows: [
            delegationRow({
              id: "nested-agent",
              status: "pending",
              output: "",
              seq: 20,
              childRows: [
                commandRow({
                  id: "nested-command",
                  command: "pnpm test",
                  seq: 21,
                }),
              ],
            }),
          ],
        }),
      ]);

      const { liveExpandedRowIds } = collectTimelineAutoExpansionRowIds({
        rows,
        scopeActive: false,
      });

      expect([...liveExpandedRowIds].sort()).toEqual(["agent", "nested-agent"]);
    });

    it("stops holding a background agent open once it settles", () => {
      const rows = buildTimelineViewRows([
        delegationRow({
          id: "agent",
          background: true,
          status: "completed",
        }),
        conversationRow({
          id: "assistant",
          role: "assistant",
          seq: 9,
          text: "Still surveying.",
        }),
      ]);

      const { liveExpandedRowIds } = collectTimelineAutoExpansionRowIds({
        rows,
        scopeActive: false,
      });

      expect(liveExpandedRowIds.size).toBe(0);
    });
  });
});
