import { useState } from "react";
import { Bell, Building2, Database, MessageSquareText, Phone, ShieldCheck, type LucideIcon } from "lucide-react";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { PageHeader } from "../../components/ui";
import { CompanySection } from "./CompanySection";
import { PhoneSection } from "./PhoneSection";
import { NotificationsSection } from "./NotificationsSection";
import { SecuritySection } from "./SecuritySection";
import { PrivacySection } from "./PrivacySection";
import { TemplatesSection } from "./TemplatesSection";

type SectionKey = "company" | "phone" | "messages" | "notifications" | "security" | "privacy";

const SECTIONS: { key: SectionKey; icon: LucideIcon; labelKey: string; ownerOnly?: boolean }[] = [
  { key: "company", icon: Building2, labelKey: "settings.tab.company" },
  { key: "phone", icon: Phone, labelKey: "settings.tab.phone" },
  { key: "messages", icon: MessageSquareText, labelKey: "settings.tab.messages" },
  { key: "notifications", icon: Bell, labelKey: "settings.tab.notifications" },
  { key: "security", icon: ShieldCheck, labelKey: "settings.tab.security" },
  { key: "privacy", icon: Database, labelKey: "settings.tab.privacy", ownerOnly: true },
];

export function SettingsPage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const [section, setSection] = useState<SectionKey>("company");
  const canManage = user?.role === "owner" || user?.role === "admin";
  const sections = SECTIONS.filter((item) => !item.ownerOnly || user?.role === "owner");

  return (
    <div>
      <PageHeader title={t("settings.title")} subtitle={t("settings.subtitle")} />

      <div className="grid items-start gap-4 lg:grid-cols-[230px_1fr]">
        <nav className="card flex gap-1 overflow-x-auto p-2 lg:flex-col" aria-label={t("settings.title")}>
          {sections.map((item) => {
            const Icon = item.icon;
            const active = section === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setSection(item.key)}
                aria-pressed={active}
                className={`flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  active ? "bg-brand-50 text-brand-700" : "text-muted hover:bg-bg hover:text-ink"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden />
                <span className="whitespace-nowrap">{t(item.labelKey)}</span>
              </button>
            );
          })}
        </nav>

        <div className="min-w-0 space-y-4">
          {!canManage ? (
            <p className="rounded-xl border border-line bg-white px-4 py-2.5 text-xs text-muted" role="note">
              {t("settings.readOnly")}
            </p>
          ) : null}
          {section === "company" ? <CompanySection canManage={canManage} /> : null}
          {section === "phone" ? <PhoneSection /> : null}
          {section === "messages" ? <TemplatesSection canManage={canManage} /> : null}
          {section === "notifications" ? <NotificationsSection canManage={canManage} /> : null}
          {section === "security" ? <SecuritySection /> : null}
          {section === "privacy" && user?.role === "owner" ? <PrivacySection /> : null}
        </div>
      </div>
    </div>
  );
}
