import { useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { inboxRpcContract } from "../../shared/contract.js";
import {
  projectMonogram,
  projectMonogramColor,
} from "../../shared/project-icon.js";
import {
  parseEmoji,
  PROJECT_EMOJI,
  projectIconChoice,
  type ProjectIconChoice,
  type ProjectIconFacts,
} from "../../shared/project-emoji.js";

export function ProjectMonogram({ name }: { name: string }) {
  const letters = projectMonogram(name);
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      data-inbox-project-monogram=""
      className="size-4 shrink-0 rounded-[25%]"
      style={{
        color: projectMonogramColor(name),
        background: "color-mix(in srgb, currentColor 14%, transparent)",
      }}
    >
      <text
        x="8"
        y="10.8"
        textAnchor="middle"
        fill="currentColor"
        fontSize="8.25"
        fontWeight="700"
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        {...(letters.length > 1
          ? { textLength: 12, lengthAdjust: "spacingAndGlyphs" }
          : {})}
      >
        {letters}
      </text>
    </svg>
  );
}

function ProjectIconGlyph({
  name,
  choice,
  onAvatarError,
}: {
  name: string;
  choice: ProjectIconChoice;
  onAvatarError(url: string): void;
}) {
  if (choice.kind === "monogram") return <ProjectMonogram name={name} />;
  if (choice.kind === "emoji") {
    return (
      <span
        aria-hidden="true"
        data-inbox-project-emoji={choice.pinned ? "pinned" : "auto"}
        className="inline-flex size-4 shrink-0 items-center justify-center text-sm leading-none"
      >
        {choice.emoji}
      </span>
    );
  }
  return (
    <img
      alt=""
      aria-hidden="true"
      src={choice.url}
      draggable={false}
      data-inbox-project-avatar=""
      className="size-4 shrink-0 rounded-[25%] object-cover"
      onError={() => onAvatarError(choice.url)}
    />
  );
}

function ProjectEmojiPicker({
  projectId,
  pinnedEmoji,
  onDone,
}: {
  projectId: string;
  pinnedEmoji: string | null;
  onDone(): void;
}) {
  const rpc = useRpc<typeof inboxRpcContract>();
  const [custom, setCustom] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = (emoji: string | null) => {
    rpc
      .call("setProjectEmoji", { projectId, emoji })
      .then(onDone, (cause: unknown) =>
        setError(cause instanceof Error ? cause.message : String(cause)),
      );
  };
  return (
    <div className="flex flex-col gap-2" data-inbox-project-emoji-picker="">
      <div className="grid grid-cols-8 gap-0.5">
        {PROJECT_EMOJI.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-label={`Use ${emoji}`}
            aria-pressed={emoji === pinnedEmoji}
            onClick={() => save(emoji)}
            className={cn(
              "inline-flex size-7 items-center justify-center rounded-sm text-base leading-none hover:bg-state-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              emoji === pinnedEmoji && "bg-state-active",
            )}
          >
            {emoji}
          </button>
        ))}
      </div>
      <form
        className="flex items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          const emoji = parseEmoji(custom);
          if (emoji === null) {
            setError("Enter one emoji.");
            return;
          }
          save(emoji);
        }}
      >
        <input
          aria-label="Other emoji"
          placeholder="Other emoji"
          value={custom}
          onChange={(event) => {
            setCustom(event.target.value);
            setError(null);
          }}
          className="h-7 min-w-0 flex-1 rounded-sm border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {pinnedEmoji === null ? null : (
          <button
            type="button"
            onClick={() => save(null)}
            className="h-7 shrink-0 rounded-sm px-2 text-xs text-muted-foreground hover:bg-state-hover hover:text-foreground"
          >
            Automatic
          </button>
        )}
      </form>
      {error === null ? null : (
        <p role="alert" className="text-xs text-destructive-text">
          {error}
        </p>
      )}
    </div>
  );
}

export function ProjectIcon({
  projectId,
  name,
  facts,
}: {
  projectId: string;
  name: string;
  facts: ProjectIconFacts | null;
}) {
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const choice = projectIconChoice(facts, failedAvatarUrl);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Change the icon for ${name}`}
          data-inbox-row-project-icon={choice.kind}
          className="pointer-events-auto relative z-10 inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[25%] outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <ProjectIconGlyph
            name={name}
            choice={choice}
            onAvatarError={setFailedAvatarUrl}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <ProjectEmojiPicker
          projectId={projectId}
          pinnedEmoji={facts?.pinnedEmoji ?? null}
          onDone={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
