import { describe, expect, it } from "vitest";
import {
  autoProjectEmoji,
  parseEmoji,
  PROJECT_EMOJI,
  projectIconChoice,
} from "./project-emoji.js";

const AVATAR = "data:image/png;base64,AAAA";

describe("projectIconChoice", () => {
  it.each([
    [
      { avatarUrl: AVATAR, pinnedEmoji: "🚀", autoEmoji: "🦊" },
      null,
      { kind: "emoji", emoji: "🚀", pinned: true },
    ],
    [
      { avatarUrl: AVATAR, pinnedEmoji: null, autoEmoji: "🦊" },
      null,
      { kind: "avatar", url: AVATAR },
    ],
    [
      { avatarUrl: AVATAR, pinnedEmoji: null, autoEmoji: "🦊" },
      AVATAR,
      { kind: "emoji", emoji: "🦊", pinned: false },
    ],
    [
      { avatarUrl: null, pinnedEmoji: null, autoEmoji: "🦊" },
      null,
      { kind: "emoji", emoji: "🦊", pinned: false },
    ],
    [null, null, { kind: "monogram" }],
  ] as const)(
    "picks pin, then avatar, then automatic emoji, then monogram (%#)",
    (facts, failed, expected) => {
      expect(projectIconChoice(facts, failed)).toEqual(expected);
    },
  );
});

describe("autoProjectEmoji", () => {
  it("is stable per project id and drawn from the curated list", () => {
    const ids = Array.from({ length: 40 }, (_, index) => `prj_${index}`);
    const first = ids.map(autoProjectEmoji);
    expect(ids.map(autoProjectEmoji)).toEqual(first);
    for (const emoji of first) expect(PROJECT_EMOJI).toContain(emoji);
    expect(new Set(first).size).toBeGreaterThan(10);
  });
});

describe("parseEmoji", () => {
  it.each(["🚀", " 🐙 ", "🏔️", "👩‍💻", "🇺🇸", "1️⃣"])("accepts %s", (value) => {
    expect(parseEmoji(value)).toBe(value.trim());
  });

  it.each(["", "a", "ab", "🚀🚀", "rocket"])("rejects %j", (value) => {
    expect(parseEmoji(value)).toBeNull();
  });
});
