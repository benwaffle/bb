import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  LOCAL_ACCESS_TOKEN_FILE_NAME,
  LOCAL_ACCESS_TOKEN_PREFIX,
} from "@bb/config/local-access-token";
import { readOrCreateLocalAccessToken } from "./access-service.js";

export const LEGACY_API_TOKEN_FILE_NAME = "api-token";

export interface LocalAccessTokens {
  localToken: string;
  legacyLocalToken: string;
}

function errorCode(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : undefined;
}

async function readSecret(path: string): Promise<string | null> {
  try {
    const value = (await readFile(path, "utf8")).trim();
    return value.length === 0 ? null : value;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}

async function writeSecretIfMissing(
  path: string,
  value: string,
): Promise<void> {
  try {
    await writeFile(path, `${value}\n`, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
  } catch (error) {
    if (errorCode(error) !== "EEXIST") throw error;
  }
}

export async function readOrCreateLocalAccessTokens(
  dataDir: string,
): Promise<LocalAccessTokens> {
  await mkdir(dataDir, { recursive: true });
  const legacyPath = join(dataDir, LEGACY_API_TOKEN_FILE_NAME);
  const legacy = await readSecret(legacyPath);
  if (legacy !== null) {
    await writeSecretIfMissing(
      join(dataDir, LOCAL_ACCESS_TOKEN_FILE_NAME),
      legacy,
    );
  }
  const localToken = await readOrCreateLocalAccessToken(dataDir);
  if (legacy !== null) return { localToken, legacyLocalToken: legacy };
  const secret = localToken.slice(LOCAL_ACCESS_TOKEN_PREFIX.length);
  await writeSecretIfMissing(legacyPath, secret);
  return {
    localToken,
    legacyLocalToken: (await readSecret(legacyPath)) ?? secret,
  };
}
