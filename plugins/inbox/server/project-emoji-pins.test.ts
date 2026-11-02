import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it, vi } from "vitest";
import plugin from "../server.js";
import { autoProjectEmoji } from "../shared/project-emoji.js";
import {
  EMOJI_IMPORT_KEY,
  PROJECT_EMOJI_PLUGIN_ID,
} from "./project-emoji-pins.js";

const PROJECTS = [
  { id: "prj_local", name: "scratch", gitRemoteUrl: null },
  {
    id: "prj_gh",
    name: "widgets",
    gitRemoteUrl: "git@github.com:acme/widgets.git",
  },
  { id: "prj_twin_a", name: "twin", gitRemoteUrl: null },
  { id: "prj_twin_b", name: "Twin", gitRemoteUrl: null },
];

type Assignment = {
  projectId: string;
  emoji: string;
  source: "manual" | "auto";
};

function setup(
  options: {
    installed?: boolean;
    assignments?: Assignment[];
    listFails?: boolean;
  } = {},
) {
  const callRpc = vi.fn(
    async (input: {
      pluginId: string;
      method: string;
      outputSchema: { parse(value: unknown): unknown };
    }) => {
      if (options.listFails === true) throw new Error("plugin is not running");
      return input.outputSchema.parse({
        assignments: options.assignments ?? [],
        colors: [],
      });
    },
  );
  const host = createFakePluginHost({
    pluginId: "bb--inbox",
    sdk: {
      system: {
        uiPreferences: {
          list: async () => ({ preferences: {} }),
          set: async (input: { key: string; value: unknown }) => ({
            key: input.key,
            revision: 1,
            value: input.value,
          }),
        },
      },
      projects: { list: async () => PROJECTS },
      plugins: {
        list: async () => ({
          plugins:
            options.installed === false
              ? []
              : [{ id: PROJECT_EMOJI_PLUGIN_ID }],
        }),
        callRpc,
      },
    },
  });
  const pngFetch = vi.fn(
    async () =>
      new Response(new Uint8Array([137, 80, 78, 71]), {
        status: 200,
        headers: { "content-type": "image/png" },
      }),
  );
  const start = async () => {
    await plugin(host.bb, pngFetch);
    await vi.waitFor(async () =>
      expect(await host.bb.storage.kv.get(EMOJI_IMPORT_KEY)).toBe(
        options.listFails === true ? undefined : true,
      ),
    );
  };
  const icons = async () =>
    (
      (await host.harness.behavior.callRpc("projectIcons", null)) as {
        icons: Record<
          string,
          {
            avatarUrl: string | null;
            pinnedEmoji: string | null;
            autoEmoji: string;
          }
        >;
      }
    ).icons;
  const cli = (argv: string[]) => host.harness.behavior.runCli(argv, {});
  return { ...host, callRpc, start, icons, cli };
}

describe("project emoji pins", () => {
  it("imports only pinned emoji from the project-emoji plugin, once", async () => {
    const ctx = setup({
      assignments: [
        { projectId: "prj_local", emoji: "🐙", source: "manual" },
        { projectId: "prj_gh", emoji: "🧪", source: "auto" },
        { projectId: "prj_twin_a", emoji: "not emoji", source: "manual" },
      ],
    });
    await ctx.start();
    await vi.waitFor(async () =>
      expect((await ctx.icons()).prj_local?.pinnedEmoji).toBe("🐙"),
    );
    const icons = await ctx.icons();
    expect(icons.prj_gh?.pinnedEmoji).toBeNull();
    expect(icons.prj_twin_a?.pinnedEmoji).toBeNull();
    expect(ctx.callRpc).toHaveBeenCalledWith(
      expect.objectContaining({
        pluginId: PROJECT_EMOJI_PLUGIN_ID,
        method: "list",
      }),
    );

    await ctx.cli(["emoji", "reset", "prj_local"]);
    const next = await ctx.harness.lifecycle.reload((bb) =>
      plugin(bb, vi.fn()),
    );
    const reloaded = (await next.harness.behavior.callRpc(
      "projectIcons",
      null,
    )) as {
      icons: Record<string, { pinnedEmoji: string | null }>;
    };
    expect(reloaded.icons.prj_local?.pinnedEmoji).toBeNull();
    expect(ctx.callRpc).toHaveBeenCalledTimes(1);
  });

  it("marks the import done when the project-emoji plugin is not installed", async () => {
    const ctx = setup({ installed: false });
    await ctx.start();
    expect(ctx.callRpc).not.toHaveBeenCalled();
  });

  it("retries the import on the next start when the plugin cannot answer", async () => {
    const ctx = setup({ listFails: true });
    await ctx.start();
    await vi.waitFor(() => expect(ctx.callRpc).toHaveBeenCalledTimes(1));
    expect(await ctx.bb.storage.kv.get(EMOJI_IMPORT_KEY)).toBeUndefined();
  });

  it("reports avatar, automatic emoji and pins per project", async () => {
    const ctx = setup({ installed: false });
    await ctx.start();
    await ctx.icons();
    await vi.waitFor(async () =>
      expect((await ctx.icons()).prj_gh?.avatarUrl).toMatch(
        /^data:image\/png;base64,/,
      ),
    );
    const icons = await ctx.icons();
    expect(icons.prj_local).toEqual({
      avatarUrl: null,
      pinnedEmoji: null,
      autoEmoji: autoProjectEmoji("prj_local"),
    });
    await ctx.harness.behavior.callRpc("setProjectEmoji", {
      projectId: "prj_gh",
      emoji: "🚀",
    });
    expect((await ctx.icons()).prj_gh?.pinnedEmoji).toBe("🚀");
    await expect(
      ctx.harness.behavior.callRpc("setProjectEmoji", {
        projectId: "prj_gh",
        emoji: "ab",
      }),
    ).rejects.toThrow(/single emoji/);
    await ctx.harness.behavior.callRpc("setProjectEmoji", {
      projectId: "prj_gh",
      emoji: null,
    });
    expect((await ctx.icons()).prj_gh?.pinnedEmoji).toBeNull();
  });
});

describe("bb inbox emoji", () => {
  it("sets by id or name, lists the source and resets", async () => {
    const ctx = setup({ installed: false });
    await ctx.start();
    const set = await ctx.cli(["emoji", "set", "scratch", "🐙"]);
    expect(set).toMatchObject({
      exitCode: 0,
      stdout: "Pinned 🐙 for scratch (prj_local)\n",
    });
    expect(ctx.harness.realtimeSignals.length).toBeGreaterThan(0);

    const listed = (await ctx.cli(["emoji", "list"])).stdout;
    expect(listed).toContain("🐙\tpinned\tprj_local\tscratch\n");
    expect(listed).toContain(
      `${autoProjectEmoji("prj_twin_a")}\tauto\tprj_twin_a\ttwin\n`,
    );

    expect((await ctx.cli(["emoji", "reset", "prj_local"])).stdout).toBe(
      "Removed the pinned emoji for scratch (prj_local)\n",
    );
    expect((await ctx.cli(["emoji", "reset", "prj_local"])).stdout).toBe(
      "scratch (prj_local) had no pinned emoji\n",
    );
    expect((await ctx.cli(["emoji", "list"])).stdout).toContain(
      "\tauto\tprj_local\tscratch\n",
    );
  });

  it("rejects an ambiguous name, an unknown project and a non-emoji", async () => {
    const ctx = setup({ installed: false });
    await ctx.start();
    const twin = await ctx.cli(["emoji", "set", "twin", "🐙"]);
    expect(twin.exitCode).toBe(1);
    expect(twin.stderr).toContain("More than one project is named twin");
    const missing = await ctx.cli(["emoji", "reset", "nope"]);
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("No project with id or name nope");
    const word = await ctx.cli(["emoji", "set", "prj_local", "rocket"]);
    expect(word.exitCode).toBe(1);
    expect(word.stderr).toContain("rocket is not a single emoji.");
    expect((await ctx.cli(["emoji", "list"])).stdout).not.toContain("pinned");
  });
});
