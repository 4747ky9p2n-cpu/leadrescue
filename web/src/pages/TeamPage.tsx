import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Info, ShieldCheck, UserCog, UserRound, UsersRound } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { formatDate } from "../lib/format";
import type { Role, TeamMember } from "../lib/types";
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

  const [team, setTeam] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);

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

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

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

      <p className="mt-4 flex items-start gap-2 rounded-xl border border-line bg-white px-4 py-3 text-xs leading-relaxed text-muted">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        {t("team.inviteNote")}
      </p>
    </div>
  );
}
