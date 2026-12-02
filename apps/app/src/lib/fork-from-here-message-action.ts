import { createContext, useContext } from "react";
import {
  experimental_MESSAGE_ACTION_GROUPS as GROUPS,
  type ExperimentalMessageActionDataInput,
} from "@get-bb/plugin-sdk";
import {
  definePluginApp,
  experimental_showErrorToast,
  experimental_useProviders as useProviders,
  experimental_useThread as useThread,
} from "@get-bb/plugin-sdk/app";
import type { PromptInput } from "@bb/domain";
import { promptInputToDraft } from "@bb/client-core";
import { getPromptDraftAccessor } from "@/hooks/usePromptDraftStorage";

export interface ForkFromHereTarget {
  sourceSeqEnd: number;
  composerInput: readonly PromptInput[];
}

export interface ForkFromHereTimeline {
  firstUserMessageId: string | null;
  resolveTarget(messageId: string): ForkFromHereTarget | null;
}

export const ForkFromHereTimelineContext =
  createContext<ForkFromHereTimeline | null>(null);

function useForkFromHereTimeline({
  threadId,
}: ExperimentalMessageActionDataInput): ForkFromHereTimeline | null {
  const timeline = useContext(ForkFromHereTimelineContext);
  const { thread } = useThread(threadId);
  const { providers } = useProviders();
  const forkable =
    thread !== null &&
    thread.environmentId !== null &&
    thread.archivedAt === null &&
    providers.some(
      (provider) =>
        provider.id === thread.providerId && provider.capabilities.supportsFork,
    );
  return forkable ? timeline : null;
}

const forksInFlight = new Set<string>();

export default definePluginApp((app) => {
  app.slots.messageAction({
    id: "forkFromHere",
    title: "Fork from here",
    icon: "Fork",
    experimental_placement: "menu",
    experimental_group: GROUPS.branch,
    experimental_order: 20,
    experimental_useData: useForkFromHereTimeline,
    experimental_item: ({
      message,
      requestEdit,
      data: timeline,
      sdk,
      navigate,
    }) =>
      message.role !== "user" ||
      requestEdit === null ||
      timeline === null ||
      message.id === timeline.firstUserMessageId
        ? null
        : {
            label: "Fork from here",
            async run() {
              const target = timeline.resolveTarget(message.id);
              const threadId = message.threadId;
              if (target === null || forksInFlight.has(threadId)) return;
              forksInFlight.add(threadId);
              try {
                const fork = await sdk.threads.fork({
                  sourceThreadId: threadId,
                  sourceSeqEnd: target.sourceSeqEnd,
                  origin: "app",
                });
                if (target.composerInput.length > 0) {
                  getPromptDraftAccessor({
                    kind: "thread",
                    projectId: fork.projectId,
                    threadId: fork.id,
                  }).seedIfEmpty(promptInputToDraft(target.composerInput));
                }
                navigate.toThread(fork.id);
              } catch (error) {
                experimental_showErrorToast({
                  error,
                  fallbackMessage: "Failed to fork thread.",
                });
              } finally {
                forksInFlight.delete(threadId);
              }
            },
          },
  });
});
