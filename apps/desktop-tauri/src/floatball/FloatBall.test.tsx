import { fireEvent, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const tauriMocks = vi.hoisted(() => ({
  getCachedProviders: vi.fn(),
  refreshProviders: vi.fn(),
  refreshProvidersIfStale: vi.fn(),
  getSettingsSnapshot: vi.fn(),
  getLocaleStrings: vi.fn(),
  setUiLanguage: vi.fn(),
}));

const eventMocks = vi.hoisted(() => ({ listen: vi.fn() }));
const startDragging = vi.hoisted(() => vi.fn());
const outerPosition = vi.hoisted(() => vi.fn());
const windowMocks = vi.hoisted(() => ({
  getCurrentWindow: vi.fn(() => ({ startDragging, outerPosition })),
}));
const coreMocks = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("../lib/tauri", () => tauriMocks);
vi.mock("@tauri-apps/api/event", () => eventMocks);
vi.mock("@tauri-apps/api/window", () => windowMocks);
vi.mock("@tauri-apps/api/core", () => coreMocks);

import FloatBall from "./FloatBall";
import { LocaleProvider } from "../i18n/LocaleProvider";
import { buildBundle } from "../test/localeHarness";
import type {
  BootstrapState,
  ProviderUsageSnapshot,
  SettingsSnapshot,
} from "../types/bridge";

const settings = {
  enabledProviders: [],
  refreshIntervalSecs: 300,
  lowPowerMode: false,
  highUsageThreshold: 70,
  criticalUsageThreshold: 90,
  showAsUsed: true,
  resetTimeRelative: true,
  floatBallEdgeSnapEnabled: true,
} as unknown as SettingsSnapshot;

const state = {
  contractVersion: "v1",
  providers: [],
  settings,
} as BootstrapState;

function renderBall() {
  return render(
    <LocaleProvider>
      <FloatBall state={state} />
    </LocaleProvider>,
  );
}

function renderBallWithSettings(nextSettings: SettingsSnapshot) {
  return render(
    <LocaleProvider>
      <FloatBall state={{ ...state, settings: nextSettings }} />
    </LocaleProvider>,
  );
}

describe("FloatBall pointer interactions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tauriMocks.getCachedProviders.mockResolvedValue([]);
    tauriMocks.refreshProviders.mockResolvedValue(undefined);
    tauriMocks.refreshProvidersIfStale.mockResolvedValue(undefined);
    tauriMocks.getSettingsSnapshot.mockResolvedValue(settings);
    tauriMocks.getLocaleStrings.mockResolvedValue(
      buildBundle({
        AppName: "CodexBar",
        FloatBallQuotaSummary: "配额摘要",
        FloatBarNoProviders: "没有服务商",
      }, "chinese"),
    );
    eventMocks.listen.mockResolvedValue(() => {});
    startDragging.mockResolvedValue(undefined);
    outerPosition.mockResolvedValue({ x: 321, y: 654 });
    coreMocks.invoke.mockResolvedValue(undefined);
  });

  it("expands on click without starting a native drag", async () => {
    const { container, getByText } = renderBall();
    await waitFor(() => expect(container.querySelector(".floatball__orb")).not.toBeNull());
    const root = container.querySelector(".floatball") as HTMLElement;

    fireEvent.mouseDown(root, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.mouseUp(root, { button: 0, clientX: 10, clientY: 10 });

    await waitFor(() => expect(getByText("配额摘要")).toBeTruthy());
    expect(startDragging).not.toHaveBeenCalled();
  });

  it("restores the collapsed position after closing the expanded panel", async () => {
    const { container, getByText } = renderBall();
    await waitFor(() => expect(container.querySelector(".floatball__orb")).not.toBeNull());
    const root = container.querySelector(".floatball") as HTMLElement;

    fireEvent.mouseDown(root, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.mouseUp(root, { button: 0, clientX: 10, clientY: 10 });
    await waitFor(() => expect(getByText("配额摘要")).toBeTruthy());
    fireEvent.mouseDown(root, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.mouseUp(root, { button: 0, clientX: 10, clientY: 10 });

    await waitFor(() =>
      expect(coreMocks.invoke).toHaveBeenCalledWith(
        "resize_float_ball",
        expect.objectContaining({ restoreX: 321, restoreY: 654 }),
      ),
    );
  });

  it("shows an unknown value and gray dock fill when the selected provider errors", async () => {
    const provider = {
      providerId: "codex",
      displayName: "Codex",
      primary: {
        usedPercent: 0,
        remainingPercent: 100,
        windowMinutes: null,
        resetsAt: null,
        resetDescription: null,
        isExhausted: false,
        reservePercent: null,
        reserveDescription: null,
      },
      secondary: null,
      modelSpecific: null,
      tertiary: null,
      extraRateWindows: [],
      cost: null,
      planName: null,
      accountEmail: null,
      sourceLabel: "API",
      updatedAt: new Date().toISOString(),
      error: "Network error: error sending request for url (https://chatgpt.com/backend-api/wham/usage)",
      pace: null,
      accountOrganization: null,
      trayStatusLabel: null,
    } as ProviderUsageSnapshot;
    tauriMocks.getCachedProviders.mockResolvedValue([provider]);
    let edgeListener: ((event: { payload: "left" | "right" }) => void) | undefined;
    eventMocks.listen.mockImplementation((event: string, handler: typeof edgeListener) => {
      if (event === "float-ball-edge-touched") edgeListener = handler;
      return Promise.resolve(() => {});
    });
    const withCodex = { ...settings, enabledProviders: ["codex"] } as SettingsSnapshot;
    const { container, getByText } = renderBallWithSettings(withCodex);

    await waitFor(() => expect(getByText("—")).toBeTruthy());
    edgeListener?.({ payload: "right" });
    await waitFor(() => expect(container.querySelector(".floatball--docked-right")).not.toBeNull());
    const fill = container.querySelector(".floatball__dock-fill--error") as HTMLElement;
    expect(fill).not.toBeNull();
    expect(fill.style.height).toBe("100%");
  });

  it("snaps after dragging and restores the ball on click", async () => {
    let edgeListener: ((event: { payload: "left" | "right" }) => void) | undefined;
    eventMocks.listen.mockImplementation((event: string, handler: typeof edgeListener) => {
      if (event === "float-ball-edge-touched") edgeListener = handler;
      return Promise.resolve(() => {});
    });
    const { container } = renderBall();
    await waitFor(() => expect(container.querySelector(".floatball__orb")).not.toBeNull());
    const root = container.querySelector(".floatball") as HTMLElement;

    fireEvent.mouseDown(root, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.mouseMove(root, { buttons: 1, clientX: 20, clientY: 10 });
    edgeListener?.({ payload: "left" });

    await waitFor(() => expect(root.classList.contains("floatball--docked-left")).toBe(true));
    expect(container.querySelector(".floatball__dock-label")).toBeNull();
    fireEvent.mouseDown(root, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.mouseUp(root, { button: 0, clientX: 10, clientY: 10 });

    await waitFor(() => expect(root.classList.contains("floatball--docked")).toBe(false));
    expect(container.querySelector(".floatball__orb")).not.toBeNull();
  });

  it("ignores edge events when edge docking is disabled", async () => {
    let edgeListener: ((event: { payload: "left" | "right" }) => void) | undefined;
    eventMocks.listen.mockImplementation((event: string, handler: typeof edgeListener) => {
      if (event === "float-ball-edge-touched") edgeListener = handler;
      return Promise.resolve(() => {});
    });
    const disabled = {
      ...settings,
      floatBallEdgeSnapEnabled: false,
    } as SettingsSnapshot;
    const { container } = renderBallWithSettings(disabled);
    await waitFor(() => expect(container.querySelector(".floatball__orb")).not.toBeNull());

    edgeListener?.({ payload: "right" });

    await new Promise((resolve) => window.setTimeout(resolve, 500));
    expect(container.querySelector(".floatball--docked")).toBeNull();
    expect(coreMocks.invoke).not.toHaveBeenCalledWith("dock_float_ball", expect.anything());
  });
});
