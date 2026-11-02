import { fnv1a } from "./project-icon.js";

export const PROJECT_EMOJI = [
  "🦊",
  "🐳",
  "🦉",
  "🌵",
  "🍀",
  "🌻",
  "🍄",
  "🪐",
  "🌈",
  "🔥",
  "🌊",
  "🍉",
  "🍋",
  "🥑",
  "🧁",
  "🍩",
  "🎈",
  "🎯",
  "🧭",
  "🪁",
  "🛸",
  "⛵",
  "🚲",
  "🏔️",
  "🌋",
  "🏝️",
  "🦄",
  "🐝",
  "🦋",
  "🐢",
  "🐧",
  "🦜",
  "🐬",
  "🦀",
  "🌙",
  "☄️",
  "💎",
  "🔮",
  "🪴",
  "🎲",
  "🎸",
  "🧊",
  "🍁",
  "🌸",
  "🐞",
  "🦩",
  "🦦",
  "🐼",
  "🚀",
  "🛠️",
  "🧩",
  "📦",
  "📚",
  "🤖",
  "🧪",
  "🔐",
  "📡",
  "🎨",
  "📝",
  "💬",
  "🏠",
  "⚡",
  "🐙",
  "🐍",
] as const;

export function autoProjectEmoji(projectId: string): string {
  return PROJECT_EMOJI[fnv1a(projectId) % PROJECT_EMOJI.length]!;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function parseEmoji(input: string): string | null {
  const value = input.trim();
  if (value.length === 0 || value.length > 32) return null;
  if ([...graphemes.segment(value)].length !== 1) return null;
  if (!/\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u.test(value)) {
    return null;
  }
  return value;
}

export interface ProjectIconFacts {
  avatarUrl: string | null;
  pinnedEmoji: string | null;
  autoEmoji: string;
}

export type ProjectIconChoice =
  | { kind: "emoji"; emoji: string; pinned: boolean }
  | { kind: "avatar"; url: string }
  | { kind: "monogram" };

export function projectIconChoice(
  facts: ProjectIconFacts | null,
  failedAvatarUrl: string | null = null,
): ProjectIconChoice {
  if (facts === null) return { kind: "monogram" };
  if (facts.pinnedEmoji !== null) {
    return { kind: "emoji", emoji: facts.pinnedEmoji, pinned: true };
  }
  if (facts.avatarUrl !== null && facts.avatarUrl !== failedAvatarUrl) {
    return { kind: "avatar", url: facts.avatarUrl };
  }
  return { kind: "emoji", emoji: facts.autoEmoji, pinned: false };
}
