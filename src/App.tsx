/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Menu, MessageSquare } from 'lucide-react';
import './lib/firebase';
import { api } from './lib/api';
import { computeCustomerServiceWindow, parseTimestampMs, phoneDigitsOnly } from './lib/format';
import { subscribeSharedConversations } from './lib/userFirestore';
import { AuthProvider, useAuth } from './context/AuthContext';
import type {
  ConfigStatus,
  Contact,
  Conversation,
  DashboardSummary,
  ImportedRecipient,
  NavSection,
  SendHistoryItem,
  WhatsAppAccount,
} from './types';
import { AuthScreen } from './components/AuthScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Sidebar } from './components/Sidebar';
import { DashboardPage } from './pages/DashboardPage';
import { WhatsAppAccountsPage } from './pages/WhatsAppAccountsPage';
import { MessageInboxPage } from './pages/MessageInboxPage';
import { MessageSenderPage } from './pages/MessageSenderPage';
import { TemplatesPage } from './pages/TemplatesPage';
import { ContactsPage } from './pages/ContactsPage';
import { SettingsPage } from './pages/SettingsPage';

function CrmWorkspace() {
  const { user, profile, authReady, signOut, applyProfileLocally } = useAuth();

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [config, setConfig] = useState<ConfigStatus | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [accounts, setAccounts] = useState<WhatsAppAccount[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [liveConversations, setLiveConversations] = useState<Conversation[]>([]);
  const [sendHistory, setSendHistory] = useState<SendHistoryItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [preselectedPhones, setPreselectedPhones] = useState<string[]>([]);
  const [importedRecipients, setImportedRecipients] = useState<ImportedRecipient[]>([]);
  const [importedVarColumns, setImportedVarColumns] = useState<string[]>([]);
  const [importedFileName, setImportedFileName] = useState('');
  const [preselectedTemplate, setPreselectedTemplate] = useState<{
    name: string;
    language: string;
    accountId: string;
  } | null>(null);
  const [preselectedText, setPreselectedText] = useState('');

  const clearWorkspaceState = useCallback(() => {
    setConfig(null);
    setSummary(null);
    setAccounts([]);
    setContacts([]);
    setConversations([]);
    setLiveConversations([]);
    setSendHistory([]);
    setSelectedConversationId(null);
    setPreselectedPhones([]);
    setImportedRecipients([]);
    setImportedVarColumns([]);
    setImportedFileName('');
    setPreselectedTemplate(null);
    setPreselectedText('');
    setLoadError(null);
    setActiveSection('dashboard');
  }, []);

  const refreshAll = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) {
      setLoading(true);
    }
    setLoadError(null);

    const results = await Promise.allSettled([
      api.getConfigStatus(),
      api.getDashboardSummary(),
      api.getAccounts(),
      api.getContacts(),
      api.getConversations(),
      api.getSendHistory(),
    ]);

    const [cfgRes, sumRes, accRes, ctRes, convRes, histRes] = results;
    const errors: string[] = [];

    if (cfgRes.status === 'fulfilled') {
      setConfig(cfgRes.value);
    } else if (!opts?.silent) {
      setConfig(null);
      errors.push(
        cfgRes.reason instanceof Error
          ? cfgRes.reason.message
          : 'Unable to load configuration status.',
      );
    }

    if (sumRes.status === 'fulfilled') {
      setSummary(sumRes.value);
    } else if (!opts?.silent) {
      setSummary({
        connectedAccounts: 0,
        totalAccounts: 0,
        totalContacts: 0,
        messagesSent: 0,
        messagesReceived: 0,
        connectionStatus: 'configuration_required',
        recentConversations: [],
      });
      errors.push(
        sumRes.reason instanceof Error
          ? sumRes.reason.message
          : 'Unable to load dashboard summary.',
      );
    }

    if (accRes.status === 'fulfilled') {
      setAccounts(accRes.value.accounts);
    } else if (!opts?.silent) {
      setAccounts([]);
      errors.push(
        accRes.reason instanceof Error ? accRes.reason.message : 'Unable to load accounts.',
      );
    }

    if (ctRes.status === 'fulfilled') {
      setContacts(ctRes.value.contacts);
    } else if (!opts?.silent) {
      setContacts([]);
      errors.push(
        ctRes.reason instanceof Error ? ctRes.reason.message : 'Unable to load contacts.',
      );
    }

    if (convRes.status === 'fulfilled') {
      setConversations(convRes.value.conversations);
    } else if (!opts?.silent) {
      setConversations([]);
      errors.push(
        convRes.reason instanceof Error
          ? convRes.reason.message
          : 'Unable to load conversations.',
      );
    }

    if (histRes.status === 'fulfilled') {
      setSendHistory(histRes.value.history);
    } else if (!opts?.silent) {
      setSendHistory([]);
      errors.push(
        histRes.reason instanceof Error
          ? histRes.reason.message
          : 'Unable to load message history.',
      );
    }

    if (!opts?.silent && errors.length > 0) {
      const unique = Array.from(new Set(errors));
      setLoadError(unique[0]);
    }
    if (!opts?.silent) {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      clearWorkspaceState();
      setLoading(false);
      return;
    }
    void refreshAll();
  }, [authReady, user?.uid, refreshAll, clearWorkspaceState]);

  useEffect(() => {
    if (!authReady || !user?.uid) {
      setLiveConversations([]);
      return;
    }
    const unsubscribe = subscribeSharedConversations(
      (items) => setLiveConversations(items),
      () => {
        // Fall back silently to Express conversations if Firestore rules are unavailable.
      },
    );
    return () => {
      unsubscribe();
    };
  }, [authReady, user?.uid]);

  const handleSignOut = useCallback(async () => {
    clearWorkspaceState();
    await signOut();
  }, [clearWorkspaceState, signOut]);

  const mergedConversations = useMemo(() => {
    const byKey = new Map<string, Conversation>();
    for (const conv of [...conversations, ...liveConversations]) {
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
      const win = computeCustomerServiceWindow(maxInboundMs);
      const newerIsNext = nextMs >= existingMs;
      const merged: Conversation = newerIsNext ? { ...existing, ...conv } : { ...conv, ...existing };
      merged.lastInboundAt = win.lastInboundIso || undefined;
      merged.windowOpen = win.windowOpen;
      merged.windowExpiresAt = win.windowExpiresAt;
      merged.remainingMs = win.remainingMs;
      merged.phoneNumberId = conv.phoneNumberId || existing.phoneNumberId;
      merged.waId = digits || conv.waId || existing.waId;
      // Use the newer record's unreadCount so resets to 0 propagate immediately to the sidebar badge.
      merged.unreadCount = newerIsNext ? conv.unreadCount || 0 : existing.unreadCount || 0;
      byKey.set(key, merged);
    }
    return Array.from(byKey.values()).sort((a, b) => {
      const aMs = Math.max(parseTimestampMs(a.lastMessageAt), parseTimestampMs(a.updatedAt));
      const bMs = Math.max(parseTimestampMs(b.lastMessageAt), parseTimestampMs(b.updatedAt));
      return bMs - aMs;
    });
  }, [conversations, liveConversations]);

  const unreadTotal = useMemo(
    () => mergedConversations.reduce((sum, c) => sum + Math.max(0, c.unreadCount || 0), 0),
    [mergedConversations],
  );

  const handleOpenConversation = (conv: Conversation) => {
    setSelectedConversationId(conv.id);
    setActiveSection('inbox');
  };

  const handleSendToContacts = (phones: string[]) => {
    setPreselectedPhones(phones);
    setActiveSection('sender');
  };

  const handleClearPreselected = useCallback(() => {
    setPreselectedPhones([]);
  }, []);

  const handleLoadImportedToSender = useCallback(
    (recipients: ImportedRecipient[], varColumns: string[], fileName: string) => {
      setImportedRecipients(recipients);
      setImportedVarColumns(varColumns);
      setImportedFileName(fileName);
      setActiveSection('sender');
    },
    [],
  );

  const handleClearImported = useCallback(() => {
    setImportedRecipients([]);
    setImportedVarColumns([]);
    setImportedFileName('');
  }, []);

  const handleUseTemplateInSender = useCallback(
    (name: string, language: string, targetAccountId: string) => {
      setPreselectedTemplate({ name, language, accountId: targetAccountId });
      setActiveSection('sender');
    },
    [],
  );

  const handleClearPreselectedTemplate = useCallback(() => {
    setPreselectedTemplate(null);
  }, []);

  const handleUseStudioTemplate = useCallback((renderedText: string) => {
    setPreselectedText(renderedText);
    setActiveSection('sender');
  }, []);

  const handleClearPreselectedText = useCallback(() => {
    setPreselectedText('');
  }, []);

  const sectionTitle: Record<NavSection, string> = {
    dashboard: 'Overview',
    accounts: 'Channels',
    inbox: 'Inbox',
    sender: 'Campaigns',
    templates: 'Templates',
    contacts: 'Contacts',
    settings: 'Settings',
  };

  if (!authReady) {
    return (
      <div className="h-screen w-full flex flex-col items-center justify-center bg-[#F8FAFC] text-[#64748B] gap-3">
        <Loader2 className="w-6 h-6 animate-spin text-[#059669]" />
        <span className="text-sm font-medium">Loading workspace…</span>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onProfileCreated={applyProfileLocally} />;
  }

  const isInboxView = activeSection === 'inbox';

  return (
    <div className="h-screen w-full flex bg-[#F8FAFC] text-[#0F172A] overflow-hidden">
      <Sidebar
        activeSection={activeSection}
        onSelect={setActiveSection}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        unreadTotal={unreadTotal}
        businessName={profile?.businessName}
        userEmail={user.email || profile?.email}
        onSignOut={() => void handleSignOut()}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Compact mobile header */}
        <header className="lg:hidden h-14 px-4 bg-white border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="p-2 -ml-2 rounded-lg text-[#64748B] hover:bg-slate-100 hover:text-[#0F172A] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-md bg-[#059669] flex items-center justify-center shrink-0">
                <MessageSquare className="w-3.5 h-3.5 text-white" />
              </span>
              <span className="text-sm font-semibold text-[#0F172A] truncate">
                {sectionTitle[activeSection]}
              </span>
            </span>
          </div>
        </header>

        {/* Main Content Area — Inbox uses full-height edge-to-edge split */}
        <main
          className={
            isInboxView
              ? 'flex-1 min-h-0 overflow-hidden'
              : 'flex-1 overflow-y-auto crm-scroll'
          }
        >
          {isInboxView ? (
            <MessageInboxPage
              conversations={mergedConversations}
              accounts={accounts}
              selectedConversationId={selectedConversationId}
              onSelectConversation={setSelectedConversationId}
              onRefreshConversations={(silent) => refreshAll({ silent })}
              onNavigate={setActiveSection}
              onSendTemplateForPhone={(phone) => handleSendToContacts([phone])}
            />
          ) : (
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
              {activeSection === 'dashboard' && (
                <DashboardPage
                  summary={summary}
                  conversations={mergedConversations}
                  history={sendHistory}
                  businessName={profile?.businessName}
                  loading={loading}
                  error={loadError}
                  onRefresh={() => void refreshAll()}
                  onNavigate={setActiveSection}
                  onOpenConversation={handleOpenConversation}
                />
              )}

              {activeSection === 'accounts' && (
                <WhatsAppAccountsPage
                  accounts={accounts}
                  config={config}
                  loading={loading}
                  onRefresh={() => void refreshAll()}
                />
              )}

              {activeSection === 'sender' && (
                <MessageSenderPage
                  accounts={accounts}
                  contacts={contacts}
                  history={sendHistory}
                  preselectedPhones={preselectedPhones}
                  onClearPreselected={handleClearPreselected}
                  importedRecipients={importedRecipients}
                  importedVarColumns={importedVarColumns}
                  importedFileName={importedFileName}
                  onLoadImported={handleLoadImportedToSender}
                  onClearImported={handleClearImported}
                  preselectedTemplate={preselectedTemplate}
                  onClearPreselectedTemplate={handleClearPreselectedTemplate}
                  preselectedText={preselectedText}
                  onClearPreselectedText={handleClearPreselectedText}
                  onAfterSend={() => void refreshAll()}
                  onNavigate={setActiveSection}
                />
              )}

              {activeSection === 'templates' && (
                <TemplatesPage
                  accounts={accounts}
                  onUseTemplateInSender={handleUseTemplateInSender}
                  onUseStudioTemplate={handleUseStudioTemplate}
                />
              )}

              {activeSection === 'contacts' && (
                <ContactsPage
                  contacts={contacts}
                  loading={loading}
                  onRefresh={() => void refreshAll()}
                  onSendToContacts={handleSendToContacts}
                  onLoadImportedToSender={handleLoadImportedToSender}
                />
              )}

              {activeSection === 'settings' && (
                <SettingsPage
                  config={config}
                  accounts={accounts}
                  loading={loading}
                  onRefresh={() => void refreshAll()}
                />
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <CrmWorkspace />
      </AuthProvider>
    </ErrorBoundary>
  );
}
