import { Command } from "commander";
import { action } from "../../action.js";
import { createCliBbSdk } from "../../client.js";
import { columnWidths, printBorderlessTable } from "../../table.js";
import { outputJson, reportOperation } from "../../command-result.js";
import { requireThreadIdOrSelf } from "../helpers.js";

interface ThreadBackgroundOptions {
  json?: boolean;
  self?: boolean;
}

function lastOutputLine(output: string | null): string {
  if (output === null) return "";
  const lines = output.split("\n").filter((line) => line.trim().length > 0);
  return lines.at(-1) ?? "";
}

export function registerBackgroundCommands(
  parent: Command,
  getUrl: () => string,
): void {
  const background = parent
    .command("background [id]")
    .description(
      "List the background commands still running in a thread, with their task ids, command lines, and latest output",
    )
    .option("--self", "Target the current thread (from BB_THREAD_ID)")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(async (id: string | undefined, opts: ThreadBackgroundOptions) => {
        const threadId = requireThreadIdOrSelf(id, opts);
        const sdk = createCliBbSdk(getUrl());
        const { commands } = await sdk.threads.backgroundCommands({
          threadId,
        });
        if (outputJson(opts, { threadId, commands })) return;
        if (commands.length === 0) {
          console.log(`Thread ${threadId} has no running background commands`);
          return;
        }
        const tableRows = commands.map((task) => [
          task.itemId,
          task.command ?? task.description,
          lastOutputLine(task.output),
        ]);
        printBorderlessTable(
          {
            head: ["Task", "Command", "Last output"],
            colWidths: columnWidths(
              [["Task", "Command", "Last output"], ...tableRows],
              [12, 40, 20],
            ),
          },
          tableRows,
        );
      }),
    );

  background
    .command("move <callId> [id]")
    .description(
      "Move a running foreground command to the background by its timeline call id; the turn continues and the agent is notified when the command exits",
    )
    .option("--self", "Target the current thread (from BB_THREAD_ID)")
    .option("--json", "Print machine-readable JSON output")
    .action(
      action(
        async (
          callId: string,
          id: string | undefined,
          opts: ThreadBackgroundOptions,
        ) => {
          const threadId = requireThreadIdOrSelf(id, opts);
          const sdk = createCliBbSdk(getUrl());
          const result = await sdk.threads.backgroundCommand({
            threadId,
            callId,
          });
          reportOperation(
            opts,
            { ...result, threadId, callId },
            {
              complete: `Moved command ${callId} to the background in thread ${threadId}`,
              inProgress: `Command ${callId} in thread ${threadId} is still moving to the background`,
            },
          );
        },
      ),
    );
}
