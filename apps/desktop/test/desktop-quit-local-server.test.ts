import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOCAL_ACCESS_TOKEN_FILE_NAME } from "@bb/config/local-access-token";
import { defaultAppSettings } from "@bb/domain";
import { afterEach, describe, expect, it } from "vitest";
import {
  disableLocalQuitConfirmation,
  readLocalQuitStatus,
} from "../src/desktop-quit.js";
import {
  createLocalServerFetch,
  readLocalServerAuthorization,
} from "../src/local-server-access.js";

const SECRET = "quit-test-secret";
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

interface SeenRequest {
  method: string;
  path: string;
  authorized: boolean;
  body: string;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function startEnforcingServer(): Promise<{
  url: string;
  seen: SeenRequest[];
}> {
  const seen: SeenRequest[] = [];
  const server: Server = createServer((request, response) => {
    void readBody(request).then((body) => {
      const authorized =
        request.headers.authorization === `Bearer bbl_${SECRET}`;
      const path = request.url ?? "";
      seen.push({ method: request.method ?? "", path, authorized, body });
      response.setHeader("content-type", "application/json");
      if (!authorized) {
        response.statusCode = 401;
        response.end(JSON.stringify({ error: { code: "unauthenticated" } }));
        return;
      }
      if (path === "/api/v1/system/quit-status") {
        response.end(
          JSON.stringify({ confirmDesktopQuit: true, runningAgentCount: 3 }),
        );
      } else if (path === "/api/v1/system/config") {
        response.end(JSON.stringify({ generalSettings: defaultAppSettings }));
      } else if (path === "/api/v1/settings/general") {
        response.end(body);
      } else {
        response.statusCode = 404;
        response.end("{}");
      }
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  cleanups.push(
    () => new Promise<void>((resolve) => server.close(() => resolve())),
  );
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, seen };
}

async function scratchDataDir(withToken: boolean): Promise<string> {
  const dataDir = await mkdtemp(join(tmpdir(), "bb-desktop-quit-"));
  cleanups.push(() => rm(dataDir, { recursive: true, force: true }));
  if (withToken)
    await writeFile(join(dataDir, LOCAL_ACCESS_TOKEN_FILE_NAME), `${SECRET}\n`);
  return dataDir;
}

function desktopLocalServerFetch(dataDir: string, serverUrl: string) {
  return createLocalServerFetch({
    fetchImpl: (input, init) => fetch(input, init),
    readAuthorization: () => readLocalServerAuthorization(dataDir),
    serverUrl: () => serverUrl,
  });
}

describe("desktop quit requests against a sign-in enforcing local server", () => {
  it("reads the quit status with the data dir's local token", async () => {
    const server = await startEnforcingServer();
    const dataDir = await scratchDataDir(true);
    await expect(
      readLocalQuitStatus({
        fetchImpl: desktopLocalServerFetch(dataDir, server.url),
        serverUrl: server.url,
      }),
    ).resolves.toEqual({ confirmDesktopQuit: true, runningAgentCount: 3 });
    expect(server.seen).toEqual([
      expect.objectContaining({
        path: "/api/v1/system/quit-status",
        authorized: true,
      }),
    ]);
  });

  it("reports the 401 when the request carries no credential", async () => {
    const server = await startEnforcingServer();
    await expect(
      readLocalQuitStatus({
        fetchImpl: (input, init) => fetch(input, init),
        serverUrl: server.url,
      }),
    ).rejects.toThrow("Quit status request failed: 401");
    const dataDir = await scratchDataDir(false);
    await expect(
      readLocalQuitStatus({
        fetchImpl: desktopLocalServerFetch(dataDir, server.url),
        serverUrl: server.url,
      }),
    ).rejects.toThrow("Quit status request failed: 401");
  });

  it("saves Don't ask again with the local token on both requests", async () => {
    const server = await startEnforcingServer();
    const dataDir = await scratchDataDir(true);
    await disableLocalQuitConfirmation({
      fetchImpl: desktopLocalServerFetch(dataDir, server.url),
      serverUrl: server.url,
    });
    expect(
      server.seen.map(({ method, path, authorized }) => ({
        method,
        path,
        authorized,
      })),
    ).toEqual([
      { method: "GET", path: "/api/v1/system/config", authorized: true },
      { method: "PUT", path: "/api/v1/settings/general", authorized: true },
    ]);
    expect(JSON.parse(server.seen[1]!.body)).toMatchObject({
      confirmDesktopQuit: false,
    });
  });

  it("does not send the local token to a server on another origin", async () => {
    const server = await startEnforcingServer();
    const dataDir = await scratchDataDir(true);
    const otherPort = Number(new URL(server.url).port) + 1;
    await expect(
      readLocalQuitStatus({
        fetchImpl: desktopLocalServerFetch(
          dataDir,
          `http://127.0.0.1:${otherPort}`,
        ),
        serverUrl: server.url,
      }),
    ).rejects.toThrow("Quit status request failed: 401");
  });
});
