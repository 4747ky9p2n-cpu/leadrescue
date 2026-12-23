import { useCallback, useEffect, useState } from "react";
import { Check, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import type { MessageTemplate } from "../../lib/types";
import { EmptyState, ErrorBlock, LoadingBlock, Spinner } from "../../components/ui";

interface TemplateForm {
  name: string;
  language: "de" | "en";
  body: string;
  isDefault: boolean;
}

const EMPTY_FORM: TemplateForm = { name: "", language: "de", body: "", isDefault: false };
const MAX_BODY = 1600;

export function TemplatesSection({ canManage }: { canManage: boolean }) {
  const { t } = useI18n();
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<TemplateForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<MessageTemplate[]>("/templates");
      setTemplates(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.errorTitle"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const flashSaved = () => {
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 2200);
  };

  const startNew = () => {
    setEditingId("new");
    setForm({ ...EMPTY_FORM, language: templates.some((item) => item.language === "de") ? "de" : "en" });
    setFormError(null);
    setActionError(null);
  };

  const startEdit = (template: MessageTemplate) => {
    setEditingId(template.id);
    setForm({ name: template.name, language: template.language, body: template.body, isDefault: template.isDefault });
    setFormError(null);
    setActionError(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setFormError(null);
  };

  const save = async () => {
    if (saving) return;
    if (!form.name.trim() || !form.body.trim()) {
      setFormError(t("settings.templates.required"));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const body = { name: form.name.trim(), language: form.language, body: form.body.trim(), isDefault: form.isDefault };
      if (editingId === "new") {
        await api<MessageTemplate>("/templates", { method: "POST", body });
      } else if (editingId) {
        await api<MessageTemplate>(`/templates/${editingId}`, { method: "PATCH", body });
      }
      setEditingId(null);
      flashSaved();
      setReloadKey((key) => key + 1);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t("settings.templates.error"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (template: MessageTemplate) => {
    if (deletingId) return;
    if (!window.confirm(t("settings.templates.confirmDelete"))) return;
    setDeletingId(template.id);
    setActionError(null);
    try {
      await api(`/templates/${template.id}`, { method: "DELETE" });
      setTemplates((previous) => previous.filter((item) => item.id !== template.id));
      if (editingId === template.id) setEditingId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t("settings.templates.deleteError"));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">{t("settings.templates.title")}</h2>
            <p className="mt-0.5 text-xs text-muted">{t("settings.templates.subtitle")}</p>
          </div>
          <div className="flex items-center gap-2">
            {savedFlash ? (
              <span className="chip bg-success/10 text-success" role="status">
                <Check className="h-3.5 w-3.5" aria-hidden />
                {t("settings.templates.saved")}
              </span>
            ) : null}
            {canManage && editingId === null ? (
              <button type="button" className="btn-primary h-9 px-3.5 text-xs" onClick={startNew}>
                <Plus className="h-3.5 w-3.5" aria-hidden />
                {t("settings.templates.new")}
              </button>
            ) : null}
          </div>
        </div>

        {editingId !== null ? (
          <div className="mt-4 rounded-xl border border-line bg-bg/50 p-4">
            <p className="text-sm font-semibold text-ink">
              {editingId === "new" ? t("settings.templates.new") : t("settings.templates.edit")}
            </p>
            <div className="mt-3 grid gap-4 sm:grid-cols-[1.4fr_0.6fr]">
              <div>
                <label className="label" htmlFor="tpl-name">
                  {t("settings.templates.name")}
                </label>
                <input id="tpl-name" className="input" value={form.name} maxLength={100} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="tpl-language">
                  {t("settings.templates.language")}
                </label>
                <select
                  id="tpl-language"
                  className="input"
                  value={form.language}
                  onChange={(e) => setForm({ ...form, language: e.target.value as "de" | "en" })}
                >
                  <option value="de">{t("layout.language.de")}</option>
                  <option value="en">{t("layout.language.en")}</option>
                </select>
              </div>
            </div>
            <div className="mt-4">
              <label className="label" htmlFor="tpl-body">
                {t("settings.templates.body")}
              </label>
              <textarea
                id="tpl-body"
                className="input h-24 resize-none py-2.5"
                value={form.body}
                maxLength={MAX_BODY}
                onChange={(e) => setForm({ ...form, body: e.target.value })}
              />
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <span>{t("settings.templates.smsHint")}</span>
                <span className="tabular-nums">{t("settings.templates.charCount", { count: form.body.length })}</span>
              </div>
            </div>
            <label className="mt-3.5 inline-flex cursor-pointer items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-line accent-brand-500"
                checked={form.isDefault}
                onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
              />
              {t("settings.templates.setDefault")}
            </label>

            {formError ? (
              <p className="mt-3 rounded-xl bg-danger/10 px-3.5 py-2 text-sm text-danger" role="alert">
                {formError}
              </p>
            ) : null}

            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn-secondary h-9 px-3.5 text-xs" onClick={cancelEdit} disabled={saving}>
                {t("common.cancel")}
              </button>
              <button type="button" className="btn-primary h-9 px-3.5 text-xs" onClick={() => void save()} disabled={saving || !form.name.trim() || !form.body.trim()}>
                {saving ? <Spinner /> : <Check className="h-3.5 w-3.5" aria-hidden />}
                {t("settings.templates.save")}
              </button>
            </div>
          </div>
        ) : null}

        {actionError ? (
          <p className="mt-4 rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger" role="alert">
            {actionError}
          </p>
        ) : null}

        {loading && templates.length === 0 ? (
          <LoadingBlock />
        ) : error && templates.length === 0 ? (
          <div className="mt-4">
            <ErrorBlock message={error} onRetry={() => setReloadKey((key) => key + 1)} />
          </div>
        ) : templates.length === 0 ? (
          <EmptyState title={t("settings.templates.empty")} />
        ) : (
          <ul className="mt-4 space-y-3">
            {templates.map((template) => (
              <li key={template.id} className="rounded-xl border border-line p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-ink">{template.name}</p>
                    <span className="rounded-md bg-bg px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
                      {template.language}
                    </span>
                    {template.isDefault ? (
                      <span className="chip bg-brand-50 text-brand-700">
                        <Star className="h-3 w-3" aria-hidden />
                        {t("settings.templates.default")}
                      </span>
                    ) : null}
                  </div>
                  {canManage ? (
                    <div className="flex items-center gap-1.5">
                      <button type="button" className="btn-ghost h-8 px-2.5 text-xs" onClick={() => startEdit(template)} disabled={saving}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden />
                        {t("settings.templates.edit")}
                      </button>
                      <button
                        type="button"
                        className="btn-ghost h-8 px-2.5 text-xs text-danger hover:bg-danger/5 hover:text-danger"
                        onClick={() => void remove(template)}
                        disabled={deletingId === template.id}
                      >
                        {deletingId === template.id ? <Spinner /> : <Trash2 className="h-3.5 w-3.5" aria-hidden />}
                        {t("settings.templates.delete")}
                      </button>
                    </div>
                  ) : null}
                </div>
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-ink/80">{template.body}</p>
                <p className="mt-2 text-[11px] text-muted tabular-nums">
                  {t("settings.templates.charCount", { count: template.body.length })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
