import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, Copy, Info, MailPlus, ShieldCheck, Trash2, UserCog, UserRound, UsersRound } from "lucide-react";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { formatDate } from "../lib/format";
import type { Role, TeamInvite, TeamInviteCreated, TeamMember } from "../lib/types";
import { Avatar, EmptyState, ErrorBlock, PageHeader, Spinner, TableSkeleton } from "../components/ui";

const ROLE_STYLES: Record<Role, string> = {
  owner: "bg-navy-900 text-white",
  admin: "bg-brand-50 text-brand-700",
  employee: "bg-bg text-ink",
};

const ROLE_ICONS: Record<Role, typeof UserRound> = {
  owner: ShieldCheck,
  admin: UserCog,
  employee: UserRound,
};

export function TeamPage() {
  const { user, organization } = useAuth();
  const { t, locale } = useI18n();
  const timeZone = organization?.timezone;
  const isOwner = user?.role === "owner";
  const canInvite = (user?.role === "owner" || user?.role === "admin") && !organization?.readOnly;

  const [team, setTeam] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);

  const [invites, setInvites] = useState<TeamInvite[]>([]);
  const [invitesError, setInvitesError] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "employee">("employee");
  const [inviting, setInviting] = useState(false);
  const [inviteFormError, setInviteFormError] = useState<string | null>(null);
  const [inviteResult, setInviteResult] = useState<TeamInviteCreated | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<TeamMember[]>("/team");
      setTeam(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.errorTitle"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  const loadInvites = useCallback(async () => {
    try {
      const res = await api<TeamInvite[]>("/team/invites");
      setInvites(res.data);
      setInvitesError(null);
    } catch (err) {
      setInvitesError(err instanceof Error ? err.message : t("team.invite.error"));
    }
  }, [t]);

  useEffect(() => {
    void load();
    if (canInvite) void loadInvites();
  }, [load, loadInvites, reloadKey, canInvite]);

  const createInvite = async (event: FormEvent) => {
    event.preventDefault();
    if (inviting || !inviteEmail.trim()) return;
    setInviting(true);
    setInviteFormError(null);
    setInviteResult(null);
    setCopied(false);
    try {
      const res = await api<TeamInviteCreated>("/team/invites", {
        method: "POST",
        body: { email: inviteEmail.trim(), role: inviteRole },
      });
      setInviteResult(res.data);
      setInviteEmail("");
      await loadInvites();
    } catch (err) {
      if (err instanceof ApiError && err.code === "EMAIL_TAKEN") setInviteFormError(t("team.invite.emailTaken"));
      else if (err instanceof ApiError && err.status === 403) setInviteFormError(t("team.invite.forbidden"));
      else setInviteFormError(err instanceof Error ? err.message : t("team.invite.error"));
    } finally {
      setInviting(false);
    }
  };

  const revokeInvite = async (id: string) => {
    if (revokingId) return;
    setRevokingId(id);
    setInvitesError(null);
    try {
      await api(`/team/invites/${id}`, { method: "DELETE" });
      setInvites((previous) => previous.filter((invite) => invite.id !== id));
    } catch (err) {
      setInvitesError(err instanceof Error ? err.message : t("team.invite.error"));
    } finally {
      setRevokingId(null);
    }
  };

  const copyInviteLink = async () => {
    if (!inviteResult?.inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteResult.inviteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard access denied: the user can select the link manually.
    }
  };

  const counts = useMemo(() => {
    const result: Record<Role, number> = { owner: 0, admin: 0, employee: 0 };
    for (const member of team) result[member.role] += 1;
    return result;
  }, [team]);

  const changeRole = async (member: TeamMember, role: "admin" | "employee") => {
    if (savingId) return;
    setSavingId(member.id);
    setActionError(null);
    setSavedFlash(false);
    try {
      const res = await api<TeamMember>(`/team/${member.id}`, { method: "PATCH", body: { role } });
      setTeam((previous) => previous.map((item) => (item.id === member.id ? res.data : item)));
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 2200);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : t("team.roleChangeError"));
    } finally {
      setSavingId(null);
    }
  };

  const roleDescription: Record<Role, string> = {
    owner: t("team.roles.owner"),
    admin: t("team.roles.admin"),
    employee: t("team.roles.employee"),
  };

  return (
    <div>
      <PageHeader title={t("team.title")} subtitle={t("team.subtitle")} />

      <div className="mb-4 grid gap-4 md:grid-cols-3">
        {(["owner", "admin", "employee"] as Role[]).map((role) => {
          const Icon = ROLE_ICONS[role];
          return (
            <div key={role} className="card p-5">
              <div className="flex items-start justify-between gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
                  <Icon className="h-4 w-4" aria-hidden />
                </span>
                <span className="rounded-full bg-bg px-2 py-0.5 text-[11px] font-semibold text-muted tabular-nums">
                  {counts[role]}
                </span>
              </div>
              <p className="mt-3 text-sm font-semibold text-ink">{t(`layout.role.${role}`)}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">{roleDescription[role]}</p>
            </div>
          );
        })}
      </div>

      {actionError ? (
        <p className="mb-4 rounded-xl bg-danger/10 px-4 py-2.5 text-sm text-danger" role="alert">
          {actionError}
        </p>
      ) : null}

      {loading && team.length === 0 ? (
        <div className="card overflow-hidden">
          <TableSkeleton rows={4} cols={4} />
        </div>
      ) : error && team.length === 0 ? (
        <ErrorBlock message={error} onRetry={() => setReloadKey((key) => key + 1)} />
      ) : team.length === 0 ? (
        <div className="card">
          <EmptyState title={t("team.empty")} />
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
            <p className="text-sm font-semibold text-ink">{t("team.count", { count: team.length })}</p>
            {savedFlash ? (
              <span className="chip bg-success/10 text-success" role="status">
                <Check className="h-3.5 w-3.5" aria-hidden />
                {t("team.roleSaved")}
              </span>
            ) : null}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-line bg-bg/60 text-xs uppercase tracking-wide text-muted">
                  <th className="px-5 py-3 font-medium">{t("team.col.member")}</th>
                  <th className="px-4 py-3 font-medium">{t("team.col.role")}</th>
                  <th className="px-4 py-3 font-medium">{t("team.col.assignedLeads")}</th>
                  <th className="px-5 py-3 font-medium">{t("team.col.created")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {team.map((member) => {
                  const editable = isOwner && member.role !== "owner" && member.id !== user?.id;
                  return (
                    <tr key={member.id} className="align-middle">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <Avatar name={member.name} size="md" />
                          <div className="min-w-0">
                            <p className="flex items-center gap-2 font-medium text-ink">
                              <span className="truncate">{member.name}</span>
                              {member.id === user?.id ? (
                                <span className="rounded-full bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700">{t("team.you")}</span>
                              ) : null}
                            </p>
                            <p className="truncate text-xs text-muted">{member.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        {editable ? (
                          <div className="flex items-center gap-2">
                            <label className="sr-only" htmlFor={`role-${member.id}`}>
                              {t("team.col.role")}
                            </label>
                            <select
                              id={`role-${member.id}`}
                              className="input h-9 w-[140px] text-sm"
                              value={member.role}
                              disabled={savingId === member.id}
                              onChange={(event) => void changeRole(member, event.target.value as "admin" | "employee")}
                            >
                              <option value="admin">{t("layout.role.admin")}</option>
                              <option value="employee">{t("layout.role.employee")}</option>
                            </select>
                            {savingId === member.id ? <Spinner className="text-muted" /> : null}
                          </div>
                        ) : (
                          <span className={`chip ${ROLE_STYLES[member.role]}`}>
                            {member.role === "owner" ? <ShieldCheck className="h-3 w-3" aria-hidden /> : null}
                            {t(`layout.role.${member.role}`)}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="inline-flex items-center gap-1.5 text-ink tabular-nums">
                          <UsersRound className="h-3.5 w-3.5 text-muted" aria-hidden />
                          {member.assignedLeads}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3.5 text-muted">{formatDate(member.createdAt, locale, timeZone)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {canInvite ? (
        <div className="card mt-4 overflow-hidden">
          <div className="border-b border-line px-5 py-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-ink">
              <MailPlus className="h-4 w-4 text-brand-600" aria-hidden />
              {t("team.invite.title")}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted">{t("team.invite.subtitle")}</p>
          </div>

          <form onSubmit={createInvite} className="grid gap-3 px-5 py-4 sm:grid-cols-[1fr_160px_auto] sm:items-end" noValidate>
            <div>
              <label htmlFor="invite-email" className="label">
                {t("team.invite.email")}
              </label>
              <input
                id="invite-email"
                type="email"
                required
                className="input h-10"
                placeholder="name@unternehmen.de"
                value={inviteEmail}
                onChange={(event) => setInviteEmail(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="invite-role" className="label">
                {t("team.invite.role")}
              </label>
              <select
                id="invite-role"
                className="input h-10"
                value={inviteRole}
                onChange={(event) => setInviteRole(event.target.value as "admin" | "employee")}
              >
                <option value="employee">{t("layout.role.employee")}</option>
                {isOwner ? <option value="admin">{t("layout.role.admin")}</option> : null}
              </select>
            </div>
            <button type="submit" className="btn-primary h-10" disabled={inviting || !inviteEmail.trim()}>
              {inviting ? (
                <>
                  <Spinner />
                  {t("team.invite.submitting")}
                </>
              ) : (
                t("team.invite.submit")
              )}
            </button>
          </form>

          {inviteFormError ? (
            <p role="alert" className="mx-5 mb-4 rounded-xl bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
              {inviteFormError}
            </p>
          ) : null}

          {inviteResult ? (
            <div className="mx-5 mb-4 rounded-xl border border-success/30 bg-success/10 px-4 py-3 text-sm text-ink" role="status">
              {inviteResult.emailSent ? (
                <p className="flex items-center gap-2 text-success">
                  <Check className="h-4 w-4 shrink-0" aria-hidden />
                  {t("team.invite.createdEmail")}
                </p>
              ) : (
                <>
                  <p className="leading-relaxed">{t("team.invite.createdLink")}</p>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <input
                      readOnly
                      className="input h-9 flex-1 font-mono text-xs"
                      value={inviteResult.inviteUrl ?? ""}
                      aria-label={t("team.invite.linkLabel")}
                      onFocus={(event) => event.currentTarget.select()}
                    />
                    <button type="button" className="btn-secondary h-9 shrink-0" onClick={() => void copyInviteLink()}>
                      {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                      {copied ? t("team.invite.copied") : t("team.invite.copy")}
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : null}

          <div className="border-t border-line px-5 py-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">
              {t("team.invite.pending")}
              {invites.length > 0 ? ` (${invites.length})` : ""}
            </p>
            {invitesError ? (
              <p role="alert" className="mt-2 text-sm text-danger">
                {invitesError}
              </p>
            ) : null}
            {invites.length === 0 ? (
              <p className="mt-2 text-sm text-muted">{t("team.invite.none")}</p>
            ) : (
              <ul className="mt-2 divide-y divide-line">
                {invites.map((invite) => (
                  <li key={invite.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink">{invite.email}</p>
                      <p className="text-xs text-muted">
                        {t(`layout.role.${invite.role}`)} · {t("team.invite.expires", { date: formatDate(invite.expiresAt, locale, timeZone) })}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary h-8 px-2.5 text-xs"
                      disabled={revokingId === invite.id}
                      onClick={() => void revokeInvite(invite.id)}
                    >
                      {revokingId === invite.id ? <Spinner /> : <Trash2 className="h-3.5 w-3.5" aria-hidden />}
                      {t("team.invite.revoke")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-4 flex items-start gap-2 rounded-xl border border-line bg-white px-4 py-3 text-xs leading-relaxed text-muted">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {t("team.inviteNote")}
        </p>
      )}
    </div>
  );
}
