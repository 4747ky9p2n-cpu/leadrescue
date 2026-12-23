import { useState, type FormEvent } from "react";
import { AlertTriangle, Check, Download, Trash2 } from "lucide-react";
import { api, ApiError, clearTokens } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { Spinner } from "../../components/ui";

export function PrivacySection() {
  const { user, organization } = useAuth();
  const { t } = useI18n();
  const readOnly = Boolean(organization?.readOnly);
  const isOwner = user?.role === "owner";

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exported, setExported] = useState(false);

  const [confirmName, setConfirmName] = useState("");
  const [password, setPassword] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  if (!isOwner) return null;

  const exportData = async () => {
    if (exporting || readOnly) return;
    setExporting(true);
    setExportError(null);
    setExported(false);
    try {
      const res = await api<Record<string, unknown> & { exportedAt?: string }>("/settings/export");
      const date = typeof res.data.exportedAt === "string" ? res.data.exportedAt.slice(0, 10) : new Date().toISOString().slice(0, 10);
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `missedlead-export-${date}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setExported(true);
      window.setTimeout(() => setExported(false), 3200);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : t("settings.privacy.exportError"));
    } finally {
      setExporting(false);
    }
  };

  const nameMatches = typeof organization?.name === "string" && confirmName === organization.name;
  const canDelete = isOwner && !readOnly && nameMatches && password.length > 0 && !deleting;

  const deleteOrganization = async (event: FormEvent) => {
    event.preventDefault();
    if (!canDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api("/settings/organization", { method: "DELETE", body: { confirmName, password } });
      clearTokens();
      window.location.assign("/login");
    } catch (err) {
      if (err instanceof ApiError) {
        const message = err.message.toLowerCase();
        if (message.includes("name")) setDeleteError(t("settings.privacy.deleteNameMismatch"));
        else if (message.includes("password")) setDeleteError(t("settings.privacy.deletePasswordWrong"));
        else setDeleteError(err.message || t("settings.privacy.deleteError"));
      } else {
        setDeleteError(err instanceof Error ? err.message : t("settings.privacy.deleteError"));
      }
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      {readOnly ? (
        <p className="rounded-xl border border-line bg-white px-4 py-2.5 text-xs text-muted" role="note">
          {t("settings.privacy.readOnlyDemo")}
        </p>
      ) : null}

      {/* Export */}
      <div className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
              <Download className="h-4 w-4" aria-hidden />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-ink">{t("settings.privacy.exportTitle")}</h2>
              <p className="mt-0.5 text-xs text-muted">{t("settings.privacy.exportText")}</p>
            </div>
          </div>
          {exported ? (
            <span className="chip bg-success/10 text-success" role="status">
              <Check className="h-3.5 w-3.5" aria-hidden />
              {t("settings.privacy.exported")}
            </span>
          ) : null}
        </div>

        {exportError ? (
          <p className="mt-4 rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger" role="alert">
            {exportError}
          </p>
        ) : null}

        <div className="mt-4 flex justify-end border-t border-line pt-4">
          <button type="button" id="export-data" className="btn-secondary" disabled={exporting || readOnly} onClick={() => void exportData()}>
            {exporting ? <Spinner /> : <Download className="h-4 w-4" aria-hidden />}
            {exporting ? t("settings.privacy.exporting") : t("settings.privacy.exportButton")}
          </button>
        </div>
      </div>

      {/* Delete organization */}
      <form onSubmit={deleteOrganization} className="card border-danger/30 p-5">
        <div className="flex items-start gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-danger/10 text-danger">
            <AlertTriangle className="h-4 w-4" aria-hidden />
          </span>
          <div>
            <h2 className="text-[15px] font-semibold text-danger">{t("settings.privacy.deleteTitle")}</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">{t("settings.privacy.deleteText")}</p>
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="delete-org-name">
              {t("settings.privacy.deleteNameLabel")}
            </label>
            <input
              id="delete-org-name"
              className="input"
              autoComplete="off"
              value={confirmName}
              disabled={readOnly || deleting}
              onChange={(event) => setConfirmName(event.target.value)}
            />
            <p className="mt-1.5 text-xs text-muted">{t("settings.privacy.deleteNameHint", { name: organization?.name ?? "" })}</p>
          </div>
          <div>
            <label className="label" htmlFor="delete-org-password">
              {t("settings.privacy.deletePasswordLabel")}
            </label>
            <input
              id="delete-org-password"
              type="password"
              autoComplete="current-password"
              className="input"
              value={password}
              disabled={readOnly || deleting}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
        </div>

        {deleteError ? (
          <p className="mt-4 rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger" role="alert">
            {deleteError}
          </p>
        ) : null}

        <div className="mt-4 flex justify-end border-t border-line pt-4">
          <button
            type="submit"
            id="delete-org-submit"
            className="btn-secondary border-danger/30 text-danger hover:bg-danger/5"
            disabled={!canDelete}
          >
            {deleting ? <Spinner /> : <Trash2 className="h-4 w-4" aria-hidden />}
            {deleting ? t("settings.privacy.deleting") : t("settings.privacy.deleteButton")}
          </button>
        </div>
      </form>
    </div>
  );
}
