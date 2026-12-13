import { useI18n } from "../../../../shared/i18n";
import { Button, Dialog } from "../../../../shared/ui";
import { themeGuideSections } from "./themeGuideContent";
import "./theme-guide-dialog.css";

/** The theme development guide: what a theme is made of and the rules a theme has to keep. */
export function ThemeGuideDialog({ onClose, open }: { onClose: () => void; open: boolean }) {
  const { language, t } = useI18n();
  return (
    <Dialog
      className="theme-guide-dialog"
      closeLabel={t("common.close")}
      closeOnBackdrop
      footer={<Button onClick={onClose}>{t("common.close")}</Button>}
      onClose={onClose}
      open={open}
      title={t("chat.theme.customizer.guideTitle")}
    >
      <div className="theme-guide-dialog__body">
        {themeGuideSections(language).map((section, index) => (
          <section className="theme-guide-dialog__section" key={section.title}>
            <h3>
              <span aria-hidden>{index + 1}</span>
              {section.title}
            </h3>
            {section.intro ? <p>{section.intro}</p> : null}
            {section.items.length > 0 ? (
              <ul>
                {section.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
      </div>
    </Dialog>
  );
}
