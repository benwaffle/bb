import { parseEnvironmentValue } from "@/components/pickers/environment-picker-value";
import {
  DEFAULT_THREAD_CREATION_PLACEMENT,
  readThreadCreationPlacement,
  type ThreadCreationPlacement,
} from "./thread-creation-placement";
import { useEffect, useMemo } from "react";
import { atom, useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { atomWithStorage } from "jotai/utils";
import { PERSONAL_PROJECT_ID } from "@bb/domain";
import { createTabScopedStorage } from "./browser-storage";

const rootComposeVisitProjectIdAtom = atom<string | null>(null);
const rootComposeProjectChosenAtom = atom(false);
const rootComposeMountCountAtom = atom(0);
const rootComposeProjectIdAtom = atom(
  (get) => get(rootComposeVisitProjectIdAtom) ?? PERSONAL_PROJECT_ID,
  (get, set, projectId: string) => {
    if (get(rootComposeProjectIdAtom) !== projectId) {
      set(rootComposeReuseEnvironmentAtom, null);
    }
    set(rootComposeProjectChosenAtom, true);
    set(rootComposeVisitProjectIdAtom, projectId);
  },
);

function createImportedProjectDefault(store: ReturnType<typeof useStore>) {
  let lastDefault: string | null = null;
  return (projectId: string) => {
    if (
      store.get(rootComposeVisitProjectIdAtom) !== lastDefault ||
      store.get(rootComposeProjectChosenAtom)
    )
      return;
    store.set(rootComposeVisitProjectIdAtom, projectId);
    lastDefault = projectId;
  };
}

export function useImportedProjectDefault() {
  const store = useStore();
  useAtomValue(rootComposeVisitProjectIdAtom);
  return useMemo(() => createImportedProjectDefault(store), [store]);
}

function endRootComposeVisitWhenUnmounted(
  store: ReturnType<typeof useStore>,
): void {
  if (store.get(rootComposeMountCountAtom) > 0) return;
  if (store.get(rootComposeVisitProjectIdAtom) !== null) {
    store.set(rootComposeReuseEnvironmentAtom, null);
  }
  store.set(rootComposeVisitProjectIdAtom, null);
  store.set(rootComposeProjectChosenAtom, false);
}

export function useRootComposeVisit(): void {
  const store = useStore();
  useEffect(() => {
    store.set(rootComposeMountCountAtom, (count) => count + 1);
    return () => {
      store.set(rootComposeMountCountAtom, (count) => count - 1);
      queueMicrotask(() => endRootComposeVisitWhenUnmounted(store));
    };
  }, [store]);
}

const rootComposeReuseEnvironmentAtom = atomWithStorage<string | null>(
  "bb.root-compose.reuse-environment",
  null,
  createTabScopedStorage<string | null>(
    {
      parse: (storedValue) =>
        storedValue !== null &&
        parseEnvironmentValue(storedValue)?.type === "reuse"
          ? storedValue
          : null,
      serialize: (value) => value ?? "",
    },
    { persistInitialValue: true },
  ),
  { getOnInit: true },
);

const rootComposeStoredPlacementAtom = atomWithStorage<ThreadCreationPlacement>(
  "bb.root-compose.placement",
  DEFAULT_THREAD_CREATION_PLACEMENT,
  createTabScopedStorage<ThreadCreationPlacement>({
    parse: (storedValue, initialValue) => {
      if (storedValue === null) return initialValue;
      try {
        return (
          readThreadCreationPlacement({ placement: JSON.parse(storedValue) }) ??
          initialValue
        );
      } catch {
        return initialValue;
      }
    },
    serialize: JSON.stringify,
  }),
  { getOnInit: true },
);

const rootComposePlacementAtom = atom(
  (get) => get(rootComposeStoredPlacementAtom),
  (get, set, next: ThreadCreationPlacement) => {
    const current = get(rootComposeStoredPlacementAtom);
    if (current.sectionId === next.sectionId && current.pinned === next.pinned)
      return;
    set(rootComposeStoredPlacementAtom, next);
  },
);

export function useRootComposePlacement() {
  return useAtom(rootComposePlacementAtom);
}

export function useRootComposeProjectId() {
  return useAtom(rootComposeProjectIdAtom);
}

export function selectRootComposeProject(
  store: ReturnType<typeof useStore>,
  projectId: string,
): void {
  store.set(rootComposeProjectIdAtom, projectId);
}

export function useSetRootComposeProjectId() {
  return useSetAtom(rootComposeProjectIdAtom);
}

export function useRootComposeReuseEnvironment() {
  return useAtom(rootComposeReuseEnvironmentAtom);
}
