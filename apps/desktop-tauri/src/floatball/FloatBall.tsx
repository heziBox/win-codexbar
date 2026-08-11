import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useFormattedResetTime } from "../hooks/useFormattedResetTime";
import { useLocale } from "../hooks/useLocale";
import { useProviders } from "../hooks/useProviders";
import { getSettingsSnapshot, refreshProvidersIfStale } from "../lib/tauri";
import { ProviderIcon } from "../components/providers/ProviderIcon";
import { getProviderIcon } from "../components/providers/providerIcons";
import type {
  BootstrapState,
  ProviderUsageSnapshot,
  SettingsSnapshot,
} from "../types/bridge";
import {
  FLOAT_BALL_CONFIG_CHANGED_EVENT,
  FLOAT_BALL_EDGE_TOUCHED_EVENT,
  dockFloatBall,
  resizeFloatBall,
  type DockedEdge,
} from "./api";
import "./FloatBall.css";

const COLLAPSED_SIZE = 72;
const EXPANDED_WIDTH = 250;
const DOCKED_WIDTH = 28 / 3;
const DOCKED_HEIGHT = 56;
const DRAG_THRESHOLD = 5;
const SNAP_TRANSITION_MS = 440;
const DEFAULT_BRAND = "#3b82f6";

function providerCostKey(provider: ProviderUsageSnapshot): string {
  return `${provider.providerId}:${provider.accountEmail ?? ""}`;
}

/**
 * Pick the provider to drive the ball's ring. Prefers the enabled provider
 * closest to its limit so the ball always flags the most urgent quota.
 */
function pickRingProvider(
  providers: ProviderUsageSnapshot[],
  enabled: Set<string>,
): ProviderUsageSnapshot | null {
  const list = providers.filter((p) => enabled.has(p.providerId));
  if (list.length === 0) return null;
  return [...list].sort((a, b) => a.primary.remainingPercent - b.primary.remainingPercent)[0];
}

function toneFor(remaining: number, high: number, crit: number): "ok" | "warn" | "crit" {
  if (remaining <= crit) return "crit";
  if (remaining <= high) return "warn";
  return "ok";
}

function Ring({
  percent,
  tone,
  brand,
  label,
}: {
  percent: number;
  tone: "ok" | "warn" | "crit";
  brand: string;
  label: string;
}) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, percent));
  const arc = (clamped / 100) * c;
  return (
    <svg className="floatball__ring" width="60" height="60" viewBox="0 0 60 60">
      <circle className="floatball__ring-track" cx="30" cy="30" r={r} />
      <circle
        className={`floatball__ring-arc floatball__ring-arc--${tone}`}
        cx="30"
        cy="30"
        r={r}
        strokeDasharray={`${arc.toFixed(3)} ${(c - arc).toFixed(3)}`}
        strokeDashoffset={0}
        transform="rotate(-90 30 30)"
        style={{ "--brand": brand } as CSSProperties}
      />
      <text x="30" y="31" className="floatball__ring-label">
        {label}
      </text>
    </svg>
  );
}

function DockedBar({ percent, error }: { percent: number; error: boolean }) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div className="floatball__dock">
      <span
        className={`floatball__dock-fill${error ? " floatball__dock-fill--error" : ""}`}
        style={{ height: error ? "100%" : `${clamped}%` }}
      />
    </div>
  );
}

/**
 * The always-on-top circular quota float ball.
 *
 * Collapsed it renders a 60x60 ring showing the most-urgent enabled
 * provider's remaining capacity. Clicking expands it into a compact detail
 * card that lists every enabled provider's capacity and (when configured)
 * reset time. Dragging never leaves the workspace because the native layer
 * clamps the window into the monitor work area.
 */
export default function FloatBall({ state }: { state: BootstrapState }) {
  const { t } = useLocale();
  const { providers } = useProviders({ refreshOnMount: false });
  const [expanded, setExpanded] = useState(false);
  const [dockedEdge, setDockedEdge] = useState<DockedEdge | null>(null);
  const [snappingEdge, setSnappingEdge] = useState<DockedEdge | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const dragStartedRef = useRef(false);
  const dockedEdgeRef = useRef<DockedEdge | null>(null);
  const snappingEdgeRef = useRef<DockedEdge | null>(null);
  const collapsedPositionRef = useRef<{ x: number; y: number } | null>(null);
  const ignoreEdgeUntilRef = useRef(0);
  const [settings, setSettings] = useState<SettingsSnapshot>(state.settings);
  const edgeSnapEnabledRef = useRef(settings.floatBallEdgeSnapEnabled);
  const [settingsSeed, setSettingsSeed] = useState<SettingsSnapshot>(state.settings);
  if (state.settings !== settingsSeed) {
    setSettingsSeed(state.settings);
    setSettings(state.settings);
  }

  useEffect(() => {
    document.body.classList.add("floatball-window");
    return () => {
      document.body.classList.remove("floatball-window");
    };
  }, []);

  const onMouseDown = useCallback((event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    pointerStartRef.current = {
      x: event.clientX,
      y: event.clientY,
    };
    dragStartedRef.current = false;
  }, []);

  const onMouseMove = useCallback((event: MouseEvent<HTMLElement>) => {
    const start = pointerStartRef.current;
    if (!start || dragStartedRef.current) return;
    const distance = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (distance < DRAG_THRESHOLD) return;
    dragStartedRef.current = true;
    void getCurrentWindow()
      .startDragging()
      .catch(() => {})
      .finally(() => {
        pointerStartRef.current = null;
      });
  }, []);

  useEffect(() => {
    dockedEdgeRef.current = dockedEdge;
  }, [dockedEdge]);

  useEffect(() => {
    snappingEdgeRef.current = snappingEdge;
  }, [snappingEdge]);

  useEffect(() => {
    edgeSnapEnabledRef.current = settings.floatBallEdgeSnapEnabled;
    if (settings.floatBallEdgeSnapEnabled || (!dockedEdge && !snappingEdge)) return;
    ignoreEdgeUntilRef.current = Date.now() + 400;
    dockedEdgeRef.current = null;
    snappingEdgeRef.current = null;
    setDockedEdge(null);
    setSnappingEdge(null);
  }, [settings.floatBallEdgeSnapEnabled, dockedEdge, snappingEdge]);

  useEffect(() => {
    const unlisten = listen<DockedEdge>(FLOAT_BALL_EDGE_TOUCHED_EVENT, (event) => {
      if (
        Date.now() < ignoreEdgeUntilRef.current ||
        !edgeSnapEnabledRef.current ||
        dockedEdgeRef.current ||
        snappingEdgeRef.current
      ) return;
      const edge = event.payload;
      const dpr =
        Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
          ? window.devicePixelRatio
          : 1;
      snappingEdgeRef.current = edge;
      collapsedPositionRef.current = null;
      setExpanded(false);
      setSnappingEdge(edge);
      window.setTimeout(() => {
        void dockFloatBall(
          edge,
          Math.round(DOCKED_WIDTH * dpr),
          Math.round(DOCKED_HEIGHT * dpr),
        )
          .then(() => {
            dockedEdgeRef.current = edge;
            setDockedEdge(edge);
          })
          .catch(() => {})
          .finally(() => {
            snappingEdgeRef.current = null;
            setSnappingEdge(null);
          });
      }, SNAP_TRANSITION_MS);
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  const onMouseUp = useCallback((_event: MouseEvent<HTMLElement>) => {
    const start = pointerStartRef.current;
    if (!start) return;
    pointerStartRef.current = null;
    if (dragStartedRef.current) return;
    if (snappingEdge) return;
    if (dockedEdge) {
      ignoreEdgeUntilRef.current = Date.now() + 400;
      dockedEdgeRef.current = null;
      setDockedEdge(null);
      collapsedPositionRef.current = null;
      setExpanded(false);
    } else if (expanded) {
      setExpanded(false);
    } else {
      void getCurrentWindow()
        .outerPosition()
        .then((position) => {
          collapsedPositionRef.current = { x: position.x, y: position.y };
          setExpanded(true);
        })
        .catch(() => setExpanded(true));
    }
  }, [dockedEdge, expanded, snappingEdge]);

  const onMouseLeave = useCallback(() => {
    if (dragStartedRef.current) return;
    pointerStartRef.current = null;
  }, []);

  useEffect(() => {
    const baseMs = Math.max(60_000, settings.refreshIntervalSecs * 1000);
    const intervalMs = settings.lowPowerMode
      ? Math.max(baseMs, 30 * 60 * 1000)
      : baseMs;
    const tick = () => {
      void refreshProvidersIfStale().catch(() => {});
    };
    tick();
    const id = setInterval(tick, intervalMs);
    return () => clearInterval(id);
  }, [settings.refreshIntervalSecs, settings.lowPowerMode]);

  useEffect(() => {
    const unlisten = listen(FLOAT_BALL_CONFIG_CHANGED_EVENT, () => {
      void getSettingsSnapshot().then(setSettings).catch(() => {});
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  // Size transitions are driven by the expanded flag: native window resize
  // keeps the Win32 interaction flags consistent through the same entry point.
  const resizeTimerRef = useRef<number | null>(null);
  useEffect(() => {
    const dpr =
      Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1;
    if (resizeTimerRef.current !== null) {
      window.clearTimeout(resizeTimerRef.current);
    }
    resizeTimerRef.current = window.setTimeout(() => {
      resizeTimerRef.current = null;
      ignoreEdgeUntilRef.current = Date.now() + 400;
      const restorePosition = !dockedEdge && !expanded ? collapsedPositionRef.current : null;
      void resizeFloatBall(
        Math.round(dockedEdge ? DOCKED_WIDTH : expanded ? EXPANDED_WIDTH : COLLAPSED_SIZE) * dpr,
        Math.round(dockedEdge ? DOCKED_HEIGHT : expanded ? 340 : COLLAPSED_SIZE) * dpr,
        restorePosition,
      )
        .catch(() => {})
        .finally(() => {
          if (restorePosition === collapsedPositionRef.current) {
            collapsedPositionRef.current = null;
          }
        });
    }, 120);
    return () => {
      if (resizeTimerRef.current !== null) {
        window.clearTimeout(resizeTimerRef.current);
      }
    };
  }, [dockedEdge, expanded]);

  const enabled = useMemo(() => new Set(settings.enabledProviders), [settings.enabledProviders]);
  const visible = useMemo(
    () =>
      providers
        .filter((p) => enabled.has(p.providerId))
        .sort((a, b) => b.primary.usedPercent - a.primary.usedPercent),
    [providers, enabled],
  );

  const ring = useMemo(() => pickRingProvider(providers, enabled), [providers, enabled]);
  const highRemaining = Math.max(0, 100 - settings.highUsageThreshold);
  const critRemaining = Math.max(0, 100 - settings.criticalUsageThreshold);
  const ringPercent = ring
    ? Math.max(0, Math.min(100, ring.primary.remainingPercent))
    : 100;
  const ringHasError = Boolean(ring?.error);
  const ringBrand = ring ? getProviderIcon(ring.providerId).brandColor : DEFAULT_BRAND;
  const ringTone = ring
    ? toneFor(ring.primary.remainingPercent, highRemaining, critRemaining)
    : "ok";
  const ringLabel = ring && !ringHasError
    ? `${Math.round(ring.primary.remainingPercent)}`
    : "—";

  return (
    <div
      role="button"
      tabIndex={-1}
      aria-label={t("AppName")}
      className={`floatball${expanded ? " floatball--expanded" : ""}${snappingEdge ? ` floatball--snapping floatball--snapping-${snappingEdge}` : ""}${dockedEdge ? ` floatball--docked floatball--docked-${dockedEdge}` : ""}`}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseLeave}
    >
      {dockedEdge ? (
        <DockedBar percent={ringPercent} error={ringHasError} />
      ) : expanded ? (
        <div className="floatball__panel">
          <div className="floatball__panel-head">
            <Ring percent={ringPercent} tone={ringTone} brand={ringBrand} label={ringLabel} />
            <div className="floatball__panel-title">
              <span className="floatball__panel-name">{t("AppName")}</span>
              <span className="floatball__panel-sub">{t("FloatBallQuotaSummary")}</span>
            </div>
          </div>
          <div className="floatball__providers">
            {visible.length === 0 ? (
              <div className="floatball__empty">
                {t("FloatBarNoProviders")}
              </div>
            ) : (
              visible.map((p) => (
                <ProviderRow
                  key={providerCostKey(p)}
                  provider={p}
                  highRemaining={highRemaining}
                  critRemaining={critRemaining}
                  showAsUsed={settings.showAsUsed}
                  resetRelative={settings.resetTimeRelative}
                  usedSuffix={t("PanelUsedSuffix")}
                  remainingSuffix={t("FloatBarRemainingSuffix")}
                />
              ))
            )}
          </div>
        </div>
      ) : (
        <div className="floatball__orb">
          <Ring percent={ringPercent} tone={ringTone} brand={ringBrand} label={ringLabel} />
        </div>
      )}
    </div>
  );
}

function ProviderRow({
  provider,
  highRemaining,
  critRemaining,
  showAsUsed,
  resetRelative,
  usedSuffix,
  remainingSuffix,
}: {
  provider: ProviderUsageSnapshot;
  highRemaining: number;
  critRemaining: number;
  showAsUsed: boolean;
  resetRelative: boolean;
  usedSuffix: string;
  remainingSuffix: string;
}) {
  const remaining = Math.max(0, Math.min(100, provider.primary.remainingPercent));
  const used = Math.max(0, Math.min(100, provider.primary.usedPercent));
  const displayPercent = showAsUsed ? used : remaining;
  const displaySuffix = showAsUsed ? usedSuffix : remainingSuffix;
  const label = provider.error ? "—" : `${Math.round(displayPercent)}%`;
  const tone = provider.error ? "crit" : toneFor(remaining, highRemaining, critRemaining);
  const resetText = useFormattedResetTime(
    provider.primary.resetsAt,
    provider.primary.resetDescription,
    resetRelative,
  );
  const brand = getProviderIcon(provider.providerId).brandColor;
  return (
    <div className={`floatball__row floatball__row--${tone}`}>
      <span className="floatball__row-icon">
        <ProviderIcon providerId={provider.providerId} size={16} />
      </span>
      <span className="floatball__row-name">
        {provider.displayName}
      </span>
      <span className="floatball__row-track">
        <span
          className="floatball__row-fill"
          style={{ width: `${used}%`, background: brand } as CSSProperties}
        />
      </span>
      <span className="floatball__row-pct">
        {label}
      </span>
      {resetText && (
        <span className="floatball__row-reset">
          {resetText}
        </span>
      )}
    </div>
  );
}
