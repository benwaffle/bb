// @vitest-environment jsdom

import {
  act,
  cleanup,
  render as renderReact,
  screen,
  waitFor,
} from "@testing-library/react";
import { PERSONAL_PROJECT_ID } from "@bb/domain";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRootComposeProjectId } from "@/lib/root-compose-selection";
import { AppLayout } from "./AppLayout";

import { createQueryClientTestHarness } from "@/test/queryClientTestHarness";

function render(ui: ReactNode) {
  const queryWrapper = createQueryClientTestHarness().wrapper;
  const store = createStore();
  return renderReact(ui, {
    wrapper: ({ children }) => (
      <Provider store={store}>{queryWrapper({ children })}</Provider>
    ),
  });
}

function NewThreadProjectProbe() {
  const [projectId] = useRootComposeProjectId();
  return <div data-testid="new-thread-project">{projectId}</div>;
}

const mockUseThread = vi.hoisted(() => vi.fn());
const mockUseThreadDetailBootstrap = vi.hoisted(() => vi.fn());
const commandHandlers = vi.hoisted(() => new Map<string, () => boolean>());

vi.mock("@/components/commands/AppCommandProvider", () => ({
  useIndexedAppCommandHandlers: () => {},
  useAppCommandHandler: (command: string, handler: () => boolean) => {
    commandHandlers.set(command, handler);
  },
  useAppCommandShortcut: () => null,
  useAppCommandShortcuts: () => new Map(),
  useAppCommandRunner: () => ({
    dispatch: () => false,
    isCommandAvailable: () => false,
  }),
  useIsAppCommandAvailable: () => false,
  useIsAppCommandModifierHeld: () => false,
}));

vi.mock("@/components/sidebar/AppSidebar", () => ({
  AppSidebar: () => <aside data-testid="app-sidebar" />,
}));

vi.mock("@/hooks/queries/system-queries", () => ({
  useUiPreferences: () => ({ data: undefined, isError: false }),
  useSystemConfig: () => ({
    data: {
      experiments: {
        serverMove: false,
        performanceDiagnostics: false,
      },
    },
  }),
}));

vi.mock("@/hooks/useHostDaemon", () => ({
  useHostDaemon: () => ({ hasDaemon: false }),
  useLocalHostDaemonAccess: () => ({ accessState: "unavailable" }),
}));

vi.mock("@/hooks/usePluginSafeModeCommands", () => ({
  usePluginSafeModeCommands: () => undefined,
}));

vi.mock("@/components/project/ProjectActionsProvider", () => ({
  ProjectActionsProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock("@/hooks/mutations/thread-state-mutations", () => ({}));

vi.mock("@/components/thread/ThreadActionsProvider", () => ({
  ThreadActionsProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock("@/components/dialogs/ProjectPathDialog", () => ({
  ProjectPathDialog: () => null,
}));

vi.mock("./AppPageHeader", () => ({
  HEADER_ICON_BUTTON_CLASS: "header-icon-button",
  AppPageHeader: ({
    center,
    actions,
  }: {
    center?: ReactNode;
    actions?: ReactNode;
  }) => (
    <header>
      {center}
      {actions}
    </header>
  ),
}));

vi.mock("@/lib/iframe-drag-guard", () => ({
  IframeDragGuardOverlay: () => null,
}));

vi.mock("@/lib/bb-desktop", () => ({
  BROWSER_SIDEBAR_TRIGGER_INSET_CLASS: "",
  CHROME_ROW_CLASS: "",
  DEFAULT_DESKTOP_WINDOW_STATE: { isFullScreen: false },
  MACOS_CHROME_CONTROL_AXIS_CLASS: "",
  MACOS_CHROME_CONTROL_NO_DRAG_CLASS: "",
  MACOS_TITLE_BAR_CONTROL_AXIS_CLASS: "",
  MACOS_TITLE_BAR_CONTROL_SIZE_CLASS: "",
  MACOS_TITLE_BAR_PINNED_TOGGLE_CLASS: "",
  MACOS_TRAFFIC_LIGHT_RESERVE_OFFSET_CLASS: "",
  MACOS_TRAFFIC_LIGHT_RESERVE_PADDING_CLASS: "",
  MACOS_WINDOW_DRAG_CLASS: "",
  MACOS_WINDOW_NO_DRAG_CLASS: "",
  getBbDesktopInfo: () => null,
  shouldReserveMacosTrafficLights: () => false,
  shouldUseMacosDesktopChrome: () => false,
}));

vi.mock("@/lib/favicon-color-preference", () => ({
  useFaviconBadge: vi.fn(),
}));

vi.mock("@/hooks/useQuickCreateProject", () => ({
  useQuickCreateProjectController: () => ({
    hostId: null,
    hostName: null,
    isCreating: false,
    platform: "darwin",
    projectPathDialog: {
      onOpenChange: vi.fn(),
      target: null,
    },
    submitProjectPath: vi.fn(),
  }),
}));

vi.mock("@/hooks/queries/sidebar-navigation-query", () => ({
  useSidebarNavigation: () => ({
    data: {
      sections: [],
      personalProject: {
        id: "proj_personal",
        kind: "personal",
        name: "Personal",
        sources: [],
        threads: [],
        defaultExecutionOptions: null,
        createdAt: 1,
        updatedAt: 1,
      },
      projects: [
        {
          id: "proj_opened",
          kind: "standard",
          name: "Opened Project",
          sources: [],
          threads: [],
          defaultExecutionOptions: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    },
    isError: false,
    isSuccess: true,
  }),
}));

vi.mock("@/hooks/queries/thread-queries", () => ({
  useChildThreads: () => ({ data: undefined }),
  useArchivedThreads: () => ({ data: undefined }),
  didThreadDetailBootstrapRefreshAfterMount: () => true,
  useThread: (...args: unknown[]) => mockUseThread(...args),
  useThreadDetailBootstrap: (...args: unknown[]) =>
    mockUseThreadDetailBootstrap(...args),
  useThreadPendingInteractions: () => ({ data: undefined }),
}));

describe("AppLayout root compose project preference", () => {
  beforeEach(() => {
    window.localStorage.clear();
    commandHandlers.clear();
    mockUseThread.mockReturnValue({
      data: {
        id: "thr_opened",
        projectId: "proj_opened",
        title: "Opened Thread",
        titleFallback: "Opened Thread",
        lastReadAt: 100,
        latestAttentionAt: 100,
      },
    });
    mockUseThreadDetailBootstrap.mockReturnValue({
      isError: false,
      isSuccess: true,
    });
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    commandHandlers.clear();
    vi.clearAllMocks();
  });

  it("opens New thread in the opened thread's project for the new-thread command", async () => {
    render(
      <MemoryRouter
        initialEntries={["/projects/proj_opened/threads/thr_opened"]}
      >
        <AppLayout>
          <NewThreadProjectProbe />
        </AppLayout>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(document.title).toBe("Opened Thread");
    });
    expect(screen.getByTestId("new-thread-project").textContent).toBe(
      PERSONAL_PROJECT_ID,
    );

    act(() => {
      expect(commandHandlers.get("thread.new")?.()).toBe(true);
    });

    await waitFor(() => {
      expect(screen.getByTestId("new-thread-project").textContent).toBe(
        "proj_opened",
      );
    });
  });

  it("opens New thread with no project when the route has no project, and remembers nothing", () => {
    window.localStorage.setItem("bb.root-compose.project-id", "proj_last_run");

    render(
      <MemoryRouter initialEntries={["/"]}>
        <AppLayout>
          <NewThreadProjectProbe />
        </AppLayout>
      </MemoryRouter>,
    );

    act(() => {
      expect(commandHandlers.get("thread.new")?.()).toBe(true);
    });

    expect(screen.getByTestId("new-thread-project").textContent).toBe(
      PERSONAL_PROJECT_ID,
    );
    expect(
      Object.keys(window.sessionStorage).filter((key) =>
        key.includes("root-compose.project"),
      ),
    ).toEqual([]);
  });
});
