import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCheck,
  FileText,
  MessageSquare,
  Plus,
  Send,
  UserPlus,
  Users,
} from 'lucide-react';
import type { Conversation, DashboardSummary, NavSection, SendHistoryItem } from '../types';
import { formatShortTime, getInitials, getWindowStatus, parseTimestampMs } from '../lib/format';

type DateRangeKey = '7d' | '30d' | 'all';

interface DashboardPageProps {
  summary: DashboardSummary | null;
  conversations: Conversation[];
  history: SendHistoryItem[];
  businessName?: string;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onNavigate: (section: NavSection) => void;
  onOpenConversation: (conversation: Conversation) => void;
}

const RANGE_OPTIONS: Array<{ id: DateRangeKey; label: string }> = [
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: 'all', label: 'All time' },
];

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function DashboardPage({
  summary,
  conversations,
  history,
  businessName,
  loading,
  error,
  onNavigate,
  onOpenConversation,
}: DashboardPageProps) {
  const [range, setRange] = useState<DateRangeKey>('30d');

  const stats = useMemo(() => {
    const now = Date.now();
    const cutoff =
      range === '7d'
        ? now - 7 * 24 * 60 * 60 * 1000
        : range === '30d'
          ? now - 30 * 24 * 60 * 60 * 1000
          : 0;

    const filteredHistory =
      cutoff > 0
        ? history.filter((item) => parseTimestampMs(item.createdAt) >= cutoff)
        : history;

    const filteredConversations =
      cutoff > 0
        ? conversations.filter(
            (c) => Math.max(parseTimestampMs(c.lastMessageAt), parseTimestampMs(c.updatedAt)) >= cutoff,
          )
        : conversations;

    const deliveredOrRead = filteredHistory.filter(
      (item) => item.status === 'delivered' || item.status === 'read' || item.status === 'sent' || item.status === 'accepted',
    ).length;

    const totalTracked = filteredHistory.length;
    const deliveryRate =
      totalTracked > 0 ? Math.round((deliveredOrRead / totalTracked) * 100) : null;

    const sentCount =
      range === 'all'
        ? Math.max(summary?.messagesSent ?? 0, filteredHistory.length)
        : filteredHistory.length;

    const openNowCount = conversations.filter((c) => getWindowStatus(c.lastInboundAt, now).isOpen).length;
    const unreadCount = conversations.reduce((sum, c) => sum + Math.max(0, c.unreadCount || 0), 0);

    return {
      totalContacts: summary?.totalContacts ?? 0,
      sentCount,
      deliveryRate,
      repliesReceived: summary?.messagesReceived ?? 0,
      activeConversations: filteredConversations.length,
      openNowCount,
      unreadCount,
      recent: (conversations.length > 0 ? conversations : summary?.recentConversations || []).slice(0, 6),
    };
  }, [range, history, conversations, summary]);

  const greetingName = businessName?.trim();
  const rangeLabel = range === '7d' ? 'Last 7 days' : range === '30d' ? 'Last 30 days' : 'All time';

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">
            {greetingName ? `${getGreeting()}, ${greetingName}` : 'Overview'}
          </h1>
          <p className="text-sm text-[#64748B] mt-1">
            Here is what is happening across your customer conversations.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap shrink-0">
          {/* Date Range Selector */}
          <div
            className="inline-flex items-center p-1 bg-white border border-[#E2E8F0] rounded-lg"
            role="group"
            aria-label="Date range"
          >
            {RANGE_OPTIONS.map((opt) => {
              const active = range === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRange(opt.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#0F172A] text-white'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => onNavigate('sender')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] transition-colors cursor-pointer whitespace-nowrap shrink-0 min-h-[38px]"
          >
            <Plus className="w-4 h-4" />
            New Campaign
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* 4 Sleek KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          {
            label: 'Total Contacts',
            value: loading && !summary ? null : stats.totalContacts.toLocaleString(),
            meta: 'Saved in your directory',
            icon: Users,
          },
          {
            label: 'Messages Sent',
            value: loading && !summary ? null : stats.sentCount.toLocaleString(),
            meta: rangeLabel,
            icon: Send,
          },
          {
            label: 'Delivery Rate',
            value:
              loading && !summary
                ? null
                : stats.deliveryRate !== null
                  ? `${stats.deliveryRate}%`
                  : '—',
            meta: `${stats.repliesReceived.toLocaleString()} customer replies`,
            icon: CheckCheck,
          },
          {
            label: 'Active Conversations',
            value: loading && !summary ? null : stats.activeConversations.toLocaleString(),
            meta:
              stats.unreadCount > 0
                ? `${stats.unreadCount} unread · ${stats.openNowCount} open now`
                : `${stats.openNowCount} open for replies`,
            icon: MessageSquare,
          },
        ].map((metric) => {
          const Icon = metric.icon;
          return (
            <div
              key={metric.label}
              className="bg-white border border-[#E2E8F0] rounded-xl p-5 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[#64748B]">{metric.label}</span>
                <span className="w-8 h-8 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 text-[#64748B]" />
                </span>
              </div>
              <div className="mt-3">
                {metric.value === null ? (
                  <div className="h-8 w-20 rounded-md bg-slate-100 animate-pulse" />
                ) : (
                  <span className="text-[28px] leading-tight font-semibold tracking-tight text-[#0F172A] tabular-nums">
                    {metric.value}
                  </span>
                )}
              </div>
              <span className="text-xs text-[#64748B] mt-2 tabular-nums">{metric.meta}</span>
            </div>
          );
        })}
      </div>

      {/* Main Grid: Recent Conversations + Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <section className="lg:col-span-2 bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-4">
            <h2 className="text-[15px] font-semibold text-[#0F172A]">Recent Conversations</h2>
            <button
              type="button"
              onClick={() => onNavigate('inbox')}
              className="inline-flex items-center gap-1 text-[13px] font-medium text-[#059669] hover:text-[#047857] cursor-pointer whitespace-nowrap"
            >
              View all
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {loading && !summary ? (
            <div className="p-5 space-y-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-12 rounded-lg bg-slate-100 animate-pulse" />
              ))}
            </div>
          ) : stats.recent.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center px-6 py-14">
              <div className="w-11 h-11 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-center mb-3">
                <MessageSquare className="w-5 h-5 text-[#64748B]" />
              </div>
              <p className="text-sm font-semibold text-[#0F172A]">No conversations yet</p>
              <p className="text-sm text-[#64748B] max-w-sm mt-1">
                New customer chats will appear here automatically as soon as someone messages your
                business number.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('inbox')}
                className="mt-5 px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] transition-colors cursor-pointer"
              >
                Open Inbox
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-[#E2E8F0]">
              {stats.recent.map((conv) => (
                <li key={conv.id}>
                  <button
                    type="button"
                    onClick={() => onOpenConversation(conv)}
                    className="w-full px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-9 h-9 rounded-full bg-[#ECFDF5] text-[#059669] text-xs font-semibold flex items-center justify-center shrink-0">
                        {getInitials(conv.contactName)}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[#0F172A] truncate">
                            {conv.contactName}
                          </span>
                          <span className="text-xs text-[#64748B] tabular-nums hidden sm:inline">
                            {conv.contactPhone}
                          </span>
                        </div>
                        <p className="text-[13px] text-[#64748B] truncate mt-0.5">
                          {conv.lastMessageDirection === 'outbound' ? 'You: ' : ''}
                          {conv.lastMessagePreview || conv.lastMessageText || 'No messages yet'}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-col items-end shrink-0 gap-1">
                      <span className="text-xs text-[#64748B] tabular-nums">
                        {formatShortTime(conv.lastMessageAt || conv.updatedAt)}
                      </span>
                      {conv.unreadCount > 0 && (
                        <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-[#059669] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                          {conv.unreadCount}
                        </span>
                      )}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0]">
            <h2 className="text-[15px] font-semibold text-[#0F172A]">Quick Actions</h2>
          </div>
          <div className="divide-y divide-[#E2E8F0]">
            {[
              {
                title: 'Send Broadcast',
                description: 'Reach customers with an approved message',
                icon: Send,
                section: 'sender' as NavSection,
              },
              {
                title: 'Sync Templates',
                description: 'Review and manage message templates',
                icon: FileText,
                section: 'templates' as NavSection,
              },
              {
                title: 'Add Contacts',
                description: 'Import spreadsheets or create contacts',
                icon: UserPlus,
                section: 'contacts' as NavSection,
              },
            ].map((action) => {
              const Icon = action.icon;
              return (
                <button
                  key={action.title}
                  type="button"
                  onClick={() => onNavigate(action.section)}
                  className="w-full px-5 py-4 flex items-center gap-3.5 text-left hover:bg-[#F8FAFC] transition-colors cursor-pointer group"
                >
                  <span className="w-9 h-9 rounded-lg bg-[#ECFDF5] text-[#059669] flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4" />
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-[#0F172A]">{action.title}</div>
                    <div className="text-xs text-[#64748B] mt-0.5 truncate">
                      {action.description}
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#64748B] group-hover:text-[#059669] group-hover:translate-x-0.5 transition-all shrink-0" />
                </button>
              );
            })}
          </div>
          {(summary?.connectedAccounts ?? 0) === 0 && (
            <div className="px-5 py-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex items-center justify-between gap-3">
              <span className="text-xs text-[#64748B]">Connect a business number</span>
              <button
                type="button"
                onClick={() => onNavigate('accounts')}
                className="text-xs font-medium text-[#059669] hover:text-[#047857] whitespace-nowrap cursor-pointer"
              >
                Channels
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
