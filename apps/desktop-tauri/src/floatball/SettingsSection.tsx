import { Field, Toggle } from "../components/FormControls";
import { useLocale } from "../hooks/useLocale";
import type { SettingsSnapshot, SettingsUpdate } from "../types/bridge";

interface Props {
  settings: SettingsSnapshot;
  saving: boolean;
  set: (patch: SettingsUpdate) => void;
}

/**
 * Settings UI block for the quota float ball. Rendered as one row in the
 * Display tab — kept in this module so the Display tab only imports a
 * single component.
 */
export default function FloatBallSettingsSection({ settings, saving, set }: Props) {
  const { t } = useLocale();

  return (
    <section className="settings-section">
      <h3 className="settings-section__title">{t("FloatBallSectionTitle")}</h3>
      <div className="settings-section__group">
        <Field
          label={t("FloatBallShowFloatingBall")}
          description={t("FloatBallShowFloatingBallHelper")}
          leading
        >
          <Toggle
            checked={settings.floatBallEnabled}
            ariaLabel={t("FloatBallShowFloatingBall")}
            disabled={saving}
            onChange={(v) => set({ floatBallEnabled: v })}
          />
        </Field>
        <Field
          label={t("FloatBallEdgeSnap")}
          description={t("FloatBallEdgeSnapHelper")}
          leading
        >
          <Toggle
            checked={settings.floatBallEdgeSnapEnabled}
            ariaLabel={t("FloatBallEdgeSnap")}
            disabled={saving || !settings.floatBallEnabled}
            onChange={(v) => set({ floatBallEdgeSnapEnabled: v })}
          />
        </Field>
      </div>
    </section>
  );
}
