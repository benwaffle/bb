// @vitest-environment jsdom

import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExperimentalAppCommands } from "@get-bb/plugin-sdk/app";
import {
  installTestPluginRuntime,
  renderSlot,
} from "@get-bb/plugin-sdk/testing/app";
import { OPEN_USAGE_COMMAND_ID } from "../model/usage-footer.js";

installTestPluginRuntime();
const { UsageFooter } = await import("./UsageFooter.js");

afterEach(cleanup);

const claudeLimits = {
  "claude-code": {
    status: "ok",
    planLabel: "Max",
    accountEmail: null,
    windows: [
      {
        label: "Current session",
        usedPercent: 42,
        resetsAt: null,
        kind: "five-hour",
      },
      {
        label: "Weekly limit",
        usedPercent: 81,
        resetsAt: null,
        kind: "weekly",
      },
      {
        label: "Fable",
        usedPercent: 23,
        resetsAt: null,
        kind: "weekly",
        model: "fable",
      },
    ],
  },
};

function renderFooter({
  limits,
  appCommands,
}: {
  limits: () => Promise<unknown>;
  appCommands?: ExperimentalAppCommands;
}) {
  const usageLimits = vi.fn(limits);
  const slot = renderSlot(
    { component: UsageFooter },
    {},
    {
      sdk: { system: { usageLimits: usageLimits as never } },
      ...(appCommands === undefined ? {} : { appCommands }),
    },
  );
  return { slot, usageLimits };
}

function commandsWithOpenUsage(
  execute: (id: string) => boolean,
  available: boolean,
): ExperimentalAppCommands {
  return {
    execute,
    list: () => [{ id: OPEN_USAGE_COMMAND_ID, title: "Open Usage", available }],
  };
}

function meterTexts(container: HTMLElement): (string | null)[] {
  return [...container.querySelectorAll("[data-usage-meter]")].map(
    (meter) => meter.textContent,
  );
}

describe("UsageFooter", () => {
  it("shows the 5h, 7d and per-model bars and opens Usage on click", async () => {
    const execute = vi.fn(() => true);
    const { slot } = renderFooter({
      limits: async () => claudeLimits,
      appCommands: commandsWithOpenUsage(execute, true),
    });

    const button = await slot.findByRole("button", {
      name: /5h.*42%.*7d.*81%.*Fable 7d.*23%/,
    });
    expect(meterTexts(slot.container)).toEqual([
      "5h42%",
      "7d81%",
      "Fable 7d23%",
    ]);
    expect(slot.container.textContent).not.toMatch(/Today|tokens|\$/);

    fireEvent.click(button);
    expect(execute).toHaveBeenCalledWith(OPEN_USAGE_COMMAND_ID);
  });

  it("renders the bars without a button while the open-usage command is unavailable", async () => {
    const execute = vi.fn(() => true);
    const { slot } = renderFooter({
      limits: async () => claudeLimits,
      appCommands: commandsWithOpenUsage(execute, false),
    });

    await waitFor(() => expect(meterTexts(slot.container)).toHaveLength(3));
    expect(slot.queryByRole("button")).toBeNull();
    fireEvent.click(slot.getByText("42%"));
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a monthly limit",
      { currency: "USD", decimalPlaces: 2, usedMinor: 1240, limitMinor: 5000 },
      "Credits25%$12.40 / $50",
      "Usage credits this month: $12.40 of $50.00 (25%)",
    ],
    [
      "no monthly limit",
      { currency: "USD", decimalPlaces: 2, usedMinor: 1240, limitMinor: null },
      "Credits$12.40",
      "Usage credits this month: $12.40, no monthly limit",
    ],
  ])(
    "shows usage credits with %s next to the plan bars",
    async (_case, credits, row, detail) => {
      const execute = vi.fn(() => true);
      const { slot } = renderFooter({
        limits: async () => ({
          "claude-code": { ...claudeLimits["claude-code"], credits },
        }),
        appCommands: commandsWithOpenUsage(execute, true),
      });

      await waitFor(() =>
        expect(
          slot.container.querySelector("[data-usage-credits]"),
        ).not.toBeNull(),
      );
      expect(meterTexts(slot.container)).toEqual([
        "5h42%",
        "7d81%",
        "Fable 7d23%",
      ]);
      const creditsRow = slot.container.querySelector("[data-usage-credits]");
      expect(creditsRow?.textContent).toBe(row);
      expect(
        slot.container
          .querySelector("[data-inbox-usage-footer]")
          ?.getAttribute("title"),
      ).toBe(`${detail}\nOpen Usage`);
      expect(creditsRow?.querySelectorAll("[style]")).toHaveLength(
        credits.limitMinor === null ? 0 : 1,
      );
    },
  );

  it("hides the credits row when the provider reports no credits", async () => {
    const { slot } = renderFooter({ limits: async () => claudeLimits });

    await waitFor(() => expect(meterTexts(slot.container)).toHaveLength(3));
    expect(slot.container.querySelector("[data-usage-credits]")).toBeNull();
    expect(
      slot.container
        .querySelector("[data-inbox-usage-footer]")
        ?.hasAttribute("title"),
    ).toBe(false);
  });

  it.each([
    [
      "no provider reports windows",
      async () => ({
        codex: {
          status: "ok",
          planLabel: null,
          accountEmail: null,
          windows: [],
        },
      }),
    ],
    [
      "usage limits fail",
      async () => {
        throw new Error("usage limits unavailable");
      },
    ],
  ])("renders nothing when %s", async (_case, limits) => {
    const { slot, usageLimits } = renderFooter({ limits });

    await waitFor(() => expect(usageLimits).toHaveBeenCalled());
    await act(async () => {});
    expect(
      slot.container.querySelector("[data-inbox-usage-footer]"),
    ).toBeNull();
  });
});
