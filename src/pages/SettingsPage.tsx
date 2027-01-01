import React, { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  CreditCard,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Terminal,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { ConfigStatus, WhatsAppAccount } from '../types';
import { api, buildMetaWebhookCallbackUrl } from '../lib/api';
import { formatDateTime, getInitials, statusLabel } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { saveUserProfile } from '../lib/userFirestore';

interface SettingsPageProps {
  config: ConfigStatus | null;
  accounts: WhatsAppAccount[];
  loading: boolean;
  onRefresh: () => void;
}

type SettingsTab = 'profile' | 'team' | 'billing' | 'advanced';
type TeamRole = 'Owner' | 'Admin' | 'Agent';

interface TeamMemberItem {
  id: string;
  name: string;
  email: string;
  role: TeamRole;
  status: 'Active' | 'Pending';
}

const TIMEZONES = [
  'UTC',
  'Asia/Karachi',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
];

const PLANS = [
  {
    id: 'starter',
    name: 'Starter',
    price: '$29',
    period: '/month',
    description: 'For small teams managing their first WhatsApp business number.',
    current: false,
    limits: [
      '1 connected WhatsApp number',
      'Up to 2,500 contacts',
      '3 team member seats',
      '10,000 messages / month',
    ],
  },
  {
    id: 'growth',
    name: 'Growth',
    price: '$79',
    period: '/month',
    description: 'Built for growing support and sales teams running campaigns.',
    current: true,
    limits: [
      '3 connected WhatsApp numbers',
      'Up to 25,000 contacts',
      '10 team member seats',
      '75,000 messages / month',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    price: '$199',
    period: '/month',
    description: 'Dedicated scale, roles, and priority support for enterprises.',
    current: false,
    limits: [
      'Unlimited WhatsApp numbers',
      'Unlimited contacts',
      'Unlimited team member seats',
      'Custom message volume',
    ],
  },
];

export function SettingsPage({ config, accounts, loading, onRefresh }: SettingsPageProps) {
  const { user, profile, applyProfileLocally } = useAuth();
  const [activeTab, setActiveTab] = useState<SettingsTab>('profile');

  // Profile & Workspace state
  const [businessName, setBusinessName] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Team Members state (owner pre-filled from signed-in account)
  const [members, setMembers] = useState<TeamMemberItem[]>([]);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<'Admin' | 'Agent'>('Agent');
  const [teamNotice, setTeamNotice] = useState<string | null>(null);

  // Advanced / Developer Diagnostics (collapsed by default)
  const [diagnosticsExpanded, setDiagnosticsExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedEnv, setCopiedEnv] = useState(false);
  const [metaAppId, setMetaAppId] = useState('');
  const [metaConfigId, setMetaConfigId] = useState('');
  const [graphApiVersion, setGraphApiVersion] = useState('v22.0');
  const [savingMeta, setSavingMeta] = useState(false);
  const [resettingMeta, setResettingMeta] = useState(false);
  const [metaSaveMessage, setMetaSaveMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setBusinessName(profile?.businessName || '');
    const savedTz = localStorage.getItem('crm_workspace_timezone');
    if (savedTz) setTimezone(savedTz);
    const savedLogo = localStorage.getItem('crm_workspace_logo');
    if (savedLogo) setLogoPreview(savedLogo);
  }, [profile?.businessName]);

  useEffect(() => {
    const ownerEmail = user?.email || profile?.email || 'owner@company.com';
    const ownerName = profile?.businessName || ownerEmail.split('@')[0];
    setMembers((prev) => {
      if (prev.length > 0) {
        return prev.map((m) => (m.id === 'owner' ? { ...m, name: ownerName, email: ownerEmail } : m));
      }
      return [
        {
          id: 'owner',
          name: ownerName,
          email: ownerEmail,
          role: 'Owner',
          status: 'Active',
        },
      ];
    });
  }, [user?.email, profile?.email, profile?.businessName]);

  useEffect(() => {
    if (!config) return;
    setMetaAppId(config.metaAppId || '');
    setMetaConfigId(config.metaConfigId || '');
    setGraphApiVersion(config.graphApiVersion || 'v22.0');
  }, [config?.metaAppId, config?.metaConfigId, config?.graphApiVersion]);

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoPreview(reader.result);
        try {
          localStorage.setItem('crm_workspace_logo', reader.result);
        } catch {
          // Ignore storage quota errors
        }
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileNotice(null);
    const cleanName = businessName.trim();
    if (!cleanName) {
      setProfileNotice({ type: 'error', text: 'Enter a business name.' });
      return;
    }

    setSavingProfile(true);
    try {
      localStorage.setItem('crm_workspace_timezone', timezone);
      if (user?.uid) {
        const saved = await saveUserProfile(user.uid, {
          businessName: cleanName,
          email: user.email || profile?.email || '',
        });
        applyProfileLocally(saved);
      }
      setProfileNotice({ type: 'success', text: 'Workspace settings saved.' });
    } catch (err) {
      setProfileNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save workspace settings.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleInviteMember = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = inviteEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) return;
    if (members.some((m) => m.email.toLowerCase() === cleanEmail)) {
      setTeamNotice(`${cleanEmail} is already listed in your workspace.`);
      return;
    }
    const next: TeamMemberItem = {
      id: `member_${Date.now()}`,
      name: inviteName.trim() || cleanEmail.split('@')[0],
      email: cleanEmail,
      role: inviteRole,
      status: 'Pending',
    };
    setMembers((prev) => [...prev, next]);
    setInviteName('');
    setInviteEmail('');
    setInviteRole('Agent');
    setInviteOpen(false);
    setTeamNotice(`Added ${cleanEmail} to your team list. Email invitations require SMTP/team backend setup.`);
  };

  const hasSettingsOverride =
    config?.publicMetaConfigSource?.appId === 'settings' ||
    config?.publicMetaConfigSource?.configId === 'settings' ||
    config?.publicMetaConfigSource?.graphApiVersion === 'settings';

  const envTemplate = [
    `META_APP_ID=${config?.metaAppId || ''}`,
    'META_APP_SECRET=',
    `META_CONFIG_ID=${config?.metaConfigId || ''}`,
    'META_WEBHOOK_VERIFY=',
    'META_WEBHOOK_VERIFY_TOKEN=',
    `META_GRAPH_API_VERSION=${config?.graphApiVersion || 'v22.0'}`,
    'META_ACCESS_TOKEN=',
    'META_PHONE_NUMBER_ID=',
  ].join('\n');

  const handleSavePublicMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    setMetaSaveMessage(null);
    setSavingMeta(true);
    try {
      await api.updatePublicMetaConfig({
        metaAppId: metaAppId.trim(),
        metaConfigId: metaConfigId.trim(),
        graphApiVersion: graphApiVersion.trim() || 'v22.0',
      });
      setMetaSaveMessage({
        type: 'success',
        text: 'Saved and active immediately.',
      });
      onRefresh();
    } catch (err) {
      setMetaSaveMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save configuration.',
      });
    } finally {
      setSavingMeta(false);
    }
  };

  const handleResetPublicMeta = async () => {
    setMetaSaveMessage(null);
    setResettingMeta(true);
    try {
      await api.resetPublicMetaConfig();
      setMetaSaveMessage({
        type: 'success',
        text: 'Reverted to default server settings.',
      });
      onRefresh();
    } catch (err) {
      setMetaSaveMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to reset settings.',
      });
    } finally {
      setResettingMeta(false);
    }
  };

  const displayedWebhookUrl = config?.webhookCallbackUrl
    ? buildMetaWebhookCallbackUrl(config.webhookCallbackUrl)
    : '';

  const handleCopyWebhook = async () => {
    if (!displayedWebhookUrl) return;
    try {
      await navigator.clipboard.writeText(displayedWebhookUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleCopyEnv = async () => {
    try {
      await navigator.clipboard.writeText(envTemplate);
      setCopiedEnv(true);
      window.setTimeout(() => setCopiedEnv(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const tabs: Array<{
    id: SettingsTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'profile', label: 'Profile & Workspace', icon: Building2 },
    { id: 'team', label: 'Team Members', icon: Users },
    { id: 'billing', label: 'Billing & Plan', icon: CreditCard },
    { id: 'advanced', label: 'Advanced', icon: Shield },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">Settings</h1>
        <p className="text-sm text-[#64748B] mt-1">
          Manage your workspace profile, team access, and subscription plan.
        </p>
      </div>

      {/* Tabs */}
      <div
        className="flex items-center gap-1 border-b border-[#E2E8F0] overflow-x-auto"
        role="tablist"
        aria-label="Settings sections"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 -mb-px ${
                active
                  ? 'border-[#059669] text-[#059669]'
                  : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Profile & Workspace */}
      {activeTab === 'profile' && (
        <section className="bg-white border border-[#E2E8F0] rounded-xl p-6 max-w-2xl">
          <h2 className="text-base font-semibold text-[#0F172A]">Workspace Profile</h2>
          <p className="text-sm text-[#64748B] mt-0.5">
            Update how your business appears inside the workspace.
          </p>

          <form onSubmit={handleSaveProfile} className="mt-6 space-y-5">
            {/* Logo upload */}
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-xl bg-[#ECFDF5] border border-emerald-100 flex items-center justify-center overflow-hidden shrink-0">
                {logoPreview ? (
                  <img
                    src={logoPreview}
                    alt="Workspace logo"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-lg font-semibold text-[#059669]">
                    {getInitials(businessName || 'WC')}
                  </span>
                )}
              </div>
              <div className="space-y-1.5">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-[#64748B]" />
                  Upload logo
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleLogoChange}
                    className="sr-only"
                  />
                </label>
                <p className="text-xs text-[#64748B]">PNG, JPG, or SVG recommended.</p>
              </div>
            </div>

            <div>
              <label
                htmlFor="ws-business-name"
                className="block text-sm font-medium text-[#0F172A] mb-1.5"
              >
                Business Name
              </label>
              <input
                id="ws-business-name"
                type="text"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="Acme Support"
                className="w-full px-3.5 py-2 text-sm text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/20 focus:border-[#059669]"
              />
            </div>

            <div>
              <label
                htmlFor="ws-timezone"
                className="block text-sm font-medium text-[#0F172A] mb-1.5"
              >
                Timezone
              </label>
              <select
                id="ws-timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full px-3.5 py-2 text-sm text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/20 focus:border-[#059669]"
              >
                {TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-[#0F172A] mb-1.5">
                Account Email
              </label>
              <input
                type="email"
                readOnly
                value={user?.email || profile?.email || ''}
                className="w-full px-3.5 py-2 text-sm text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg"
              />
            </div>

            <div className="pt-2 flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={savingProfile}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] transition-colors cursor-pointer disabled:opacity-60"
              >
                <Save className="w-4 h-4" />
                {savingProfile ? 'Saving…' : 'Save Changes'}
              </button>
              {profileNotice && (
                <span
                  className={`text-xs font-medium ${
                    profileNotice.type === 'success' ? 'text-[#059669]' : 'text-red-600'
                  }`}
                >
                  {profileNotice.text}
                </span>
              )}
            </div>
          </form>
        </section>
      )}

      {/* Tab 2: Team Members */}
      {activeTab === 'team' && (
        <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">Team Members</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Manage roles and access for your support and sales team.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setTeamNotice(null);
                setInviteOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-4 h-4" />
              Invite Member
            </button>
          </div>

          {teamNotice && (
            <div className="mx-6 mt-4 px-3.5 py-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#64748B] flex items-center justify-between gap-2">
              <span>{teamNotice}</span>
              <button
                type="button"
                onClick={() => setTeamNotice(null)}
                className="text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="overflow-x-auto mt-2">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                  <th className="py-3 px-6">Member</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-sm">
                {members.map((member) => (
                  <tr key={member.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-3.5 px-6">
                      <div className="flex items-center gap-3">
                        <span className="w-8 h-8 rounded-full bg-slate-100 text-[#0F172A] text-xs font-semibold flex items-center justify-center shrink-0">
                          {getInitials(member.name)}
                        </span>
                        <div className="min-w-0">
                          <div className="font-medium text-[#0F172A] truncate">{member.name}</div>
                          <div className="text-xs text-[#64748B] truncate">{member.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      {member.role === 'Owner' ? (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#ECFDF5] border border-emerald-200 text-xs font-medium text-[#059669]">
                          Owner
                        </span>
                      ) : (
                        <select
                          value={member.role}
                          onChange={(e) => {
                            const nextRole = e.target.value as 'Admin' | 'Agent';
                            setMembers((prev) =>
                              prev.map((m) => (m.id === member.id ? { ...m, role: nextRole } : m)),
                            );
                          }}
                          aria-label={`Role for ${member.name}`}
                          className="px-2.5 py-1 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg"
                        >
                          <option value="Admin">Admin</option>
                          <option value="Agent">Agent</option>
                        </select>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium text-[#64748B]">
                      {member.status}
                    </td>
                    <td className="py-3.5 px-6 text-right">
                      {member.role === 'Owner' ? (
                        <span className="text-xs text-[#64748B]">—</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setMembers((prev) => prev.filter((m) => m.id !== member.id))
                          }
                          aria-label={`Remove ${member.name}`}
                          className="p-1.5 text-[#64748B] hover:text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Tab 3: Billing & Plan */}
      {activeTab === 'billing' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {PLANS.map((plan) => (
              <div
                key={plan.id}
                className={`bg-white rounded-xl p-6 flex flex-col justify-between border ${
                  plan.current ? 'border-[#059669] ring-1 ring-[#059669]/20' : 'border-[#E2E8F0]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-semibold text-[#0F172A]">{plan.name}</h3>
                    {plan.current && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#ECFDF5] border border-emerald-200 text-[11px] font-medium text-[#059669]">
                        Current Plan
                      </span>
                    )}
                  </div>
                  <div className="mt-3 flex items-baseline gap-1">
                    <span className="text-3xl font-semibold tracking-tight text-[#0F172A] tabular-nums">
                      {plan.price}
                    </span>
                    <span className="text-xs text-[#64748B]">{plan.period}</span>
                  </div>
                  <p className="text-xs text-[#64748B] mt-2 leading-relaxed">
                    {plan.description}
                  </p>
                  <ul className="mt-5 space-y-2.5 text-[13px] text-[#0F172A]">
                    {plan.limits.map((limit) => (
                      <li key={limit} className="flex items-center gap-2">
                        <Check className="w-4 h-4 text-[#059669] shrink-0" />
                        <span>{limit}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  disabled={plan.current}
                  className={`mt-6 w-full py-2 text-sm font-medium rounded-lg transition-colors ${
                    plan.current
                      ? 'bg-[#F8FAFC] text-[#64748B] border border-[#E2E8F0] cursor-default'
                      : 'bg-white text-[#0F172A] border border-[#E2E8F0] hover:bg-slate-50 cursor-pointer'
                  }`}
                >
                  {plan.current ? 'Active Plan' : `Switch to ${plan.name}`}
                </button>
              </div>
            ))}
          </div>
          <p className="text-xs text-[#64748B]">
            Plan selection is displayed for workspace overview. Billing checkout is managed by your
            account administrator.
          </p>
        </div>
      )}

      {/* Tab 4: Advanced — Developer Diagnostics (Collapsed by default) */}
      {activeTab === 'advanced' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setDiagnosticsExpanded((v) => !v)}
              aria-expanded={diagnosticsExpanded}
              className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-[#F8FAFC] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-9 h-9 rounded-lg bg-slate-100 text-[#0F172A] flex items-center justify-center shrink-0">
                  <Terminal className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-[#0F172A]">
                    Developer Diagnostics
                  </h2>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Admin-only integration settings, webhook URLs, and server readiness checks.
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[#64748B] shrink-0">
                {diagnosticsExpanded ? 'Hide' : 'Show'}
                {diagnosticsExpanded ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
              </span>
            </button>

            {diagnosticsExpanded && (
              <div className="border-t border-[#E2E8F0] p-6 space-y-8 bg-[#F8FAFC]/50">
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={onRefresh}
                    disabled={loading}
                    className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    Refresh diagnostics
                  </button>
                </div>

                {/* Public Meta App Settings */}
                <section className="bg-white border border-[#E2E8F0] rounded-xl p-5">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-[#0F172A]">
                        Public Meta App Settings
                      </h3>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        Non-secret identifiers stored on the backend. Private secrets remain strictly server-side.
                      </p>
                    </div>
                    {config?.publicMetaConfigUpdatedAt && (
                      <span className="text-xs font-mono text-[#64748B] whitespace-nowrap">
                        Saved {formatDateTime(config.publicMetaConfigUpdatedAt)}
                      </span>
                    )}
                  </div>

                  <form onSubmit={handleSavePublicMeta} className="mt-4 space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label
                          htmlFor="meta-app-id"
                          className="block text-xs font-medium text-[#0F172A] mb-1"
                        >
                          Meta App ID
                        </label>
                        <input
                          id="meta-app-id"
                          type="text"
                          inputMode="numeric"
                          value={metaAppId}
                          onChange={(e) => setMetaAppId(e.target.value)}
                          placeholder="App ID"
                          required
                          className="w-full px-3 py-2 text-xs font-mono text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/20 focus:border-[#059669]"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="meta-config-id"
                          className="block text-xs font-medium text-[#0F172A] mb-1"
                        >
                          Configuration ID
                        </label>
                        <input
                          id="meta-config-id"
                          type="text"
                          inputMode="numeric"
                          value={metaConfigId}
                          onChange={(e) => setMetaConfigId(e.target.value)}
                          placeholder="Config ID"
                          required
                          className="w-full px-3 py-2 text-xs font-mono text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/20 focus:border-[#059669]"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="meta-graph-version"
                          className="block text-xs font-medium text-[#0F172A] mb-1"
                        >
                          Graph API Version
                        </label>
                        <input
                          id="meta-graph-version"
                          type="text"
                          value={graphApiVersion}
                          onChange={(e) => setGraphApiVersion(e.target.value)}
                          placeholder="v22.0"
                          required
                          className="w-full px-3 py-2 text-xs font-mono text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/20 focus:border-[#059669]"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="submit"
                        disabled={savingMeta || resettingMeta || !config}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] cursor-pointer disabled:opacity-60"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {savingMeta ? 'Saving…' : 'Save to backend'}
                      </button>
                      {hasSettingsOverride && (
                        <button
                          type="button"
                          onClick={handleResetPublicMeta}
                          disabled={savingMeta || resettingMeta}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-60"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reset defaults
                        </button>
                      )}
                      {metaSaveMessage && (
                        <span
                          className={`text-xs font-medium ${
                            metaSaveMessage.type === 'success' ? 'text-[#059669]' : 'text-red-600'
                          }`}
                        >
                          {metaSaveMessage.text}
                        </span>
                      )}
                    </div>
                  </form>
                </section>

                {/* Webhook Endpoint & Status */}
                <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-[#0F172A]">Webhook Callback URL</h3>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      Subscribe to:{' '}
                      <span className="font-mono text-[#0F172A]">
                        {(config?.webhookFields || ['messages', 'smb_message_echoes', 'smb_app_state_sync']).join(', ')}
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="flex-1 px-3 py-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0F172A] break-all">
                      {displayedWebhookUrl || 'Loading callback URL…'}
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyWebhook}
                      disabled={!displayedWebhookUrl}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-[#059669]" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Copied' : 'Copy URL'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-[#E2E8F0] text-xs">
                    <div>
                      <div className="text-[#64748B]">Signature check</div>
                      <div className="font-medium text-[#0F172A] mt-0.5">
                        {config?.webhooksReady ? 'HMAC-SHA256 active' : 'Awaiting secret'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#64748B]">Last verified</div>
                      <div className="font-mono text-[#0F172A] mt-0.5">
                        {formatDateTime(config?.webhookLastVerifiedAt)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#64748B]">Last event</div>
                      <div className="font-mono text-[#0F172A] mt-0.5">
                        {formatDateTime(config?.webhookLastEventAt)}
                      </div>
                    </div>
                  </div>
                </section>

                {/* Environment Readiness & .env template */}
                <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
                  <h3 className="text-sm font-semibold text-[#0F172A]">
                    Server Environment Status
                  </h3>
                  <div className="divide-y divide-[#E2E8F0] border-t border-b border-[#E2E8F0] text-xs">
                    {[
                      { name: 'META_APP_ID', set: config?.configured.appId ?? false },
                      { name: 'META_APP_SECRET', set: config?.configured.appSecret ?? false },
                      { name: 'META_CONFIG_ID', set: config?.configured.configId ?? false },
                      { name: 'META_WEBHOOK_VERIFY', set: config?.configured.webhookVerify ?? false },
                      { name: 'META_ACCESS_TOKEN', set: config?.configured.systemAccessToken ?? false },
                    ].map((row) => (
                      <div key={row.name} className="py-2.5 flex items-center justify-between gap-2">
                        <span className="font-mono text-[#0F172A]">{row.name}</span>
                        <span className={row.set ? 'text-[#059669] font-medium' : 'text-[#64748B]'}>
                          {!config ? 'Checking…' : row.set ? 'Configured' : 'Not set'}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#0F172A]">.env Template</span>
                    <button
                      type="button"
                      onClick={handleCopyEnv}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      {copiedEnv ? <Check className="w-3.5 h-3.5 text-[#059669]" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedEnv ? 'Copied' : 'Copy .env'}
                    </button>
                  </div>
                  <pre className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg font-mono text-xs text-[#0F172A] overflow-x-auto leading-relaxed">
                    {envTemplate}
                  </pre>
                </section>

                {/* Technical Account & Database Info */}
                <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
                  <h3 className="text-sm font-semibold text-[#0F172A]">System &amp; Channel IDs</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                    <div>
                      <div className="text-[#64748B]">Graph API Version</div>
                      <div className="font-mono text-[#0F172A] mt-0.5">
                        {config?.graphApiVersion || 'v22.0'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#64748B]">Firebase Project ID</div>
                      <div className="font-mono text-[#0F172A] mt-0.5 break-all">
                        {config?.firebase.projectId || 'Not detected'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#64748B]">Firestore Database ID</div>
                      <div className="font-mono text-[#0F172A] mt-0.5 break-all">
                        {config?.firebase.firestoreDatabaseId || 'Not detected'}
                      </div>
                    </div>
                  </div>

                  {accounts.length > 0 && (
                    <div className="divide-y divide-[#E2E8F0] border-t border-[#E2E8F0] pt-2 text-xs">
                      {accounts.map((acc) => (
                        <div key={acc.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="font-mono text-[#0F172A]">
                            {acc.displayPhoneNumber} · Phone ID: {acc.phoneNumberId} · WABA: {acc.wabaId}
                          </div>
                          <span className={acc.status === 'connected' ? 'text-[#059669] font-medium' : 'text-amber-700 font-medium'}>
                            {statusLabel(acc.status)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Invite Member Modal */}
      {inviteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleInviteMember}
            className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl shadow-lg p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-[#0F172A]">Invite Team Member</h2>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                aria-label="Close modal"
                className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label htmlFor="invite-name" className="block text-xs font-medium text-[#0F172A] mb-1">
                Name
              </label>
              <input
                id="invite-name"
                type="text"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                placeholder="Alex Morgan"
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/20 focus:border-[#059669]"
              />
            </div>
            <div>
              <label htmlFor="invite-email" className="block text-xs font-medium text-[#0F172A] mb-1">
                Email Address
              </label>
              <input
                id="invite-email"
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="alex@company.com"
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/20 focus:border-[#059669]"
              />
            </div>
            <div>
              <label htmlFor="invite-role" className="block text-xs font-medium text-[#0F172A] mb-1">
                Role
              </label>
              <select
                id="invite-role"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as 'Admin' | 'Agent')}
                className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg"
              >
                <option value="Agent">Agent — Inbox &amp; contacts</option>
                <option value="Admin">Admin — Full workspace access</option>
              </select>
            </div>
            <div className="pt-2 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] cursor-pointer"
              >
                Add Member
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
