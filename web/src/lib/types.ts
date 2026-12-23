export type Role = "owner" | "admin" | "employee";
export type OrgMode = "demo" | "live";
export type CallStatus = "answered" | "missed" | "busy" | "declined" | "failed";
export type LeadStatus = "new" | "contacted" | "callback_scheduled" | "interested" | "converted" | "lost";
export type MessageDirection = "inbound" | "outbound";
export type MessageStatus = "pending" | "sent" | "delivered" | "failed" | "received";

export interface User {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: Role;
  emailVerified?: boolean;
}

export interface Organization {
  id: string;
  name: string;
  email?: string;
  plan: string;
  subscriptionStatus?: string;
  trialEndsAt?: string | null;
  trialActive?: boolean;
  billingRequired?: boolean;
  mode: OrgMode;
  readOnly?: boolean;
  locale: string;
  timezone: string;
  country?: string;
}

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  mode?: OrgMode;
  demo?: boolean;
  statusCounts?: Record<string, number>;
  hasMore?: boolean;
  emailConfigured?: boolean;
  aiConfigured?: boolean;
}

export interface ApiEnvelope<T> {
  data: T;
  meta?: PageMeta;
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: Role;
  createdAt: string;
  assignedLeads: number;
}

export interface TeamInvite {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
  createdAt: string;
}

export interface TeamInviteCreated extends TeamInvite {
  emailSent: boolean;
  inviteUrl?: string;
}

export interface CallLeadRef {
  id: string;
  name: string | null;
  status: LeadStatus;
  assignedUserId?: string | null;
}

export interface Call {
  id: string;
  callerNumber: string;
  callerName: string | null;
  direction: "inbound" | "outbound";
  status: CallStatus;
  duration: number;
  startedAt: string;
  endedAt: string | null;
  followUpStatus: string | null;
  assignedUserId: string | null;
  assignedUser?: { id: string; name: string } | null;
  lead?: CallLeadRef | null;
  phoneNumber?: { id: string; number: string; label: string | null } | null;
  messages?: Message[];
  isDemo?: boolean;
}

export interface Message {
  id: string;
  direction: MessageDirection;
  content: string;
  status: MessageStatus;
  isAutomated?: boolean;
  errorCode?: string | null;
  createdAt: string;
  readAt?: string | null;
}

export interface LeadNote {
  id: string;
  body: string;
  createdAt: string;
  user: { id: string; name: string } | null;
}

export interface LeadCall {
  id: string;
  status: CallStatus;
  startedAt: string;
  endedAt?: string | null;
  duration: number;
  callerNumber?: string;
  followUpStatus?: string | null;
  phoneNumber?: { id: string; number: string; label: string | null } | null;
}

export interface Lead {
  id: string;
  callId: string | null;
  name: string | null;
  phone: string;
  email: string | null;
  company: string | null;
  description: string | null;
  status: LeadStatus;
  assignedUserId: string | null;
  assignedUser?: { id: string; name: string } | null;
  lastContactAt: string | null;
  nextCallbackAt: string | null;
  createdAt: string;
  updatedAt: string;
  call?: LeadCall | null;
  _count?: { messages: number; notes: number };
  aiSummary?: string | null;
  aiSuggestedAction?: string | null;
  aiGeneratedAt?: string | null;
}

export interface LeadDetail extends Lead {
  messages: Message[];
  notes: LeadNote[];
}

export type TimelineItem =
  | { type: "message"; id: string; timestamp: string; data: { direction: MessageDirection; content: string; status: MessageStatus; isAutomated: boolean } }
  | { type: "note"; id: string; timestamp: string; data: { body: string; user: { id: string; name: string } | null } }
  | { type: "activity"; id: string; timestamp: string; data: { action: string; metadata: Record<string, unknown> | null; user: { id: string; name: string } | null } };

export interface DashboardKpis {
  totalCalls: number;
  missedCalls: number;
  answeredCalls: number;
  recoveredLeads: number;
  pendingCallbacks: number;
  convertedLeads: number;
  recoveryRate: number;
  changes: {
    totalCalls: number | null;
    missedCalls: number | null;
    recoveredLeads: number | null;
    convertedLeads: number | null;
    recoveryRate: number | null;
  };
  range: { from: string; to: string };
}

export interface ChartDay {
  date: string;
  incoming: number;
  answered: number;
  missed: number;
  recoveredLeads: number;
  convertedLeads: number;
}

export interface DashboardCharts {
  daily: ChartDay[];
  statusDistribution: { status: LeadStatus; count: number }[];
  range: { from: string; to: string };
}

export interface ActivityItem {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  user: { id: string; name: string } | null;
}

export interface PendingActions {
  callbacks: { count: number; items: { id: string; name: string | null; phone: string; nextCallbackAt: string | null; assignedUser: { id: string; name: string } | null }[] };
  unassignedLeads: { count: number; items: { id: string; name: string | null; phone: string; status: LeadStatus; createdAt: string }[] };
  unansweredMessages: { count: number; items: { id: string; leadId: string | null; content: string; createdAt: string; lead: { id: string; name: string | null; phone: string } | null }[] };
  failedMessages: { count: number; items: { id: string; leadId: string | null; content: string; errorCode: string | null; createdAt: string; lead: { id: string; name: string | null; phone: string } | null }[] };
}

export interface ThreadSummary {
  lead: { id: string; name: string | null; phone: string; status: LeadStatus; assignedUser: { id: string; name: string } | null };
  lastMessage: Message;
  unreadCount: number;
}

export interface MessageTemplate {
  id: string;
  name: string;
  language: "de" | "en";
  body: string;
  isDefault: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface CompanySettings {
  id: string;
  name: string;
  email: string;
  timezone: string;
  locale: "de" | "en";
  country: string;
  plan: string;
  mode: OrgMode;
  forwardingNumber?: string | null;
}

export type AutomationStatus = "active" | "paused" | "needs_configuration" | "error";

export interface AutomationSettings {
  delaySeconds: number;
  duplicatePrevention: boolean;
  maxMessagesPerNumberPerDay: number;
  quietHours: { enabled: boolean; start: string; end: string };
  respondOutsideWorkingHours: boolean;
}

export interface Automation {
  id: string;
  name: string;
  trigger: string;
  enabled: boolean;
  status: AutomationStatus;
  messageTemplateId: string | null;
  settings: AutomationSettings;
  workingHours: { timezone?: string; days?: Record<string, { open: string; close: string } | null> } | null;
  requirements: { twilioConfigured: boolean; phoneConnected: boolean; templateSelected: boolean };
  lastRunAt: string | null;
  updatedAt: string;
}

export type PhoneConnectionStatus = "demo" | "pending" | "connected" | "error";

export interface PhoneNumberInfo {
  id: string;
  number: string;
  label: string | null;
  provider: string;
  connectionStatus: PhoneConnectionStatus;
  active: boolean;
  createdAt: string;
}

export interface NotificationPrefs {
  newLeadAlerts: boolean;
  incomingMessageAlerts: boolean;
  failedDeliveryAlerts: boolean;
  callbackReminders: boolean;
}

export interface SessionInfo {
  id: string;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  current: boolean;
}

export interface AuthFeatures {
  ai: boolean;
  billing: boolean;
  email: boolean;
  telephony: boolean;
}

export interface AnalyticsTotals {
  leads: number;
  calls: number;
  missedCalls: number;
  answeredCalls: number;
  missedRate: number;
  convertedLeads: number;
  conversionRate: number;
  leadsFromCalls: number;
  smsOutbound: number;
  smsDelivered: number;
  smsFailed: number;
  smsAutomated: number;
  smsInbound: number;
  avgResponseSeconds: number | null;
}

export interface AnalyticsDailyPoint {
  date: string;
  calls: number;
  missed: number;
  leads: number;
  converted: number;
}

export interface AnalyticsOverview {
  range: { from: string; to: string };
  totals: AnalyticsTotals;
  leadsByStatus: { status: LeadStatus; count: number }[];
  callsByStatus: { status: CallStatus; count: number }[];
  daily: AnalyticsDailyPoint[];
  automationRuns: { state: string; count: number }[];
  skipReasons: { reason: string | null; count: number }[];
}

export type BillingPlanId = "starter" | "professional" | "business";

export interface PlanLimits {
  members: number;
  phoneNumbers: number;
  automations: number;
}

export interface BillingPlan {
  id: BillingPlanId;
  name: string;
  priceEur: number;
  limits: PlanLimits;
}

export interface BillingInfo {
  plan: string;
  subscriptionStatus: string;
  trialEndsAt: string | null;
  trialActive: boolean;
  trialExpired: boolean;
  mode: OrgMode;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  hasCustomer: boolean;
  providerConfigured: boolean;
  limits: PlanLimits;
  usage: { members: number; phoneNumbers: number; automations: number; smsSent: number; period: string };
  plans: BillingPlan[];
}

export interface GoogleIntegrationStatus {
  configured: boolean;
  connected: boolean;
  accountEmail: string | null;
  lastSyncedAt: string | null;
  connectedAt: string | null;
}

export type CustomerRequestStatus = "new" | "in_progress" | "done";

export interface CustomerRequest {
  id: string;
  source: string;
  fromName: string | null;
  fromAddress: string;
  subject: string | null;
  body: string;
  receivedAt: string;
  summary: string | null;
  category: string | null;
  priority: number | null;
  aiGeneratedAt: string | null;
  status: CustomerRequestStatus;
  assignedUserId: string | null;
  createdAt: string;
  assignedUser: { id: string; name: string } | null;
}

export interface AiSuggestion {
  suggestion: string;
  generatedAt: string;
  model: string;
  disclaimer: string;
}
