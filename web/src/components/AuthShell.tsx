import type { ReactNode } from "react";
import { Megaphone } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { LegalLinks } from "./LegalLinks";

/** Centered card layout for public account pages (invite, password reset). */
export function AuthShell({ children }: { children: ReactNode }) {
  const { locale, setLocale } = useI18n();
  return (
    <div className="flex min-h-screen flex-col bg-bg px-4 py-8 sm:px-6">
      <div className="mx-auto flex w-full max-w-[460px] items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-500 text-white">
            <Megaphone className="h-4 w-4" aria-hidden />
          </span>
          <span className="text-lg font-semibold tracking-tight text-ink">
            Missed<span className="text-brand-500">Lead</span>
          </span>
        </div>
        <div className="flex rounded-lg border border-line bg-white p-0.5 text-xs font-medium">
          {(["de", "en"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setLocale(option)}
              className={`rounded-md px-2.5 py-1.5 transition ${
                locale === option ? "bg-navy-900 text-white" : "text-muted hover:text-ink"
              }`}
            >
              {option.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      <div className="mx-auto flex w-full max-w-[460px] flex-1 flex-col justify-center py-8">
        <div className="card p-6 sm:p-8">{children}</div>
      </div>
      <div className="mx-auto w-full max-w-[460px] pb-2">
        <LegalLinks />
      </div>
    </div>
  );
}
