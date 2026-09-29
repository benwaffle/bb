import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readLocalAccessTokenSync } from "@bb/config/local-access-token";
import { defaultAppSettings } from "@bb/domain";
import {
  getRequireSignIn,
  setAppSettings,
  setExperiments,
  setRequireSignIn,
} from "@bb/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { createApp } from "../../src/server.js";
import {
  LEGACY_API_TOKEN_FILE_NAME,
  readOrCreateLocalAccessTokens,
} from "../../src/services/access/legacy-api-token.js";
import { registerHostRpcResponder } from "../helpers/host-rpc.js";
import { seedThread, seedThreadFixture } from "../helpers/seed.js";
import {
  createTestAppHarness,
  createTestDaemonHostKey,
  startTestServer,
  type RunningTestServer,
  type TestAppHarness,
} from "../helpers/test-app.js";

const LOOPBACK_PEER = "127.0.0.1";
const LOOPBACK_HOST = "127.0.0.1:3334";

interface Target {
  harness: TestAppHarness;
  app: ReturnType<typeof createApp>["app"];
}

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

async function createTarget(
  overrides: Parameters<typeof createTestAppHarness>[0] = {},
): Promise<Target> {
  const harness = await createTestAppHarness({
    alwaysRequireSignIn: true,
    ...overrides,
  });
  const staticDir = await mkdtemp(join(tmpdir(), "bb-api-token-auth-"));
  await writeFile(
    join(staticDir, "index.html"),
    "<!doctype html><html><head></head><body></body></html>",
  );
  const { app } = createApp(harness.deps, { staticDir });
  cleanups.push(async () => {
    await harness.cleanup();
    await rm(staticDir, { recursive: true, force: true });
  });
  return { harness, app };
}

function send(
  target: Target,
  path: string,
  args: {
    host?: string;
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {},
): Promise<Response> {
  const host = args.host ?? LOOPBACK_HOST;
  const headers = new Headers(args.headers);
  headers.set("host", host);
  if (args.body !== undefined) headers.set("content-type", "application/json");
  return Promise.resolve(
    target.app.fetch(
      new Request(`http://${host}${path}`, {
        method: args.method ?? "GET",
        headers,
        ...(args.body === undefined ? {} : { body: JSON.stringify(args.body) }),
      }),
      { incoming: { socket: { remoteAddress: LOOPBACK_PEER } } },
    ),
  );
}

function localToken(target: Target): string {
  const token = readLocalAccessTokenSync(target.harness.config.dataDir);
  if (token === null) throw new Error("expected a local access token");
  return token;
}

async function legacyToken(target: Target): Promise<string> {
  return (
    await readFile(
      join(target.harness.config.dataDir, LEGACY_API_TOKEN_FILE_NAME),
      "utf8",
    )
  ).trim();
}

async function browserCookie(target: Target): Promise<string> {
  const response = await send(target, "/api/v1/access/local-sessions", {
    method: "POST",
    headers: { authorization: `Bearer ${localToken(target)}` },
    body: { label: "test browser" },
  });
  expect(response.status).toBe(200);
  const session = (await response.json()) as {
    cookieName: string;
    token: string;
  };
  return `${session.cookieName}=${session.token}`;
}

describe("always-on sign-in", () => {
  it("refuses /api/v1 without a credential with serverRoutes and Require sign-in off", async () => {
    const target = await createTarget();
    expect(getRequireSignIn(target.harness.db)).toBe(false);
    for (const [method, path] of [
      ["GET", "/api/v1/projects"],
      ["GET", "/api/v1/system/config"],
      ["POST", "/api/v1/projects"],
    ] as const) {
      const response = await send(target, path, {
        method,
        ...(method === "POST" ? { body: { name: "x" } } : {}),
      });
      expect(response.status, `${method} ${path}`).toBe(401);
      expect(await response.json()).toMatchObject({ code: "unauthenticated" });
    }
  });

  it("refuses a wrong token and accepts the local token and the legacy api-token secret", async () => {
    const target = await createTarget();
    for (const authorization of [
      "Bearer bbl_not-the-token",
      "Bearer not-the-token",
      `Bearer ${(await legacyToken(target)).slice(1)}`,
    ]) {
      const response = await send(target, "/api/v1/projects", {
        headers: { authorization },
      });
      expect(response.status, authorization.slice(0, 12)).toBe(401);
    }
    for (const token of [localToken(target), await legacyToken(target)]) {
      const response = await send(target, "/api/v1/projects", {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.status).toBe(200);
    }
  });

  it("serves the desktop quit requests only with the local token", async () => {
    const target = await createTarget();
    const quitStatus = await send(target, "/api/v1/system/quit-status");
    expect(quitStatus.status).toBe(401);
    const authorized = { authorization: `Bearer ${localToken(target)}` };
    const withToken = await send(target, "/api/v1/system/quit-status", {
      headers: authorized,
    });
    expect(withToken.status).toBe(200);
    expect(await withToken.json()).toEqual({
      confirmDesktopQuit: true,
      runningAgentCount: 0,
    });
    const config = await send(target, "/api/v1/system/config", {
      headers: authorized,
    });
    const { generalSettings } = (await config.json()) as {
      generalSettings: Record<string, unknown>;
    };
    const body = { ...generalSettings, confirmDesktopQuit: false };
    expect(
      (
        await send(target, "/api/v1/settings/general", {
          method: "PUT",
          body,
        })
      ).status,
    ).toBe(401);
    const saved = await send(target, "/api/v1/settings/general", {
      method: "PUT",
      headers: authorized,
      body,
    });
    expect(saved.status).toBe(200);
    const after = await send(target, "/api/v1/system/quit-status", {
      headers: authorized,
    });
    expect(await after.json()).toMatchObject({ confirmDesktopQuit: false });
  });

  it("refuses an anonymous quit status under upstream's Require sign-in switch too", async () => {
    const target = await createTarget({ alwaysRequireSignIn: false });
    expect((await send(target, "/api/v1/system/quit-status")).status).toBe(200);
    setExperiments(target.harness.db, { serverRoutes: true });
    setRequireSignIn(target.harness.db, true);
    expect((await send(target, "/api/v1/system/quit-status")).status).toBe(401);
    const withToken = await send(target, "/api/v1/system/quit-status", {
      headers: { authorization: `Bearer ${localToken(target)}` },
    });
    expect(withToken.status).toBe(200);
  });

  it("reports sign-in as required and keeps it on when the stored switch is turned off", async () => {
    const target = await createTarget();
    const authorization = `Bearer ${localToken(target)}`;
    const config = await send(target, "/api/v1/system/config", {
      headers: { authorization },
    });
    expect(await config.json()).toMatchObject({ requireSignIn: true });
    const off = await send(target, "/api/v1/access/require-sign-in", {
      method: "PUT",
      headers: { authorization },
      body: { enabled: false },
    });
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ requireSignIn: true });
    const session = await send(target, "/api/v1/access/session");
    expect(await session.json()).toMatchObject({
      authenticated: false,
      requireSignIn: true,
    });
    expect((await send(target, "/api/v1/projects")).status).toBe(401);
  });

  it("serves the shell to a browser without a session as signed out, and signs in with a local session cookie", async () => {
    const target = await createTarget();
    const anonymous = await send(target, "/");
    expect(anonymous.status).toBe(200);
    expect(await anonymous.text()).toContain('{"authenticated":false}');
    const cookie = await browserCookie(target);
    expect(
      (await send(target, "/api/v1/projects", { headers: { cookie } })).status,
    ).toBe(200);
    const signedIn = await send(target, "/", { headers: { cookie } });
    expect(await signedIn.text()).toContain('{"authenticated":true}');
  });

  it("rejects a foreign Origin on a browser session", async () => {
    const target = await createTarget();
    const cookie = await browserCookie(target);
    const foreign = await send(target, "/api/v1/projects", {
      headers: { cookie, origin: "https://evil.example" },
    });
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toMatchObject({ code: "forbidden_origin" });
  });

  it("admits an enrolled machine's host key", async () => {
    const target = await createTarget();
    const response = await send(target, "/api/v1/projects", {
      headers: { authorization: `Bearer ${createTestDaemonHostKey()}` },
    });
    expect(response.status).toBe(200);
  });

  it("is open without the switch, so the switch is what enforces it", async () => {
    const target = await createTarget({ alwaysRequireSignIn: false });
    expect((await send(target, "/api/v1/projects")).status).toBe(200);
  });

  it("refuses foreign Host headers when bound to loopback", async () => {
    const target = await createTarget({ restrictHostHeaderToLoopback: true });
    const authorization = `Bearer ${localToken(target)}`;
    const rebound = await send(target, "/api/v1/projects", {
      host: "attacker.example:3334",
      headers: { authorization },
    });
    expect(rebound.status).toBe(403);
    const lanAddress = await send(target, "/api/v1/projects", {
      host: "192.168.1.5:3334",
      headers: { authorization },
    });
    expect(lanAddress.status).toBe(421);
    expect(await lanAddress.json()).toMatchObject({
      code: "misdirected_request",
    });
    for (const host of [
      "localhost:3334",
      "127.0.0.1:3334",
      "[::1]:3334",
      "bb.example.test",
    ]) {
      const local = await send(target, "/api/v1/projects", {
        host,
        headers: { authorization },
      });
      expect(local.status, host).toBe(200);
    }
  });
});

describe("machines reaching a loopback-bound server through a proxy", () => {
  const tailnetHost = "box.tail1234.ts.net";

  it("accepts the machineServerUrl hostname with serverRoutes off", async () => {
    const target = await createTarget({ restrictHostHeaderToLoopback: true });
    const authorization = `Bearer ${localToken(target)}`;
    expect(
      (
        await send(target, "/api/v1/projects", {
          host: tailnetHost,
          headers: { authorization },
        })
      ).status,
    ).toBe(403);
    setAppSettings(target.harness.db, {
      ...defaultAppSettings,
      machineServerUrl: `https://${tailnetHost}`,
    });
    const headerSets: Record<string, string>[] = [
      { authorization },
      { authorization, origin: "chrome-extension://abcdefghijklmnop" },
    ];
    for (const headers of headerSets) {
      expect(
        (await send(target, "/api/v1/projects", { host: tailnetHost, headers }))
          .status,
      ).toBe(200);
    }
    expect(
      (await send(target, "/api/v1/projects", { host: tailnetHost })).status,
    ).toBe(401);
    expect(
      (
        await send(target, "/api/v1/projects", {
          host: "attacker.example",
          headers: { authorization },
        })
      ).status,
    ).toBe(403);
  });

  it("serves server-machine-only internal routes to a loopback Host or the local token", async () => {
    const target = await createTarget({ restrictHostHeaderToLoopback: true });
    setAppSettings(target.harness.db, {
      ...defaultAppSettings,
      machineServerUrl: `https://${tailnetHost}`,
    });
    const authorization = `Bearer ${localToken(target)}`;
    const legacy = `Bearer ${await legacyToken(target)}`;

    const enrollKey = (host: string, headers: Record<string, string> = {}) =>
      send(target, "/internal/hosts/enroll-key", {
        method: "POST",
        host,
        headers,
        body: {},
      });
    const tailnet = await enrollKey(tailnetHost);
    expect(tailnet.status).toBe(401);
    expect(await tailnet.json()).toMatchObject({
      code: "local_token_required",
    });
    expect((await enrollKey(LOOPBACK_HOST)).status).toBe(401);
    for (const credential of [authorization, legacy]) {
      expect(
        (await enrollKey(tailnetHost, { authorization: credential })).status,
      ).toBe(201);
    }

    const pending = (host: string, headers: Record<string, string> = {}) =>
      send(target, "/internal/server-move/pending", { host, headers });
    const tailnetPending = await pending(tailnetHost);
    expect(tailnetPending.status).toBe(403);
    expect(await tailnetPending.json()).toMatchObject({
      code: "loopback_only",
    });
    for (const response of [
      await pending("localhost:3334"),
      await pending(tailnetHost, { authorization }),
      await pending(tailnetHost, { authorization: legacy }),
    ]) {
      expect(await response.json()).toMatchObject({
        code: "server_move_not_pending",
      });
    }
  });
});

describe("legacy api-token file", () => {
  async function dataDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "bb-legacy-token-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    return dir;
  }

  it("seeds local-access-token from an existing api-token", async () => {
    const dir = await dataDir();
    await writeFile(join(dir, "api-token"), "legacy-secret\n", { mode: 0o600 });
    const tokens = await readOrCreateLocalAccessTokens(dir);
    expect(tokens).toEqual({
      localToken: "bbl_legacy-secret",
      legacyLocalToken: "legacy-secret",
    });
    expect(readLocalAccessTokenSync(dir)).toBe("bbl_legacy-secret");
  });

  it("writes api-token with the local-access-token secret when it is missing", async () => {
    const dir = await dataDir();
    await writeFile(join(dir, "local-access-token"), "local-secret\n");
    const tokens = await readOrCreateLocalAccessTokens(dir);
    expect(tokens).toEqual({
      localToken: "bbl_local-secret",
      legacyLocalToken: "local-secret",
    });
    expect((await readFile(join(dir, "api-token"), "utf8")).trim()).toBe(
      "local-secret",
    );
    expect((await stat(join(dir, "api-token"))).mode & 0o777).toBe(0o600);
  });

  it("keeps both secrets when the files differ", async () => {
    const dir = await dataDir();
    await writeFile(join(dir, "local-access-token"), "local-secret\n");
    await writeFile(join(dir, "api-token"), "legacy-secret\n");
    expect(await readOrCreateLocalAccessTokens(dir)).toEqual({
      localToken: "bbl_local-secret",
      legacyLocalToken: "legacy-secret",
    });
  });

  it("creates one shared secret in an empty data dir", async () => {
    const dir = await dataDir();
    const tokens = await readOrCreateLocalAccessTokens(dir);
    expect(tokens.localToken).toBe(`bbl_${tokens.legacyLocalToken}`);
    expect(tokens.legacyLocalToken.length).toBeGreaterThan(20);
  });
});

describe("realtime sockets", () => {
  let server: RunningTestServer | null = null;

  afterEach(async () => {
    await server?.close();
    server = null;
  });

  function openSocket(
    url: string,
    headers: Record<string, string>,
  ): Promise<{ opened: boolean; status: number | null }> {
    return new Promise((resolve) => {
      const socket = new WebSocket(url, { headers });
      socket.once("open", () => {
        socket.close();
        resolve({ opened: true, status: null });
      });
      socket.once("unexpected-response", (_request, response) => {
        resolve({ opened: false, status: response.statusCode ?? null });
        socket.terminate();
      });
      socket.once("error", () => resolve({ opened: false, status: null }));
    });
  }

  it("rejects /ws without a valid token and accepts the local and legacy tokens", async () => {
    server = await startTestServer({ alwaysRequireSignIn: true });
    const url = `${server.baseUrl.replace(/^http/u, "ws")}/ws`;
    expect(await openSocket(url, {})).toEqual({ opened: false, status: 401 });
    expect(
      await openSocket(url, { authorization: "Bearer bbl_wrong" }),
    ).toEqual({ opened: false, status: 401 });
    const local = readLocalAccessTokenSync(server.config.dataDir);
    const legacy = (
      await readFile(join(server.config.dataDir, "api-token"), "utf8")
    ).trim();
    for (const token of [local, legacy]) {
      expect(
        await openSocket(url, { authorization: `Bearer ${token}` }),
      ).toEqual({ opened: true, status: null });
    }
  });
});

async function createFilePreviewFixture() {
  const target = await createTarget();
  const harness = target.harness;
  const { host, session, project, environment, thread } =
    seedThreadFixture(harness);
  const storageThread = seedThread(harness.deps, {
    projectId: project.id,
    environmentId: environment.id,
  });
  const storageRoot = `/tmp/bb-host-data/${host.id}/thread-storage/${storageThread.id}`;
  const files = new Map([
    ["/Users/me/showcase/showcase.html", "text/html"],
    ["/Users/me/showcase/inner.html", "text/html"],
    ["/Users/me/showcase/assets/chart.png", "image/png"],
    ["/Users/me/secrets.js", "text/javascript"],
    [`${storageRoot}/showcase/inner.html`, "text/html"],
  ]);
  registerHostRpcResponder(harness, {
    hostId: host.id,
    sessionId: session.id,
    handle: ({ command }) => {
      const mimeType =
        command.type === "host.read_file_chunk"
          ? files.get(command.path)
          : undefined;
      if (command.type !== "host.read_file_chunk" || mimeType === undefined) {
        return { ok: false, errorCode: "ENOENT", errorMessage: "missing" };
      }
      const bytes = Buffer.from(`<p>${command.path}</p>`);
      return {
        ok: true,
        result: {
          path: command.path,
          content: new Uint8Array(
            bytes.subarray(command.offset, command.offset + command.length),
          ),
          offset: command.offset,
          mimeType,
          modifiedAtMs: 1234,
          sizeBytes: bytes.length,
          revision: "0".repeat(64),
        },
      };
    },
  });
  const hostFiles = `/api/v1/threads/${thread.id}/host-files/Users/me`;
  return {
    target,
    sessionCookie: await browserCookie(target),
    hostFiles,
    outerUrl: `${hostFiles}/showcase/showcase.html`,
    storageFile: `/api/v1/threads/${storageThread.id}/thread-storage/files/showcase/inner.html`,
    storageThreadId: storageThread.id,
  };
}

async function requestStatus(
  target: Target,
  url: string,
  init: { cookie: string; method?: string; origin?: string },
): Promise<number> {
  const response = await send(target, url, {
    method: init.method ?? "GET",
    headers: {
      cookie: init.cookie,
      ...(init.origin !== undefined ? { origin: init.origin } : {}),
    },
  });
  await response.arrayBuffer();
  return response.status;
}

async function issueFileReadCookies(
  fixture: Awaited<ReturnType<typeof createFilePreviewFixture>>,
  url: string,
): Promise<{ cookie: string; setCookies: string[] }> {
  const response = await send(fixture.target, url, {
    headers: { cookie: fixture.sessionCookie },
  });
  expect(response.status).toBe(200);
  await response.arrayBuffer();
  const setCookies = response.headers
    .getSetCookie()
    .filter((value) => value.startsWith("bb_file_read="));
  return {
    cookie: setCookies.map((value) => value.split(";")[0]).join("; "),
    setCookies,
  };
}

describe("HTML preview file-read cookies", () => {
  it("issues storage- and directory-scoped cookies with a previewed HTML file", async () => {
    const fixture = await createFilePreviewFixture();
    const { setCookies } = await issueFileReadCookies(
      fixture,
      fixture.outerUrl,
    );
    expect(
      setCookies.map((value) => value.split("; ").slice(1).sort()),
    ).toEqual([
      [
        "HttpOnly",
        "Max-Age=600",
        "Path=/api/v1/threads/",
        "SameSite=None",
        "Secure",
      ],
      [
        "HttpOnly",
        "Max-Age=600",
        `Path=${fixture.hostFiles}/showcase/`,
        "SameSite=None",
        "Secure",
      ],
    ]);

    const image = await send(
      fixture.target,
      `${fixture.hostFiles}/showcase/assets/chart.png`,
      { headers: { cookie: fixture.sessionCookie } },
    );
    expect(image.status).toBe(200);
    expect(
      image.headers
        .getSetCookie()
        .filter((value) => value.startsWith("bb_file_read=")),
    ).toEqual([]);

    const storagePreview = await issueFileReadCookies(
      fixture,
      fixture.storageFile,
    );
    expect(storagePreview.setCookies).toHaveLength(1);
    expect(storagePreview.setCookies[0]).toContain("Path=/api/v1/threads/");
  });

  it("authorizes only GET reads of thread storage and the preview directory", async () => {
    const fixture = await createFilePreviewFixture();
    const { target, hostFiles } = fixture;
    const { cookie } = await issueFileReadCookies(fixture, fixture.outerUrl);
    const nested = await send(target, fixture.storageFile, {
      headers: { cookie },
    });
    expect(nested.status).toBe(200);
    await expect(nested.text()).resolves.toContain("showcase/inner.html");
    expect(nested.headers.getSetCookie()).toEqual([]);

    for (const url of [
      `${hostFiles}/showcase/inner.html`,
      `${hostFiles}/showcase/assets/chart.png`,
    ]) {
      expect(await requestStatus(target, url, { cookie }), url).toBe(200);
    }
    expect(
      await requestStatus(target, fixture.storageFile, {
        cookie,
        method: "HEAD",
      }),
    ).toBe(200);

    for (const url of [
      `${hostFiles}/secrets.js`,
      `/api/v1/threads/${fixture.storageThreadId}/thread-storage/files`,
      `/api/v1/threads/${fixture.storageThreadId}`,
      "/api/v1/system/config",
    ]) {
      expect(await requestStatus(target, url, { cookie }), url).toBe(401);
    }
    expect(
      await requestStatus(target, "/api/v1/files/read", {
        cookie,
        method: "POST",
      }),
    ).toBe(401);
    expect(
      await requestStatus(target, fixture.storageFile, {
        cookie,
        origin: "null",
      }),
    ).toBe(403);

    const [storageCookie] = cookie.split("; ");
    const [expires, scope, signature] = storageCookie!
      .slice("bb_file_read=".length)
      .split(".");
    const forged = [
      `bb_file_read=${expires}.${scope}.${signature!.slice(1)}A`,
      `bb_file_read=${Number(expires) + 3600}.${scope}.${signature}`,
      `bb_file_read=${expires}.d${Buffer.from(`${hostFiles}/`).toString("base64url")}.${signature}`,
    ];
    for (const forgedCookie of forged) {
      expect(
        await requestStatus(target, `${hostFiles}/secrets.js`, {
          cookie: forgedCookie,
        }),
        forgedCookie,
      ).toBe(401);
      expect(
        await requestStatus(target, fixture.storageFile, {
          cookie: forgedCookie,
        }),
        forgedCookie,
      ).toBe(401);
    }
  });

  it("stops authorizing reads once the cookie expires", async () => {
    const fixture = await createFilePreviewFixture();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-10-05T12:00:00Z"));
      const { cookie } = await issueFileReadCookies(fixture, fixture.outerUrl);
      vi.setSystemTime(new Date("2026-10-05T12:09:59Z"));
      expect(
        await requestStatus(fixture.target, fixture.storageFile, { cookie }),
      ).toBe(200);
      vi.setSystemTime(new Date("2026-10-05T12:10:00Z"));
      expect(
        await requestStatus(fixture.target, fixture.storageFile, { cookie }),
      ).toBe(401);
    } finally {
      vi.useRealTimers();
    }
  });
});
