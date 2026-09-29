import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultAppSettings } from "@bb/domain";
import { readJson } from "../helpers/json.js";
import {
  createTestAppHarness,
  createTestDaemonHostKey,
  localAuthorization as readLocalAuthorization,
  type TestAppHarness,
} from "../helpers/test-app.js";

const HOST = "127.0.0.1:3334";
const CLI_HINT =
  "Plugin updates are applied from the CLI after review: bb plugin update demo";

function send(
  harness: TestAppHarness,
  path: string,
  init: { method: string; headers: Record<string, string>; body: string },
): Promise<Response> {
  return Promise.resolve(
    harness.app.fetch(
      new Request(`http://${HOST}${path}`, {
        method: init.method,
        headers: {
          host: HOST,
          "content-type": "application/json",
          ...init.headers,
        },
        body: init.body,
      }),
      { incoming: { socket: { remoteAddress: "127.0.0.1" } } },
    ),
  );
}

describe("plugin updates from the app UI", () => {
  let harness: TestAppHarness;
  let localAuthorization: string;
  let browserCookie: string;

  beforeEach(async () => {
    harness = await createTestAppHarness({ alwaysRequireSignIn: true });
    localAuthorization = await readLocalAuthorization(harness.config.dataDir);
    const session = await send(harness, "/api/v1/access/local-sessions", {
      method: "POST",
      headers: { authorization: localAuthorization },
      body: JSON.stringify({ label: "browser" }),
    });
    const { cookieName, token } = (await session.json()) as {
      cookieName: string;
      token: string;
    };
    browserCookie = `${cookieName}=${token}`;
  });

  afterEach(async () => {
    await harness.cleanup();
  });

  function update(headers: Record<string, string>): Promise<Response> {
    return send(harness, "/api/v1/plugins/demo/update", {
      method: "POST",
      headers,
      body: "{}",
    });
  }

  it("rejects a browser-session update and points at the CLI by default", async () => {
    const response = await update({ cookie: browserCookie });
    expect(response.status).toBe(403);
    expect(await readJson(response)).toEqual({ error: CLI_HINT });
  });

  it("lets the local token and a machine key reach the plugin service", async () => {
    for (const authorization of [
      localAuthorization,
      `Bearer ${createTestDaemonHostKey()}`,
    ]) {
      const response = await update({ authorization });
      expect(response.status).toBe(422);
      expect(await readJson(response)).not.toEqual({ error: CLI_HINT });
    }
  });

  it("lets a browser-session update through once pluginUpdatesFromUi is on", async () => {
    const put = await send(harness, "/api/v1/settings/general", {
      method: "PUT",
      headers: { authorization: localAuthorization },
      body: JSON.stringify({
        ...defaultAppSettings,
        pluginUpdatesFromUi: true,
      }),
    });
    expect(put.status).toBe(200);

    const response = await update({ cookie: browserCookie });
    expect(response.status).toBe(422);
    expect(await readJson(response)).not.toEqual({ error: CLI_HINT });
  });
});
