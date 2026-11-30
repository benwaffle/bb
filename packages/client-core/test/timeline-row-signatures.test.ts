import { describe, expect, it } from "vitest";
import type { TimelineCommandWorkRow } from "@bb/server-contract";
import { timelineRowRenderSignature } from "../src/timeline/timelineRowSignatures.js";

function settledCommandRow(output: string): TimelineCommandWorkRow {
  return {
    id: "row-command",
    threadId: "thread-1",
    turnId: "turn-1",
    sourceSeqStart: 2,
    sourceSeqEnd: 4,
    startedAt: 1,
    createdAt: 1,
    kind: "work",
    workKind: "command",
    status: "completed",
    callId: "toolu_bash",
    command: "for i in $(seq 1 100); do echo tick $i; sleep 1; done",
    description: null,
    cwd: "/workspace",
    source: null,
    output,
    exitCode: 0,
    completedAt: 2,
    approvalStatus: null,
    backgroundable: false,
    activityIntents: [],
  };
}

describe("timelineRowRenderSignature", () => {
  it("changes when a settled command row's mirrored background output grows", () => {
    expect(timelineRowRenderSignature(settledCommandRow("tick 1\n"))).not.toBe(
      timelineRowRenderSignature(settledCommandRow("tick 1\ntick 2\n")),
    );
  });
});
