import { turnScope } from "@bb/domain";
import { describe, expect, it } from "vitest";
import { registerHostRpcResponder } from "../helpers/host-rpc.js";
import { readJson } from "../helpers/json.js";
import {
  seedEnvironment,
  seedEvent,
  seedHostSession,
  seedProjectWithSource,
  seedThread,
} from "../helpers/seed.js";
import { withTestHarness, type TestAppHarness } from "../helpers/test-app.js";

const BACKGROUNDABLE_CALL_ID = "toolu_01ForegroundBash";
const PINNED_CALL_ID = "toolu_01PinnedBash";

function seedRunningCommands(harness: TestAppHarness) {
  const { host, session } = seedHostSession(harness.deps);
  const { project } = seedProjectWithSource(harness.deps, {
    hostId: host.id,
  });
  const environment = seedEnvironment(harness.deps, {
    hostId: host.id,
    projectId: project.id,
  });
  const thread = seedThread(harness.deps, {
    environmentId: environment.id,
    projectId: project.id,
    providerId: "claude-code",
    status: "active",
  });
  [
    { id: BACKGROUNDABLE_CALL_ID, backgroundable: true },
    { id: PINNED_CALL_ID, backgroundable: false },
  ].forEach((command, index) => {
    seedEvent(harness.deps, {
      threadId: thread.id,
      environmentId: environment.id,
      providerThreadId: "provider-thread-1",
      sequence: index + 1,
      type: "item/started",
      scope: turnScope("turn-1"),
      data: {
        providerThreadId: "provider-thread-1",
        item: {
          type: "commandExecution",
          id: command.id,
          command: "sleep 600",
          cwd: "/workspace",
          status: "pending",
          approvalStatus: null,
          ...(command.backgroundable ? { backgroundable: true as const } : {}),
        },
      },
    });
  });
  return { environment, host, session, thread };
}

function moveRequest(
  harness: TestAppHarness,
  threadId: string,
  callId: string,
): Promise<Response> {
  return Promise.resolve(
    harness.app.request(
      `/api/v1/threads/${threadId}/commands/${callId}/background`,
      { method: "POST" },
    ),
  );
}

describe("public thread command background route", () => {
  it("moves a running command its provider marked backgroundable through the thread's host", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedRunningCommands(harness);
      const responder = registerHostRpcResponder(harness, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        handle: ({ command }) => {
          expect(command).toEqual({
            type: "thread.tool_call.background",
            environmentId: fixture.environment.id,
            threadId: fixture.thread.id,
            itemId: BACKGROUNDABLE_CALL_ID,
          });
          return { ok: true, result: { backgrounded: true } };
        },
      });

      const response = await moveRequest(
        harness,
        fixture.thread.id,
        BACKGROUNDABLE_CALL_ID,
      );

      expect(response.status).toBe(200);
      await expect(readJson(response)).resolves.toEqual({
        ok: true,
        progress: "complete",
      });
      expect(responder.requests).toHaveLength(1);
    });
  });

  it("refuses a running command the provider did not mark backgroundable without asking the host", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedRunningCommands(harness);
      const responder = registerHostRpcResponder(harness, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        handle: () => ({ ok: true, result: { backgrounded: true } }),
      });

      const response = await moveRequest(
        harness,
        fixture.thread.id,
        PINNED_CALL_ID,
      );

      expect(response.status).toBe(409);
      expect(responder.requests).toHaveLength(0);
    });
  });

  it("answers 404 for a command that is not running", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedRunningCommands(harness);
      const responder = registerHostRpcResponder(harness, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        handle: () => ({ ok: true, result: { backgrounded: true } }),
      });

      const response = await moveRequest(
        harness,
        fixture.thread.id,
        "unknown-call",
      );

      expect(response.status).toBe(404);
      expect(responder.requests).toHaveLength(0);
    });
  });

  it("reports a conflict when the provider no longer runs the command in the foreground", async () => {
    await withTestHarness(async (harness) => {
      const fixture = seedRunningCommands(harness);
      registerHostRpcResponder(harness, {
        hostId: fixture.host.id,
        sessionId: fixture.session.id,
        handle: () => ({ ok: true, result: { backgrounded: false } }),
      });

      const response = await moveRequest(
        harness,
        fixture.thread.id,
        BACKGROUNDABLE_CALL_ID,
      );

      expect(response.status).toBe(409);
    });
  });
});
