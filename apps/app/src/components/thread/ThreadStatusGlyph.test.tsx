// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PluginSidebarThreadIndicator } from "@get-bb/plugin-sdk";
import { SIDEBAR_WORKING_STATUS_COLOR_CLASS } from "@bb/shared-ui/sidebar-row-classes";
import { ThreadStatusGlyph } from "./ThreadStatusGlyph";

afterEach(() => {
  cleanup();
});

describe("ThreadStatusGlyph", () => {
  it.each([
    ["runtime", "Thread working"],
    ["unread-error", "Unread thread failed"],
    ["waiting-for-input", "Thread needs user input"],
  ] satisfies [PluginSidebarThreadIndicator, string][])(
    "keeps %s ahead of a row status",
    (indicator, label) => {
      render(
        <ThreadStatusGlyph
          indicator={indicator}
          rowStatus={{ icon: "AiContentGenerator01", label: "Improving" }}
        />,
      );

      expect(screen.getByLabelText(label)).not.toBeNull();
      expect(screen.queryByLabelText("Improving")).toBeNull();
    },
  );

  it("shimmers named work and spins the runtime ring", () => {
    const { rerender } = render(<ThreadStatusGlyph indicator="workflow" />);
    const workflow = screen
      .getByLabelText("Workflow running")
      .closest("[data-motion]");
    expect(workflow?.getAttribute("data-motion")).toBe("shine");
    expect(Array.from(workflow?.classList ?? [])).toContain(
      SIDEBAR_WORKING_STATUS_COLOR_CLASS,
    );

    rerender(<ThreadStatusGlyph indicator="runtime" />);
    const runtime = screen.getByLabelText("Thread working");
    expect(runtime.getAttribute("data-icon")).toBe("Loading");
    expect(runtime.querySelector("path")?.getAttribute("d")).toBe(
      "M12 3a9 9 0 1 1-9 9",
    );
    expect(runtime.closest("[data-motion]")?.getAttribute("data-motion")).toBe(
      "spin",
    );
  });
});
