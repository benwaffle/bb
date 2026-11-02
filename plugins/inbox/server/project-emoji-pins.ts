import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { parseEmoji } from "../shared/project-emoji.js";

export const EMOJI_PIN_KEY_PREFIX = "project-emoji:";
export const EMOJI_IMPORT_KEY = "project-emoji-import:v1";
export const PROJECT_EMOJI_PLUGIN_ID = "project-emoji";

type Kv = BbPluginApi["storage"]["kv"];

function pinKey(projectId: string): string {
  return `${EMOJI_PIN_KEY_PREFIX}${projectId}`;
}

export interface ProjectEmojiPins {
  list(): Promise<Map<string, string>>;
  set(projectId: string, emoji: string): Promise<void>;
  reset(projectId: string): Promise<boolean>;
}

export function createProjectEmojiPins(kv: Kv): ProjectEmojiPins {
  return {
    async list() {
      const keys = await kv.list(EMOJI_PIN_KEY_PREFIX);
      const pins = new Map<string, string>();
      for (const key of keys) {
        const value = await kv.get<unknown>(key);
        const emoji = typeof value === "string" ? parseEmoji(value) : null;
        if (emoji !== null)
          pins.set(key.slice(EMOJI_PIN_KEY_PREFIX.length), emoji);
      }
      return pins;
    },
    async set(projectId, emoji) {
      await kv.set(pinKey(projectId), emoji);
    },
    async reset(projectId) {
      const key = pinKey(projectId);
      const existed = (await kv.get<unknown>(key)) !== undefined;
      await kv.delete(key);
      return existed;
    },
  };
}

const projectEmojiListSchema = z.object({
  assignments: z.array(
    z.object({
      projectId: z.string(),
      emoji: z.string(),
      source: z.enum(["manual", "auto"]),
    }),
  ),
});

export type ImportOutcome =
  | { kind: "already-imported" }
  | { kind: "not-installed" }
  | { kind: "imported"; count: number }
  | { kind: "failed"; message: string };

export async function importProjectEmojiPins(
  bb: BbPluginApi,
  pins: ProjectEmojiPins,
): Promise<ImportOutcome> {
  if ((await bb.storage.kv.get<boolean>(EMOJI_IMPORT_KEY)) === true) {
    return { kind: "already-imported" };
  }
  const { plugins } = await bb.sdk.plugins.list();
  if (!plugins.some((plugin) => plugin.id === PROJECT_EMOJI_PLUGIN_ID)) {
    await bb.storage.kv.set(EMOJI_IMPORT_KEY, true);
    return { kind: "not-installed" };
  }
  let assignments: z.infer<typeof projectEmojiListSchema>["assignments"];
  try {
    ({ assignments } = await bb.sdk.plugins.callRpc({
      pluginId: PROJECT_EMOJI_PLUGIN_ID,
      method: "list",
      input: null,
      outputSchema: projectEmojiListSchema,
    }));
  } catch (error) {
    return {
      kind: "failed",
      message: error instanceof Error ? error.message : String(error),
    };
  }
  const existing = await pins.list();
  let count = 0;
  for (const assignment of assignments) {
    if (assignment.source !== "manual" || existing.has(assignment.projectId))
      continue;
    const emoji = parseEmoji(assignment.emoji);
    if (emoji === null) continue;
    await pins.set(assignment.projectId, emoji);
    count += 1;
  }
  await bb.storage.kv.set(EMOJI_IMPORT_KEY, true);
  return { kind: "imported", count };
}
