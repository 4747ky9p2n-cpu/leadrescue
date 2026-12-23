import type { CallStatus, LeadStatus, MessageStatus } from "../lib/types";
import { useI18n } from "../lib/i18n";

const callStyles: Record<CallStatus, string> = {
  answered: "bg-success/10 text-success",
  missed: "bg-warning/10 text-warning",
  busy: "bg-bg text-muted",
  declined: "bg-warning/10 text-warning",
  failed: "bg-danger/10 text-danger",
};

const leadStyles: Record<LeadStatus, string> = {
  new: "bg-brand-50 text-brand-600",
  contacted: "bg-bg text-ink",
  callback_scheduled: "bg-warning/10 text-warning",
  interested: "bg-brand-50 text-brand-700",
  converted: "bg-success/10 text-success",
  lost: "bg-bg text-muted",
};

const messageStyles: Record<MessageStatus, string> = {
  pending: "bg-bg text-muted",
  sent: "bg-brand-50 text-brand-600",
  delivered: "bg-success/10 text-success",
  failed: "bg-danger/10 text-danger",
  received: "bg-brand-50 text-brand-600",
};

const dotStyles: Record<string, string> = {
  answered: "bg-success",
  missed: "bg-warning",
  busy: "bg-muted",
  declined: "bg-warning",
  failed: "bg-danger",
  new: "bg-brand-500",
  contacted: "bg-navy-700",
  callback_scheduled: "bg-warning",
  interested: "bg-brand-700",
  converted: "bg-success",
  lost: "bg-muted",
  pending: "bg-muted",
  sent: "bg-brand-500",
  delivered: "bg-success",
  received: "bg-brand-500",
};

export function CallStatusBadge({ status }: { status: CallStatus }) {
  const { t } = useI18n();
  return (
    <span className={`chip ${callStyles[status]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dotStyles[status]}`} />
      {t(`callStatus.${status}`)}
    </span>
  );
}

export function LeadStatusBadge({ status }: { status: LeadStatus }) {
  const { t } = useI18n();
  return (
    <span className={`chip ${leadStyles[status]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dotStyles[status]}`} />
      {t(`leadStatus.${status}`)}
    </span>
  );
}

export function MessageStatusBadge({ status }: { status: MessageStatus }) {
  const { t } = useI18n();
  return <span className={`chip ${messageStyles[status]}`}>{t(`msgStatus.${status}`)}</span>;
}

export const leadStatusColors: Record<LeadStatus, string> = {
  new: "#3678F6",
  contacted: "#213453",
  callback_scheduled: "#F59E0B",
  interested: "#1C4FBA",
  converted: "#16A36A",
  lost: "#B5BDCC",
};
