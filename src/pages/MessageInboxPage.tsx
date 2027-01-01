import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  FileText,
  Lock,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  Search,
  Send,
} from 'lucide-react';
import type { Conversation, Message, NavSection, WhatsAppAccount } from '../types';
import { api, SendTextReplyError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { SendTemplateModal } from '../components/SendTemplateModal';
import {
  subscribeSharedConversations,
  subscribeSharedInboxMessages,
} from '../lib/userFirestore';
import {
  CUSTOMER_SERVICE_WINDOW_MS,
  formatShortTime,
  formatWindowBadge,
  getInitials,
  getWindowStatus,
  parseTimestampMs,
  phoneDigitsOnly,
  statusLabel,
} from '../lib/format';

interface MessageInboxPageProps {
  conversations: Conversation[];
  accounts: WhatsAppAccount[];
  selectedConversationId: string | null;
  onSelectConversation: (id: string | null) => void;
  onRefreshConversations: (silent?: boolean) => void | Promise<void>;
  onNavigate: (section: NavSection) => void;
  onSendTemplateForPhone: (phone: string) => void;
}

type InboxFilter = 'all' | 'unread' | 'open' | 'closed';

const POLL_INTERVAL_MS = 4_000;

const FILTER_OPTIONS: Array<{ id: InboxFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'open', label: 'Open 24h' },
  { id: 'closed', label: 'Closed' },
];

export function MessageInboxPage({
  conversations,
  accounts,
  selectedConversationId,
  onSelectConversation,
  onRefreshConversations,
  onNavigate,
  onSendTemplateForPhone: _onSendTemplateForPhone,
}: MessageInboxPageProps) {
  const { user, whatsappConfig } = useAuth();

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [backendMessages, setBackendMessages] = useState<Message[]>([]);
  const [liveConversations, setLiveConversations] = useState<Conversation[]>([]);
  const [liveInboxMessages, setLiveInboxMessages] = useState<Message[]>([]);
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const endOfMessagesRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const selectedIdRef = useRef<string | null>(selectedConversationId);
  selectedIdRef.current = selectedConversationId;

  useEffect(() => {
    mountedRef.current = true;
    const clock = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => {
      mountedRef.current = false;
      window.clearInterval(clock);
    };
  }, []);

  // Merge backend and shared real-time conversations by normalized phone digits
  // so incoming messages appear immediately even when 0 channels are linked.
  const mergedConversations = useMemo(() => {
    const byKey = new Map<string, Conversation>();
    const combined = [...conversations, ...liveConversations];

    for (const conv of combined) {
      if (!conv.id && !conv.contactPhone) continue;

      const digits = phoneDigitsOnly(conv.contactPhone || conv.waId);
      const key = digits || conv.id;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, conv);
        continue;
      }

      const existingMs = Math.max(
        parseTimestampMs(existing.lastMessageAt),
        parseTimestampMs(existing.updatedAt),
      );
      const nextMs = Math.max(
        parseTimestampMs(conv.lastMessageAt),
        parseTimestampMs(conv.updatedAt),
      );
      const maxInboundMs = Math.max(
        parseTimestampMs(existing.lastInboundAt),
        parseTimestampMs(conv.lastInboundAt),
      );
      const win = getWindowStatus(maxInboundMs, nowTick);

      const newerIsNext = nextMs >= existingMs;
      const merged: Conversation = newerIsNext
        ? { ...existing, ...conv }
        : { ...conv, ...existing };
      merged.lastMessagePreview =
        merged.lastMessagePreview || merged.lastMessageText || '';
      merged.lastInboundAt = win.lastInboundAt || undefined;
      merged.windowOpen = win.isOpen;
      merged.windowExpiresAt = win.expiresAt;
      merged.remainingMs = win.remainingMs;
      merged.phoneNumberId = conv.phoneNumberId || existing.phoneNumberId;
      merged.waId = digits || conv.waId || existing.waId;
      merged.unreadCount = newerIsNext ? conv.unreadCount || 0 : existing.unreadCount || 0;
      byKey.set(key, merged);
    }

    return Array.from(byKey.values()).sort((a, b) => {
      const aMs = Math.max(parseTimestampMs(a.updatedAt), parseTimestampMs(a.lastMessageAt));
      const bMs = Math.max(parseTimestampMs(b.updatedAt), parseTimestampMs(b.lastMessageAt));
      return bMs - aMs;
    });
  }, [conversations, liveConversations, nowTick]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qDigits = phoneDigitsOnly(q);

    return mergedConversations.filter((c) => {
      const rowWindow = getWindowStatus(c.lastInboundAt, nowTick);
      if (filter === 'unread' && (c.unreadCount || 0) <= 0) return false;
      if (filter === 'open' && !rowWindow.isOpen) return false;
      if (filter === 'closed' && rowWindow.isOpen) return false;

      if (!q) return true;
      const preview = (c.lastMessagePreview || c.lastMessageText || '').toLowerCase();
      return (
        c.contactName.toLowerCase().includes(q) ||
        c.contactPhone.toLowerCase().includes(q) ||
        (qDigits && phoneDigitsOnly(c.contactPhone).includes(qDigits)) ||
        preview.includes(q)
      );
    });
  }, [mergedConversations, search, filter, nowTick]);

  const activeWaId = useMemo(
    () => phoneDigitsOnly(activeConv?.contactPhone || selectedConversationId),
    [activeConv?.contactPhone, selectedConversationId],
  );

  const messages = useMemo(() => {
    const byKey = new Map<string, Message>();
    for (const msg of [...backendMessages, ...liveInboxMessages]) {
      const key = msg.metaMessageId || msg.id;
      if (!key) continue;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, msg);
      } else {
        const existingMs = parseTimestampMs(existing.updatedAt || existing.timestamp);
        const nextMs = parseTimestampMs(msg.updatedAt || msg.timestamp);
        byKey.set(key, nextMs >= existingMs ? { ...existing, ...msg } : { ...msg, ...existing });
      }
    }
    return Array.from(byKey.values()).sort(
      (a, b) => parseTimestampMs(a.timestamp) - parseTimestampMs(b.timestamp),
    );
  }, [backendMessages, liveInboxMessages]);

  const customerWindow = useMemo(() => {
    let latestInboundMs = 0;

    for (const msg of messages) {
      if (msg.direction !== 'inbound') continue;
      const ms = parseTimestampMs(msg.timestamp);
      if (ms > latestInboundMs) {
        latestInboundMs = ms;
      }
    }

    const convInboundMs = parseTimestampMs(activeConv?.lastInboundAt);
    if (convInboundMs > latestInboundMs) {
      latestInboundMs = convInboundMs;
    }

    const expiresMs = parseTimestampMs(activeConv?.windowExpiresAt);
    if (expiresMs > 0) {
      const derivedInbound = expiresMs - CUSTOMER_SERVICE_WINDOW_MS;
      if (derivedInbound > latestInboundMs) {
        latestInboundMs = derivedInbound;
      }
    }

    return getWindowStatus(latestInboundMs, nowTick);
  }, [messages, activeConv?.lastInboundAt, activeConv?.windowExpiresAt, nowTick]);

  useEffect(() => {
    if (!user?.uid) {
      setLiveConversations([]);
      return;
    }

    const unsubscribe = subscribeSharedConversations(
      (items) => {
        if (!mountedRef.current) return;
        setLiveConversations(items);
      },
      () => {
        // Fall back silently to backend polling.
      },
    );

    return () => {
      unsubscribe();
    };
  }, [user?.uid]);

  useEffect(() => {
    if (!user?.uid || !activeWaId) {
      setLiveInboxMessages([]);
      return;
    }

    const unsubscribe = subscribeSharedInboxMessages(
      activeWaId,
      (items) => {
        if (!mountedRef.current) return;
        setLiveInboxMessages(items);
      },
      () => {
        // Backend API thread fetch remains active as fallback.
      },
    );

    return () => {
      unsubscribe();
    };
  }, [user?.uid, activeWaId]);

  const fetchMessages = useCallback(
    async (convId: string, opts?: { silent?: boolean }) => {
      if (!opts?.silent) {
        setLoadingMessages(true);
        setError(null);
      }
      try {
        const res = await api.getConversationMessages(convId);
        if (!mountedRef.current || selectedIdRef.current !== convId) return;
        setActiveConv(res.conversation);
        setBackendMessages(res.messages);
        if (res.conversation.unreadCount > 0) {
          await api.markConversationRead(convId).catch(() => undefined);
          void onRefreshConversations(true);
        }
      } catch (err) {
        if (!opts?.silent && mountedRef.current && selectedIdRef.current === convId) {
          const isRemoteOnly = liveConversations.some((c) => c.id === convId);
          if (!isRemoteOnly) {
            setError(err instanceof Error ? err.message : 'Unable to load conversation messages.');
          }
        }
      } finally {
        if (!opts?.silent && mountedRef.current) {
          setLoadingMessages(false);
        }
      }
    },
    [onRefreshConversations, liveConversations],
  );

  useEffect(() => {
    if (!selectedConversationId) {
      setActiveConv(null);
      setBackendMessages([]);
      setLiveInboxMessages([]);
      return;
    }
    const matching = mergedConversations.find((c) => c.id === selectedConversationId);
    if (matching) {
      setActiveConv((prev) => (prev?.id === matching.id ? prev : matching));
    }
    void fetchMessages(selectedConversationId);
  }, [selectedConversationId, fetchMessages]);

  useEffect(() => {
    if (!selectedConversationId) return;
    const updated = mergedConversations.find((c) => c.id === selectedConversationId);
    if (updated) {
      setActiveConv((prev) => (prev ? { ...prev, ...updated } : updated));
    }
  }, [mergedConversations, selectedConversationId]);

  const lastMarkedReadRef = useRef<string>('');
  useEffect(() => {
    if (!selectedConversationId) {
      lastMarkedReadRef.current = '';
      return;
    }
    const current = mergedConversations.find((c) => c.id === selectedConversationId);
    const unread = Math.max(0, current?.unreadCount ?? activeConv?.unreadCount ?? 0);
    if (unread <= 0) {
      lastMarkedReadRef.current = '';
      return;
    }
    const targetId = activeWaId || selectedConversationId;
    const key = `${targetId}:${unread}`;
    if (lastMarkedReadRef.current === key) return;
    lastMarkedReadRef.current = key;

    void api
      .markConversationRead(targetId)
      .then(() => {
        if (mountedRef.current) {
          setActiveConv((prev) => (prev ? { ...prev, unreadCount: 0 } : prev));
          void onRefreshConversations(true);
        }
      })
      .catch(() => {
        // Ignore if endpoint is temporarily unavailable.
      });
  }, [selectedConversationId, mergedConversations, activeConv?.unreadCount, activeWaId, onRefreshConversations]);

  useEffect(() => {
    if (!autoRefresh) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void onRefreshConversations(true);
      const currentConvId = selectedIdRef.current;
      if (currentConvId) {
        void fetchMessages(currentConvId, { silent: true });
      }
    }, POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(timer);
    };
  }, [autoRefresh, onRefreshConversations, fetchMessages]);

  useEffect(() => {
    endOfMessagesRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleRefreshAll = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await Promise.resolve(onRefreshConversations(false));
      if (selectedConversationId) {
        await fetchMessages(selectedConversationId);
      }
      setNowTick(Date.now());
    } finally {
      if (mountedRef.current) {
        setRefreshing(false);
      }
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !draft.trim() || !customerWindow.isOpen) return;
    setSending(true);
    setError(null);
    try {
      const targetAccountId =
        activeConv.accountId || whatsappConfig?.accountId || accounts[0]?.id || '';
      const targetPhoneNumberId =
        activeConv.phoneNumberId ||
        whatsappConfig?.phoneNumberId ||
        accounts[0]?.phoneNumberId ||
        (activeConv.accountId.startsWith('unlinked_')
          ? activeConv.accountId.replace(/^unlinked_/, '')
          : undefined);
      const res = await api.sendTextReply({
        accountId: targetAccountId,
        phoneNumberId: targetPhoneNumberId,
        conversationId: activeConv.id,
        to: activeConv.contactPhone,
        text: draft.trim(),
      });
      setDraft('');
      setBackendMessages((prev) => {
        if (prev.some((m) => (m.metaMessageId && m.metaMessageId === res.message.metaMessageId) || m.id === res.message.id)) {
          return prev;
        }
        return [...prev, res.message];
      });
      setActiveConv(res.conversation);
      void onRefreshConversations(true);
      await fetchMessages(res.conversation.id, { silent: true });
    } catch (err) {
      if (err instanceof SendTextReplyError && err.code === 'OUTSIDE_24H_WINDOW') {
        setError(err.message);
        setNowTick(Date.now());
      } else {
        setError(err instanceof Error ? err.message : 'Unable to send message.');
      }
    } finally {
      if (mountedRef.current) {
        setSending(false);
      }
    }
  };

  const renderStatusIcon = (status: Message['status']) => {
    if (status === 'read') {
      return <CheckCheck className="w-3.5 h-3.5 text-sky-600" aria-label="Read" />;
    }
    if (status === 'delivered') {
      return <CheckCheck className="w-3.5 h-3.5 text-[#64748B]" aria-label="Delivered" />;
    }
    if (status === 'sent') {
      return <Check className="w-3.5 h-3.5 text-[#64748B]" aria-label="Sent" />;
    }
    if (status === 'accepted') {
      return <span className="text-[10px] text-[#64748B]">Sent</span>;
    }
    if (status === 'failed') {
      return <span className="text-[10px] text-red-600 font-medium">Failed</span>;
    }
    return null;
  };

  const windowIsOpen = customerWindow.isOpen;
  const lastInboundLabel = customerWindow.lastInboundAt
    ? formatShortTime(customerWindow.lastInboundAt)
    : 'No replies yet';
  const windowBadgeText = formatWindowBadge(customerWindow);

  return (
    <div className="h-full w-full flex bg-white overflow-hidden">
      {/* Left Pane: Conversation List */}
      <aside
        className={`w-full md:w-[340px] lg:w-[360px] border-r border-[#E2E8F0] bg-white flex flex-col shrink-0 ${
          selectedConversationId ? 'hidden md:flex' : 'flex'
        }`}
      >
        {/* Compact Header */}
        <div className="px-4 h-15 border-b border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-[16px] font-semibold tracking-tight text-[#0F172A]">Inbox</h1>
            <span className="text-xs font-medium text-[#64748B] tabular-nums">
              {mergedConversations.length}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setAutoRefresh((prev) => !prev)}
              aria-pressed={autoRefresh}
              title={autoRefresh ? 'Pause live updates' : 'Resume live updates'}
              aria-label={autoRefresh ? 'Pause live updates' : 'Resume live updates'}
              className={`p-2 rounded-lg transition-colors cursor-pointer ${
                autoRefresh
                  ? 'text-[#059669] hover:bg-[#ECFDF5]'
                  : 'text-[#64748B] hover:bg-slate-100'
              }`}
            >
              {autoRefresh ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void handleRefreshAll()}
              disabled={refreshing}
              title="Refresh conversations"
              aria-label="Refresh conversations"
              className="p-2 rounded-lg text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A] transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Search + Filter Controls */}
        <div className="p-3 border-b border-[#E2E8F0] space-y-2.5 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, phone, or message…"
              className="w-full pl-9 pr-3 py-2 text-[13px] text-[#0F172A] placeholder:text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#059669]/20 focus:border-[#059669]"
            />
          </div>
          <div className="flex items-center gap-1 overflow-x-auto" role="group" aria-label="Filter conversations">
            {FILTER_OPTIONS.map((opt) => {
              const active = filter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilter(opt.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#0F172A] text-white'
                      : 'text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Conversation Rows */}
        <div className="flex-1 overflow-y-auto crm-scroll">
          {mergedConversations.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <div className="w-10 h-10 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-center mx-auto mb-3">
                <MessageSquare className="w-5 h-5 text-[#64748B]" />
              </div>
              <p className="text-sm font-semibold text-[#0F172A]">No messages yet</p>
              <p className="text-xs text-[#64748B] mt-1 leading-relaxed">
                Incoming customer messages will appear here in real time.
              </p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-[#64748B]">
              No conversations match your current filter.
            </div>
          ) : (
            <ul className="divide-y divide-[#E2E8F0]/80">
              {filtered.map((conv) => {
                const selected = conv.id === selectedConversationId;
                const rowWindow = getWindowStatus(conv.lastInboundAt, nowTick);
                const preview = conv.lastMessagePreview || conv.lastMessageText || 'No messages yet';
                const hasUnread = conv.unreadCount > 0;
                return (
                  <li key={conv.id}>
                    <button
                      type="button"
                      onClick={() => onSelectConversation(conv.id)}
                      className={`w-full px-4 py-3.5 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#ECFDF5]'
                          : 'hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <span
                        className={`w-10 h-10 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-[#059669] text-white'
                            : 'bg-slate-100 text-[#0F172A]'
                        }`}
                      >
                        {getInitials(conv.contactName)}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[13.5px] truncate ${
                              hasUnread ? 'font-semibold text-[#0F172A]' : 'font-medium text-[#0F172A]'
                            }`}
                          >
                            {conv.contactName}
                          </span>
                          <span className="text-[11px] text-[#64748B] tabular-nums shrink-0">
                            {formatShortTime(conv.lastMessageAt || conv.updatedAt)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span className="text-[11.5px] text-[#64748B] tabular-nums truncate">
                            {conv.contactPhone}
                          </span>
                          <span
                            className={`text-[11px] font-medium shrink-0 ${
                              rowWindow.isOpen ? 'text-[#059669]' : 'text-[#64748B]'
                            }`}
                          >
                            {rowWindow.isOpen ? 'Open' : 'Closed'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <span
                            className={`text-[12.5px] truncate ${
                              hasUnread ? 'text-[#0F172A] font-medium' : 'text-[#64748B]'
                            }`}
                          >
                            {conv.lastMessageDirection === 'outbound' ? 'You: ' : ''}
                            {preview}
                          </span>
                          {hasUnread && (
                            <span className="min-w-[18px] h-[18px] px-1.5 rounded-full bg-[#059669] text-white text-[10px] font-semibold flex items-center justify-center shrink-0 tabular-nums">
                              {conv.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* Right Pane: Active Conversation */}
      <section
        className={`flex-1 flex flex-col min-w-0 bg-[#F8FAFC] ${
          !selectedConversationId ? 'hidden md:flex' : 'flex'
        }`}
      >
        {!selectedConversationId ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
            <div className="w-12 h-12 rounded-2xl bg-white border border-[#E2E8F0] flex items-center justify-center mb-3">
              <MessageSquare className="w-5 h-5 text-[#059669]" />
            </div>
            <h2 className="text-[15px] font-semibold text-[#0F172A]">Select a conversation</h2>
            <p className="text-sm text-[#64748B] max-w-xs mt-1">
              Pick a chat from the list to view history and reply directly to your customer.
            </p>
          </div>
        ) : (
          <>
            {/* Chat Header */}
            <header className="h-15 px-4 sm:px-5 bg-white border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectConversation(null)}
                  aria-label="Back to conversations"
                  className="md:hidden p-1.5 -ml-1.5 rounded-lg text-[#64748B] hover:bg-slate-100 cursor-pointer"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <span className="w-9 h-9 rounded-full bg-[#ECFDF5] text-[#059669] text-xs font-semibold flex items-center justify-center shrink-0">
                  {getInitials(activeConv?.contactName || '?')}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#0F172A] truncate">
                    {activeConv?.contactName || 'Loading…'}
                  </div>
                  <div className="text-xs text-[#64748B] tabular-nums truncate">
                    {activeConv?.contactPhone}
                    {activeConv && (
                      <span>
                        {' · '}Last reply: {lastInboundLabel}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {activeConv && (
                <div
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium whitespace-nowrap shrink-0 tabular-nums ${
                    windowIsOpen
                      ? 'bg-[#ECFDF5] border-emerald-200 text-[#059669]'
                      : 'bg-slate-100 border-[#E2E8F0] text-[#64748B]'
                  }`}
                >
                  {windowIsOpen ? (
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{windowBadgeText}</span>
                </div>
              )}
            </header>

            {/* Error Bar */}
            {error && (
              <div className="px-5 py-2.5 bg-red-50 border-b border-red-200 flex items-center gap-2 text-xs text-red-800 shrink-0">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Message Thread */}
            <div className="flex-1 overflow-y-auto crm-scroll px-4 sm:px-6 py-5 space-y-2.5">
              {loadingMessages && messages.length === 0 ? (
                <div className="text-center text-xs text-[#64748B] py-10">Loading conversation…</div>
              ) : messages.length === 0 ? (
                <div className="text-center text-xs text-[#64748B] py-10">
                  No messages in this conversation yet.
                </div>
              ) : (
                messages.map((msg) => {
                  const outbound = msg.direction === 'outbound';
                  return (
                    <div
                      key={msg.metaMessageId || msg.id}
                      className={`flex ${outbound ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[82%] sm:max-w-[68%] rounded-xl px-3.5 py-2.5 text-[13.5px] ${
                          outbound
                            ? 'bg-[#ECFDF5] border border-emerald-200/80 text-[#0F172A] rounded-tr-sm'
                            : 'bg-white border border-[#E2E8F0] text-[#0F172A] rounded-tl-sm'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words leading-relaxed">
                          {msg.body}
                        </p>
                        {msg.errorMessage && (
                          <p className="text-xs text-red-600 mt-1">{msg.errorMessage}</p>
                        )}
                        <div className="mt-1 flex items-center justify-end gap-1.5 text-[11px] text-[#64748B] tabular-nums">
                          <span>{formatShortTime(msg.timestamp)}</span>
                          {outbound && (
                            <span title={statusLabel(msg.status)}>
                              {renderStatusIcon(msg.status)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={endOfMessagesRef} />
            </div>

            {/* Bottom Composer */}
            <div className="bg-white border-t border-[#E2E8F0] p-3 sm:px-5 sm:py-3.5 space-y-2.5 shrink-0">
              {activeConv && !windowIsOpen && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#64748B]">
                  <div className="flex items-start gap-2 min-w-0">
                    <Lock className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#64748B]" />
                    <span className="leading-relaxed">
                      {customerWindow.lastInboundAt
                        ? 'The 24-hour reply window has closed. Send an approved template to re-engage this customer.'
                        : 'Send an approved template to start a conversation with this customer.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTemplateModalOpen(true)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Send Approved Template
                  </button>
                </div>
              )}
              <form onSubmit={handleSendReply} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => activeConv && setTemplateModalOpen(true)}
                  disabled={!activeConv}
                  title="Send approved template"
                  aria-label="Send approved template"
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg hover:bg-[#ECFDF5] hover:text-[#059669] hover:border-emerald-200 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <FileText className="w-4 h-4" />
                  <span className="hidden sm:inline">Template</span>
                </button>
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={
                    !activeConv || windowIsOpen
                      ? 'Type a message…'
                      : 'Replies closed — send a template instead'
                  }
                  disabled={sending || !activeConv || !windowIsOpen}
                  className="flex-1 px-4 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#059669]/20 focus:border-[#059669] disabled:opacity-60 disabled:cursor-not-allowed"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim() || !activeConv || !windowIsOpen}
                  aria-label="Send message"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] transition-colors cursor-pointer disabled:bg-slate-300 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span className="hidden sm:inline">{sending ? 'Sending…' : 'Send'}</span>
                </button>
              </form>
            </div>
          </>
        )}
      </section>

      {activeConv && (
        <SendTemplateModal
          open={templateModalOpen}
          recipientPhone={activeConv.contactPhone}
          recipientName={activeConv.contactName}
          defaultAccountId={activeConv.accountId}
          accounts={accounts}
          onClose={() => setTemplateModalOpen(false)}
          onSent={async () => {
            await fetchMessages(activeConv.id, { silent: true });
            await Promise.resolve(onRefreshConversations(true));
          }}
          onNavigateAccounts={() => onNavigate('accounts')}
        />
      )}
    </div>
  );
}
