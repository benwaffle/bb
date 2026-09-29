import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isLoopbackAddress, isLoopbackHostname } from "@bb/config/loopback";
import { getAppSettings, type DbConnection } from "@bb/db";
import {
  getRequestAccess,
  type RequestAccess,
  type RequestAccessReader,
} from "./request-access.js";
import {
  getTrustedRemoteAddress,
  type TrustedRemoteAddressReader,
} from "./request-context.js";
import type { ServerRuntimeConfig } from "./types.js";

interface HostHeaderDeps {
  config: Pick<ServerRuntimeConfig, "appUrl" | "restrictHostHeaderToLoopback">;
  db: DbConnection;
}

interface HostHeaderRequestContext {
  req: {
    header(name: string): string | undefined;
  };
}

export interface HostHeaderProblem {
  status: 421;
  code: "misdirected_request";
  error: string;
}

interface FileReadRequestContext {
  req: {
    method: string;
    url: string;
    header(name: string): string | undefined;
  };
}

type FileReadScope =
  | { kind: "thread-storage" }
  | { kind: "directory"; path: string };

const FILE_READ_COOKIE_NAME = "bb_file_read";
const FILE_READ_COOKIE_MAX_AGE_SECONDS = 10 * 60;
const FILE_READ_SIGNATURE_CONTEXT = "bb-file-read:v1";
const THREAD_STORAGE_SCOPE_TOKEN = "s";
const DIRECTORY_SCOPE_TOKEN_PREFIX = "d";
const THREAD_STORAGE_COOKIE_PATH = "/api/v1/threads/";
const COOKIE_PATH_PATTERN = /^\/[\x21-\x3A\x3C-\x7E]{0,1023}$/u;
const THREAD_STORAGE_FILE_PATH =
  /^\/api\/v1\/threads\/[^/]+\/thread-storage\/files\/./u;
const RAW_FILE_PATHS = [
  THREAD_STORAGE_FILE_PATH,
  /^\/api\/v1\/threads\/[^/]+\/host-files\/./u,
  /^\/api\/v1\/hosts\/[^/]+\/files\/./u,
  /^\/api\/v1\/environments\/[^/]+\/files\/./u,
  /^\/api\/v1\/environments\/[^/]+\/revisions\/[^/]+\/files\/./u,
  /^\/api\/v1\/projects\/[^/]+\/files\/./u,
  /^\/api\/v1\/projects\/[^/]+\/hosts\/[^/]+\/files\/./u,
  /^\/api\/v1\/file-previews\/[^/]+\/./u,
];

function cookieValues(header: string | undefined, name: string): string[] {
  const values: string[] = [];
  if (header === undefined) {
    return values;
  }
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) {
      continue;
    }
    if (part.slice(0, separator).trim() === name) {
      values.push(part.slice(separator + 1).trim());
    }
  }
  return values;
}

function requestHostname(context: HostHeaderRequestContext): string | null {
  const host = context.req.header("host");
  if (host === undefined || host.length === 0) {
    return null;
  }
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return null;
  }
}

function urlHostname(url: string | null | undefined): string | null {
  if (url === null || url === undefined) {
    return null;
  }
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export function hostHeaderProblem(
  context: HostHeaderRequestContext,
  deps: HostHeaderDeps,
): HostHeaderProblem | null {
  if (!deps.config.restrictHostHeaderToLoopback) {
    return null;
  }
  const hostname = requestHostname(context);
  if (hostname === null) {
    return {
      status: 421,
      code: "misdirected_request",
      error: "A valid Host header is required",
    };
  }
  if (
    isLoopbackHostname(hostname) ||
    hostname === urlHostname(deps.config.appUrl) ||
    hostname === urlHostname(getAppSettings(deps.db).machineServerUrl)
  ) {
    return null;
  }
  return {
    status: 421,
    code: "misdirected_request",
    error: `Host "${hostname}" is not served by this loopback-only bb server`,
  };
}

export function isServerMachineRequest(
  context: HostHeaderRequestContext &
    RequestAccessReader &
    TrustedRemoteAddressReader & { req: { url: string } },
): boolean {
  const access = getRequestAccess(context);
  if (access.kind === "owner" && access.via === "local") {
    return true;
  }
  const remoteAddress = getTrustedRemoteAddress(context);
  if (remoteAddress === undefined || !isLoopbackAddress(remoteAddress)) {
    return false;
  }
  if (!isLoopbackHostname(new URL(context.req.url).hostname)) {
    return false;
  }
  if (context.req.header("host") === undefined) {
    return true;
  }
  const hostname = requestHostname(context);
  return hostname !== null && isLoopbackHostname(hostname);
}

function secretsMatch(presented: string, expected: string): boolean {
  const presentedDigest = createHash("sha256").update(presented).digest();
  const expectedDigest = createHash("sha256").update(expected).digest();
  return timingSafeEqual(presentedDigest, expectedDigest);
}

function isRawFilePath(path: string): boolean {
  return RAW_FILE_PATHS.some((pattern) => pattern.test(path));
}

function encodeFileReadScope(scope: FileReadScope): string {
  return scope.kind === "thread-storage"
    ? THREAD_STORAGE_SCOPE_TOKEN
    : `${DIRECTORY_SCOPE_TOKEN_PREFIX}${Buffer.from(scope.path).toString("base64url")}`;
}

function decodeFileReadScope(token: string): FileReadScope | null {
  if (token === THREAD_STORAGE_SCOPE_TOKEN) {
    return { kind: "thread-storage" };
  }
  if (!token.startsWith(DIRECTORY_SCOPE_TOKEN_PREFIX)) {
    return null;
  }
  const path = Buffer.from(
    token.slice(DIRECTORY_SCOPE_TOKEN_PREFIX.length),
    "base64url",
  ).toString("utf8");
  return path.endsWith("/") && isRawFilePath(`${path}x`)
    ? { kind: "directory", path }
    : null;
}

function fileReadScopeCovers(scope: FileReadScope, path: string): boolean {
  return scope.kind === "thread-storage"
    ? THREAD_STORAGE_FILE_PATH.test(path)
    : path.startsWith(scope.path) && isRawFilePath(path);
}

function signFileReadCapability(
  key: string,
  scopeToken: string,
  expiresAtSeconds: number,
): string {
  return createHmac("sha256", key)
    .update(`${FILE_READ_SIGNATURE_CONTEXT}:${scopeToken}:${expiresAtSeconds}`)
    .digest("base64url");
}

function fileReadCapabilityCovers(args: {
  key: string;
  path: string;
  value: string;
}): boolean {
  const [expires, scopeToken, signature, ...rest] = args.value.split(".");
  if (
    expires === undefined ||
    scopeToken === undefined ||
    signature === undefined ||
    rest.length > 0 ||
    !/^[0-9]{1,12}$/u.test(expires)
  ) {
    return false;
  }
  const expiresAtSeconds = Number(expires);
  if (expiresAtSeconds * 1000 <= Date.now()) {
    return false;
  }
  const scope = decodeFileReadScope(scopeToken);
  return (
    scope !== null &&
    fileReadScopeCovers(scope, args.path) &&
    secretsMatch(
      signature,
      signFileReadCapability(args.key, scopeToken, expiresAtSeconds),
    )
  );
}

function buildFileReadCookie(args: {
  key: string;
  cookiePath: string;
  expiresAtSeconds: number;
  scope: FileReadScope;
}): string {
  const scopeToken = encodeFileReadScope(args.scope);
  const signature = signFileReadCapability(
    args.key,
    scopeToken,
    args.expiresAtSeconds,
  );
  return [
    `${FILE_READ_COOKIE_NAME}=${args.expiresAtSeconds}.${scopeToken}.${signature}`,
    `Path=${args.cookiePath}`,
    "HttpOnly",
    "Secure",
    "SameSite=None",
    `Max-Age=${FILE_READ_COOKIE_MAX_AGE_SECONDS}`,
  ].join("; ");
}

export function fileReadCookiesForResponse(
  context: FileReadRequestContext,
  response: Response,
  key: string,
): string[] {
  const contentType = response.headers.get("content-type") ?? "";
  const path = new URL(context.req.url).pathname;
  if (
    context.req.method.toUpperCase() !== "GET" ||
    response.status !== 200 ||
    contentType.split(";", 1)[0]?.trim().toLowerCase() !== "text/html" ||
    !isRawFilePath(path)
  ) {
    return [];
  }
  const expiresAtSeconds =
    Math.floor(Date.now() / 1000) + FILE_READ_COOKIE_MAX_AGE_SECONDS;
  const cookies = [
    buildFileReadCookie({
      key,
      cookiePath: THREAD_STORAGE_COOKIE_PATH,
      expiresAtSeconds,
      scope: { kind: "thread-storage" },
    }),
  ];
  const directory = path.slice(0, path.lastIndexOf("/") + 1);
  if (
    !THREAD_STORAGE_FILE_PATH.test(path) &&
    COOKIE_PATH_PATTERN.test(directory) &&
    isRawFilePath(`${directory}x`)
  ) {
    cookies.push(
      buildFileReadCookie({
        key,
        cookiePath: directory,
        expiresAtSeconds,
        scope: { kind: "directory", path: directory },
      }),
    );
  }
  return cookies;
}

export function fileReadCookieAuthenticated(
  context: FileReadRequestContext,
  key: string,
): boolean {
  const method = context.req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return false;
  }
  const path = new URL(context.req.url).pathname;
  if (!isRawFilePath(path)) {
    return false;
  }
  return cookieValues(context.req.header("cookie"), FILE_READ_COOKIE_NAME).some(
    (value) => fileReadCapabilityCovers({ key, path, value }),
  );
}

export function isBrowserSessionAccess(access: RequestAccess): boolean {
  switch (access.kind) {
    case "owner":
      return (
        access.via === "open" ||
        access.via === "connect" ||
        (access.via === "credential" && access.credential.kind !== "device")
      );
    case "machine":
      return false;
    case "oauth":
    case "anonymous":
      return true;
  }
}
