import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getInstalledPlugin, type DbConnection } from "@bb/db";
import { createMigratedConnection } from "@bb/db/testing";
import type { Logger } from "@bb/logger";
import { ROOT_PLUGIN_SOURCE_SELECTION } from "@bb/server-contract";
import { createAiServiceRegistry } from "../../../src/services/ai/ai-service-registry.js";
import {
  createPluginService,
  type PluginService,
} from "../../../src/services/plugins/plugin-service.js";
import { createNoopTelemetryService } from "../../../src/services/system/telemetry.js";
import { testLogger } from "../../helpers/test-app.js";

const logger = testLogger as unknown as Logger;
const run = promisify(execFile);

const hasGit = await run("git", ["--version"]).then(
  () => true,
  () => false,
);

function serverSource(marker: string, failAtStartup = false): string {
  return `
    export default function plugin(bb: any) {
      bb.settings.define({
        floor: { type: "string", label: "Floor", default: "60" },
        token: { type: "string", label: "Token", secret: true },
      });
      bb.background.schedule("sweep", "0 * * * *", async () => {});
      (globalThis as any).__replacedSource = "${marker}";
      ${failAtStartup ? 'throw new Error("boom at startup");' : ""}
    }`;
}

async function writePlugin(
  rootDir: string,
  options: { name: string; version: string; source: string },
): Promise<string> {
  await mkdir(rootDir, { recursive: true });
  await writeFile(
    join(rootDir, "package.json"),
    JSON.stringify({
      name: options.name,
      version: options.version,
      bb: {
        name: "Source replacement fixture",
        description: "Plugin source replacement fixture.",
        branding: { icon: "Zap" },
        server: "./server.ts",
      },
    }),
  );
  await writeFile(join(rootDir, "server.ts"), options.source);
  return rootDir;
}

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run("git", args, { cwd });
  return stdout.trim();
}

async function commitRepo(repoDir: string): Promise<string> {
  await git(repoDir, ["init", "-q", "-b", "main"]);
  await git(repoDir, ["config", "user.email", "test@example.com"]);
  await git(repoDir, ["config", "user.name", "Test"]);
  await git(repoDir, ["add", "-A"]);
  await git(repoDir, ["commit", "-qm", "init"]);
  return git(repoDir, ["rev-parse", "HEAD"]);
}

function marker(): unknown {
  return (globalThis as Record<string, unknown>).__replacedSource;
}

describe.skipIf(!hasGit)(
  "plugin source replacement",
  { timeout: 60_000 },
  () => {
    let db: DbConnection;
    let workDir: string;
    let service: PluginService;

    beforeEach(async () => {
      db = createMigratedConnection();
      workDir = await mkdtemp(join(tmpdir(), "bbpsr-"));
      service = createPluginService({
        aiServices: createAiServiceRegistry(),
        telemetry: createNoopTelemetryService(),
        db,
        hub: {
          getDaemonSessionIdForHost: () => null,
          notifyPluginChanged: () => {},
          onWatchedTargets: () => () => {},
          notifyPluginSignal: () => 0,
          notifySystem: () => {},
        },
        logger,
        dataDir: join(workDir, "data"),
        appVersion: "0.9.0",
        loadTimeoutMs: 2000,
      });
    });

    afterEach(async () => {
      await service.stop();
      db.$client.close();
      await rm(workDir, { recursive: true, force: true });
      delete (globalThis as Record<string, unknown>).__replacedSource;
    });

    function schedules(): unknown[] {
      return db.$client
        .prepare("SELECT name FROM plugin_schedules WHERE plugin_id = ?")
        .all("swapped");
    }

    async function expectDataKept(): Promise<void> {
      expect((await service.getSettings("swapped"))?.values).toEqual({
        floor: "1",
        token: { set: true },
      });
      expect(schedules()).toEqual([{ name: "sweep" }]);
      expect(await service.getApi("swapped")?.storage.kv.get("cursor")).toEqual(
        { ts: 42 },
      );
    }

    it("moves a path plugin to git and back, keeps its data, and rolls back a source that fails", async () => {
      const devPath = await writePlugin(
        join(workDir, "dev", "bb-plugin-swapped"),
        {
          name: "bb-plugin-swapped",
          version: "0.1.0",
          source: serverSource("path"),
        },
      );
      const repoDir = await writePlugin(join(workDir, "repo"), {
        name: "bb-plugin-swapped",
        version: "0.2.0",
        source: serverSource("git"),
      });
      const commit = await commitRepo(repoDir);
      const gitSource = `git:${repoDir}@main`;

      await service.install(`path:${devPath}`, ROOT_PLUGIN_SOURCE_SELECTION);
      await service.updateSettings("swapped", { floor: "1", token: "s3cret" });
      await service.getApi("swapped")?.storage.kv.set("cursor", { ts: 42 });

      await expect(
        service.install(gitSource, ROOT_PLUGIN_SOURCE_SELECTION),
      ).rejects.toThrow(
        /already installed from path:.*add --replace-source .* or remove it first/u,
      );
      expect(getInstalledPlugin(db, "swapped")?.sourceKind).toBe("path");

      const moved = await service.replaceSource(
        gitSource,
        ROOT_PLUGIN_SOURCE_SELECTION,
      );
      expect(moved).toMatchObject({
        id: "swapped",
        source: gitSource,
        version: "0.2.0",
        status: "running",
      });
      expect(getInstalledPlugin(db, "swapped")).toMatchObject({
        provenance: "direct",
        sourceKind: "git",
        sourceGitUrl: repoDir,
        gitResolvedCommit: commit,
      });
      expect(marker()).toBe("git");
      await expectDataKept();

      const brokenPath = await writePlugin(
        join(workDir, "broken", "bb-plugin-swapped"),
        {
          name: "bb-plugin-swapped",
          version: "0.3.0",
          source: serverSource("broken", true),
        },
      );
      await expect(
        service.replaceSource(
          `path:${brokenPath}`,
          ROOT_PLUGIN_SOURCE_SELECTION,
        ),
      ).rejects.toThrow(
        /failed to start from path:.*boom at startup.*was kept/u,
      );
      expect(getInstalledPlugin(db, "swapped")).toMatchObject({
        sourceKind: "git",
        gitResolvedCommit: commit,
        version: "0.2.0",
        enabled: true,
      });
      expect(service.list().find((p) => p.id === "swapped")).toMatchObject({
        source: gitSource,
        status: "running",
      });
      expect(marker()).toBe("git");
      await expectDataKept();

      const back = await service.replaceSource(
        `path:${devPath}`,
        ROOT_PLUGIN_SOURCE_SELECTION,
      );
      expect(back).toMatchObject({
        source: `path:${devPath}`,
        version: "0.1.0",
        status: "running",
      });
      expect(marker()).toBe("path");
      await expectDataKept();
    });

    it("refuses a replacement whose source declares a plugin id that is not installed", async () => {
      const devPath = await writePlugin(
        join(workDir, "dev", "bb-plugin-swapped"),
        {
          name: "bb-plugin-swapped",
          version: "0.1.0",
          source: serverSource("path"),
        },
      );
      const otherRepo = await writePlugin(join(workDir, "other"), {
        name: "bb-plugin-other",
        version: "0.1.0",
        source: serverSource("other"),
      });
      await commitRepo(otherRepo);
      await service.install(`path:${devPath}`, ROOT_PLUGIN_SOURCE_SELECTION);

      await expect(
        service.replaceSource(
          `git:${otherRepo}@main`,
          ROOT_PLUGIN_SOURCE_SELECTION,
        ),
      ).rejects.toThrow(/no plugin "other" is installed/u);
      expect(getInstalledPlugin(db, "other")).toBeUndefined();
      expect(getInstalledPlugin(db, "swapped")?.sourcePath).toBe(devPath);
      expect(marker()).toBe("path");
    });

    it("refuses to replace the source of a bundled plugin", async () => {
      await expect(
        service.replaceSource(
          "builtin:keep-awake",
          ROOT_PLUGIN_SOURCE_SELECTION,
        ),
      ).rejects.toThrow(/--replace-source applies to path:, git:, and npm:/u);
    });
  },
);
