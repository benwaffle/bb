import { useLayoutEffect, useRef, useState } from "react";
import {
  isBackgroundAgentTaskType,
  isBackgroundScriptTaskType,
} from "@bb/domain";
import type { TimelineWorkflowWorkRow } from "@bb/server-contract";
import {
  PROMPT_STACK_CARD_HEADER_BUTTON_CLASS,
  PROMPT_STACK_CARD_ROW_HEIGHT,
  PromptStackCard,
} from "@/components/promptbox/banner/PromptStackCard";
import { LiveDurationText } from "@/components/thread/timeline/LiveDurationText";
import { ShellCommandHighlight } from "@/components/ui/shell-command-highlight";
import { Icon } from "@bb/shared-ui/icon";
import { useIsCompactViewport } from "@bb/shared-ui/hooks/use-compact-viewport";
import { observeSharedResize } from "@bb/shared-ui/lib/shared-resize-observer";
import {
  activityIconClass,
  activityMetaClass,
  activityRowClass,
  activityTextClass,
} from "@bb/shared-ui/activity-row-styles";
import { cn } from "@bb/shared-ui/lib/utils";
import {
  PROMPT_STACK_DISCLOSURE_TRIGGER_CLASS,
  PromptStackHoverChevron,
  useDisclosureFocusHandoff,
  AnimatedDisclosureBody,
} from "@bb/shared-ui/prompt-stack-disclosure";

const BODY_ID = "thread-background-commands-card-body";
const TOGGLE_ID = "thread-background-commands-card-toggle";
const COMMAND_CLAMP_LINES = 3;
const COMMAND_CLAMP_CHARACTERS = 200;
const OUTPUT_TAIL_LINES = 8;
const COMPACT_PROMPT_SHELL_MAX_WIDTH_REM = 34;
const DEFAULT_ROOT_FONT_SIZE_PX = 16;

function isCompactPromptShellWidth(width: number): boolean {
  const parsedRootFontSize =
    typeof window === "undefined"
      ? Number.NaN
      : Number.parseFloat(
          window.getComputedStyle(document.documentElement).fontSize,
        );
  const rootFontSize = Number.isFinite(parsedRootFontSize)
    ? parsedRootFontSize
    : DEFAULT_ROOT_FONT_SIZE_PX;
  return width <= COMPACT_PROMPT_SHELL_MAX_WIDTH_REM * rootFontSize;
}

type BackgroundActivityKind = "agent" | "command" | "script";

interface BackgroundActivityDisplay {
  icon: "Code" | "Terminal" | "UserRoundPlus";
  label: string;
  runningPrefix: string;
}

const BACKGROUND_ACTIVITY_DISPLAY: Record<
  BackgroundActivityKind,
  BackgroundActivityDisplay & { groupLabel: string; noun: string }
> = {
  agent: {
    icon: "UserRoundPlus",
    label: "Background agent",
    runningPrefix: "Running background agent:",
    groupLabel: "Background agents",
    noun: "background agent",
  },
  command: {
    icon: "Terminal",
    label: "Background command",
    runningPrefix: "Running background command:",
    groupLabel: "Background commands",
    noun: "background command",
  },
  script: {
    icon: "Code",
    label: "Background script",
    runningPrefix: "Running background script:",
    groupLabel: "Background scripts",
    noun: "background script",
  },
};

function backgroundActivityKind(
  row: TimelineWorkflowWorkRow,
): BackgroundActivityKind {
  if (isBackgroundAgentTaskType(row.taskType)) {
    return "agent";
  }
  return isBackgroundScriptTaskType(row.taskType) ? "script" : "command";
}

function backgroundActivityDisplay(
  row: TimelineWorkflowWorkRow,
): BackgroundActivityDisplay {
  return BACKGROUND_ACTIVITY_DISPLAY[backgroundActivityKind(row)];
}

function sharedBackgroundActivityKind(
  rows: readonly TimelineWorkflowWorkRow[],
): BackgroundActivityKind | null {
  const kinds = new Set(rows.map(backgroundActivityKind));
  const [only] = kinds;
  return kinds.size === 1 && only !== undefined ? only : null;
}

function backgroundActivityGroupLabel(
  rows: readonly TimelineWorkflowWorkRow[],
): string {
  const kind = sharedBackgroundActivityKind(rows);
  return kind === null
    ? "Background activity"
    : BACKGROUND_ACTIVITY_DISPLAY[kind].groupLabel;
}

function BackgroundScriptDetails({ row }: { row: TimelineWorkflowWorkRow }) {
  const script = row.script;
  if (script === null) {
    return null;
  }
  const quiet =
    script.currentCall === null &&
    script.lastNotice === null &&
    backgroundActivityOutputTail(row) === null;
  if (script.currentCall === null && script.lastNotice === null && !quiet) {
    return null;
  }
  return (
    <div
      className="ml-5 flex min-w-0 flex-col gap-0.5 pr-3 text-xs text-muted-foreground"
      aria-label={`What ${row.description} is doing`}
    >
      {script.currentCall === null ? null : (
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 text-subtle-foreground">Waiting for</span>
          <span
            className="min-w-0 truncate font-mono text-2xs"
            title={script.currentCall}
          >
            {script.currentCall}
          </span>
        </div>
      )}
      {script.lastNotice === null ? null : (
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 text-subtle-foreground">Said</span>
          <span className="min-w-0 line-clamp-2 break-words">
            {script.lastNotice}
          </span>
        </div>
      )}
      {quiet ? (
        <span className="text-subtle-foreground">Nothing printed yet</span>
      ) : null}
    </div>
  );
}

function backgroundActivityModel(row: TimelineWorkflowWorkRow): string | null {
  return isBackgroundAgentTaskType(row.taskType) ? row.model : null;
}

function backgroundActivityCommandLine(
  row: TimelineWorkflowWorkRow,
): string | null {
  return isBackgroundAgentTaskType(row.taskType) ? null : row.command;
}

function backgroundActivityText(row: TimelineWorkflowWorkRow): string {
  return backgroundActivityCommandLine(row) ?? row.description;
}

function backgroundActivityAriaLabel(
  row: TimelineWorkflowWorkRow,
  label = backgroundActivityDisplay(row).label,
): string {
  const model = backgroundActivityModel(row);
  const text = backgroundActivityText(row);
  return model ? `${label}: ${text} · Model ${model}` : `${label}: ${text}`;
}

function backgroundActivityOutputTail(
  row: TimelineWorkflowWorkRow,
): string | null {
  if (isBackgroundAgentTaskType(row.taskType)) {
    return null;
  }
  const output =
    (row.script?.outputTail ?? row.output)?.replace(/\s+$/u, "") ?? "";
  if (output.length === 0) {
    return null;
  }
  return output.split("\n").slice(-OUTPUT_TAIL_LINES).join("\n");
}

function hasBackgroundActivityDetail(row: TimelineWorkflowWorkRow): boolean {
  return (
    backgroundActivityCommandLine(row) !== null ||
    backgroundActivityOutputTail(row) !== null
  );
}

function isLongBackgroundActivityText(text: string): boolean {
  return (
    text.split("\n").length > COMMAND_CLAMP_LINES ||
    text.length > COMMAND_CLAMP_CHARACTERS
  );
}

function BackgroundActivityOutputTail({
  row,
}: {
  row: TimelineWorkflowWorkRow;
}) {
  const outputRef = useRef<HTMLPreElement>(null);
  const tail = backgroundActivityOutputTail(row);
  useLayoutEffect(() => {
    const element = outputRef.current;
    if (element !== null) {
      element.scrollTop = element.scrollHeight;
    }
  }, [tail]);
  if (tail === null) {
    return null;
  }
  return (
    <pre
      ref={outputRef}
      aria-label={`Output of ${backgroundActivityText(row)}`}
      className="ml-5 max-h-32 overflow-auto whitespace-pre-wrap rounded-md border border-border/60 bg-card px-2 py-1 font-mono text-2xs leading-tight text-muted-foreground [overflow-wrap:anywhere]"
    >
      {tail}
    </pre>
  );
}

function compactBackgroundActivityLabel(
  rows: readonly TimelineWorkflowWorkRow[],
): string {
  const kind = sharedBackgroundActivityKind(rows);
  if (kind === null) {
    return `Running ${rows.length} background activities`;
  }
  return `Running ${rows.length} ${BACKGROUND_ACTIVITY_DISPLAY[kind].noun}${rows.length === 1 ? "" : "s"}`;
}

function BackgroundActivitySummary({ row }: { row: TimelineWorkflowWorkRow }) {
  const display = backgroundActivityDisplay(row);
  const model = backgroundActivityModel(row);
  const text = backgroundActivityText(row);
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1 text-left">
      <span
        className={cn(
          "shrink-0 whitespace-nowrap",
          activityMetaClass("active"),
        )}
      >
        {display.runningPrefix}
      </span>
      <span
        className={cn(
          "min-w-0 truncate",
          backgroundActivityCommandLine(row) !== null && "font-mono",
          activityTextClass("active"),
        )}
        title={text}
      >
        {text}
      </span>
      {model ? (
        <span
          className={cn(
            "shrink-0 whitespace-nowrap font-mono text-2xs",
            activityMetaClass("active"),
          )}
          title={`Model: ${model}`}
        >
          {model}
        </span>
      ) : null}
    </span>
  );
}

function StopBackgroundActivityButton({
  row,
  onStop,
}: {
  row: TimelineWorkflowWorkRow;
  onStop: (row: TimelineWorkflowWorkRow) => void;
}) {
  const label = backgroundActivityDisplay(row).label.toLowerCase();
  return (
    <button
      type="button"
      className="relative cursor-pointer rounded-sm text-muted-foreground underline decoration-transparent underline-offset-2 transition-colors after:absolute after:-inset-x-1.5 after:-inset-y-2 after:content-[''] hover:text-destructive-text hover:decoration-current focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      aria-label={`Stop ${label}: ${backgroundActivityText(row)}`}
      onClick={() => onStop(row)}
    >
      Stop
    </button>
  );
}

function BackgroundActivityTrailing({
  row,
  onStop,
}: {
  row: TimelineWorkflowWorkRow;
  onStop: (row: TimelineWorkflowWorkRow) => void;
}) {
  return (
    <span className="flex shrink-0 items-center gap-1 whitespace-nowrap text-subtle-foreground">
      <span className="tabular-nums">
        <LiveDurationText startedAt={row.script?.startedAt ?? row.startedAt} />
      </span>
      {row.stoppable ? (
        <>
          <span aria-hidden="true">·</span>
          <StopBackgroundActivityButton row={row} onStop={onStop} />
        </>
      ) : null}
    </span>
  );
}

function BackgroundActivityRow({
  row,
  isCompact,
  isExpanded,
  onStop,
}: {
  row: TimelineWorkflowWorkRow;
  isCompact: boolean;
  isExpanded: boolean;
  onStop: (row: TimelineWorkflowWorkRow) => void;
}) {
  const [showsFullText, setShowsFullText] = useState(false);
  const display = backgroundActivityDisplay(row);
  const model = backgroundActivityModel(row);
  const commandLine = backgroundActivityCommandLine(row);
  const text = backgroundActivityText(row);
  const isLongText = isLongBackgroundActivityText(text);
  const clampsText = isLongText && !showsFullText;
  const textId = `${BODY_ID}-text-${row.id}`;
  return (
    <div className="flex min-w-0 flex-col gap-1 px-3 py-0.5">
      <div
        className={cn(
          "flex min-w-0 gap-1.5 text-xs",
          isCompact || commandLine !== null ? "items-start" : "items-center",
        )}
      >
        <span className="flex h-[1lh] shrink-0 items-center">
          <Icon
            name={display.icon}
            className="size-3.5 text-muted-foreground/60"
            aria-hidden="true"
          />
        </span>
        {commandLine !== null ? (
          <ShellCommandHighlight
            id={textId}
            command={commandLine}
            title={commandLine}
            flowingLines
            className={cn(
              "min-w-0 flex-1 whitespace-pre-wrap font-mono [overflow-wrap:anywhere]",
              clampsText && "line-clamp-3",
            )}
          />
        ) : (
          <span
            id={textId}
            className={cn(
              "min-w-0 flex-1 text-muted-foreground",
              isCompact ? "line-clamp-2 break-all" : "truncate",
            )}
            title={row.description}
          >
            {row.description}
          </span>
        )}
        {model ? (
          <span
            className="shrink-0 whitespace-nowrap font-mono text-2xs text-subtle-foreground"
            title={`Model: ${model}`}
          >
            {model}
          </span>
        ) : null}
        {isExpanded ? (
          <BackgroundActivityTrailing row={row} onStop={onStop} />
        ) : null}
      </div>
      {commandLine !== null && isLongText ? (
        <button
          type="button"
          aria-expanded={showsFullText}
          aria-controls={textId}
          onClick={() => setShowsFullText((value) => !value)}
          className="ml-5 self-start rounded-sm text-2xs font-medium text-subtle-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {showsFullText ? "Show less" : "Show full command"}
        </button>
      ) : null}
      {isExpanded ? <BackgroundScriptDetails row={row} /> : null}
      <BackgroundActivityOutputTail row={row} />
    </div>
  );
}

interface ThreadBackgroundCommandsCardProps {
  commands: TimelineWorkflowWorkRow[];
  isExpanded: boolean;
  onToggle: () => void;
  onStop: (row: TimelineWorkflowWorkRow) => void;
}

function readIsCompactCard(width: number): boolean | null {
  return width > 0 ? isCompactPromptShellWidth(width) : null;
}

export function ThreadBackgroundCommandsCard({
  commands,
  isExpanded,
  onToggle,
  onStop,
}: ThreadBackgroundCommandsCardProps) {
  const newest = commands[0];
  if (!newest) {
    return null;
  }
  return (
    <BackgroundCommandsCard
      commands={commands}
      newest={newest}
      isExpanded={isExpanded}
      onToggle={onToggle}
      onStop={onStop}
    />
  );
}

function BackgroundCommandsCard({
  commands,
  newest,
  isExpanded,
  onToggle,
  onStop,
}: ThreadBackgroundCommandsCardProps & { newest: TimelineWorkflowWorkRow }) {
  const isCompactViewport = useIsCompactViewport();
  const cardRef = useRef<HTMLElement>(null);
  const [isCompactCard, setIsCompactCard] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (card === null || typeof ResizeObserver === "undefined") return;
    setIsCompactCard(readIsCompactCard(card.getBoundingClientRect().width));
    return observeSharedResize(card, {
      read: (entry) =>
        readIsCompactCard(
          entry?.borderBoxSize?.[0]?.inlineSize ??
            card.getBoundingClientRect().width,
        ),
      write: setIsCompactCard,
    });
  }, []);
  const { triggerRef, collapseRef, onTriggerClick, onCollapseClick } =
    useDisclosureFocusHandoff(isExpanded, onToggle);
  const isCompact = isCompactCard ?? isCompactViewport;
  const hasMore = commands.length > 1;
  const hasScript = commands.some(
    (row) => backgroundActivityKind(row) === "script",
  );
  const canExpand =
    hasMore ||
    isCompact ||
    hasScript ||
    commands.some(hasBackgroundActivityDetail);
  const summaryLabel = compactBackgroundActivityLabel(commands);
  const showsSingleSummary = !hasMore && !isCompact;
  const showNewestInSummary = hasMore && !isCompact && !isExpanded;
  const newestDisplay = backgroundActivityDisplay(newest);
  const groupLabel = backgroundActivityGroupLabel(commands);
  const showNewestTrailing =
    showsSingleSummary &&
    !isExpanded &&
    backgroundActivityKind(newest) === "script";

  return (
    <PromptStackCard
      rootRef={cardRef}
      ariaLabel={groupLabel}
      className="overflow-hidden"
      style={{ minHeight: PROMPT_STACK_CARD_ROW_HEIGHT }}
    >
      <div
        className={activityRowClass(
          "active",
          "flex items-center rounded-none p-0",
        )}
      >
        {canExpand ? (
          <button
            type="button"
            id={TOGGLE_ID}
            aria-expanded={isExpanded}
            aria-controls={BODY_ID}
            aria-label={
              showsSingleSummary
                ? backgroundActivityAriaLabel(newest, groupLabel)
                : showNewestInSummary
                  ? `${summaryLabel}: ${backgroundActivityText(newest)}`
                  : summaryLabel
            }
            ref={triggerRef}
            onClick={onTriggerClick}
            className={cn(
              PROMPT_STACK_CARD_HEADER_BUTTON_CLASS,
              PROMPT_STACK_DISCLOSURE_TRIGGER_CLASS,
            )}
          >
            <Icon
              name={newestDisplay.icon}
              className={activityIconClass("active", "size-3.5 shrink-0")}
              aria-hidden="true"
            />
            {showsSingleSummary ? (
              <BackgroundActivitySummary row={newest} />
            ) : (
              <span className="flex min-w-0 flex-1 items-center gap-1 text-left">
                <span
                  className={cn(
                    "min-w-0 truncate font-medium",
                    showNewestInSummary && "shrink-0",
                  )}
                >
                  {summaryLabel}
                </span>
                {showNewestInSummary ? (
                  <>
                    <span
                      aria-hidden="true"
                      className={activityMetaClass("active")}
                    >
                      ·
                    </span>
                    <span
                      className={cn(
                        "min-w-0 truncate",
                        activityMetaClass("active"),
                      )}
                      title={backgroundActivityText(newest)}
                    >
                      {backgroundActivityText(newest)}
                    </span>
                  </>
                ) : null}
              </span>
            )}
            <PromptStackHoverChevron isExpanded={isExpanded} />
          </button>
        ) : null}
        {canExpand && showNewestTrailing ? (
          <span className="shrink-0 pr-3 text-xs">
            <BackgroundActivityTrailing row={newest} onStop={onStop} />
          </span>
        ) : null}
        {canExpand ? null : (
          <div
            className="flex min-h-8 w-full min-w-0 cursor-default items-center gap-1.5 rounded-none px-3 py-1.5 text-xs text-foreground"
            aria-label={backgroundActivityAriaLabel(newest)}
          >
            <Icon
              name={newestDisplay.icon}
              className={activityIconClass("active", "size-3.5 shrink-0")}
              aria-hidden="true"
            />
            <BackgroundActivitySummary row={newest} />
            <BackgroundActivityTrailing row={newest} onStop={onStop} />
          </div>
        )}
      </div>
      {canExpand ? (
        <AnimatedDisclosureBody
          id={BODY_ID}
          labelledBy={TOGGLE_ID}
          isExpanded={isExpanded}
          collapsedBorder="none"
          collapseLabel={`Collapse ${groupLabel.toLowerCase()}`}
          collapseRef={collapseRef}
          onCollapse={onCollapseClick}
        >
          <div
            data-testid="thread-background-commands-card-rows"
            className="flex max-h-80 flex-col gap-1 overflow-y-auto overscroll-contain py-1"
          >
            {commands.map((row) => (
              <BackgroundActivityRow
                key={row.id}
                row={row}
                isCompact={isCompact}
                isExpanded={isExpanded}
                onStop={onStop}
              />
            ))}
          </div>
        </AnimatedDisclosureBody>
      ) : null}
    </PromptStackCard>
  );
}
