import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Send,
  Smartphone,
} from 'lucide-react';
import type {
  ApprovedTemplate,
  Contact,
  NavSection,
  SendHistoryItem,
  SendResultItem,
  WhatsAppAccount,
} from '../types';
import { api } from '../lib/api';
import {
  formatDateTime,
  isValidE164,
  normalizePhoneClient,
  statusLabel,
} from '../lib/format';

interface MessageSenderPageProps {
  accounts: WhatsAppAccount[];
  contacts: Contact[];
  history: SendHistoryItem[];
  preselectedPhones: string[];
  onClearPreselected: () => void;
  onAfterSend: () => void;
  onNavigate: (section: NavSection) => void;
}

export function MessageSenderPage({
  accounts,
  contacts,
  history,
  preselectedPhones,
  onClearPreselected,
  onAfterSend,
  onNavigate,
}: MessageSenderPageProps) {
  const connectedAccounts = useMemo(
    () => accounts.filter((a) => a.status === 'connected'),
    [accounts],
  );

  const [accountId, setAccountId] = useState<string>('');
  const [manualPhone, setManualPhone] = useState('');
  const [selectedContactPhones, setSelectedContactPhones] = useState<string[]>([]);
  const [contactFilter, setContactFilter] = useState('');
  const [mode, setMode] = useState<'text' | 'template'>('text');
  const [textBody, setTextBody] = useState('');
  const [templates, setTemplates] = useState<ApprovedTemplate[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [selectedTemplateKey, setSelectedTemplateKey] = useState('');
  const [templateParams, setTemplateParams] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [lastResults, setLastResults] = useState<SendResultItem[] | null>(null);

  useEffect(() => {
    if (!accountId && connectedAccounts.length > 0) {
      setAccountId(connectedAccounts[0].id);
    } else if (accountId && !accounts.some((a) => a.id === accountId)) {
      setAccountId(connectedAccounts[0]?.id || '');
    }
  }, [accountId, accounts, connectedAccounts]);

  useEffect(() => {
    if (preselectedPhones.length > 0) {
      setSelectedContactPhones(Array.from(new Set(preselectedPhones)));
      onClearPreselected();
    }
  }, [preselectedPhones, onClearPreselected]);

  const loadTemplates = async (targetAccountId: string) => {
    if (!targetAccountId) return;
    setTemplatesLoading(true);
    setTemplatesError(null);
    try {
      const res = await api.getApprovedTemplates(targetAccountId);
      setTemplates(res.templates || []);
      if (res.templates.length > 0) {
        const first = res.templates[0];
        setSelectedTemplateKey(`${first.name}::${first.language}`);
        setTemplateParams(Array.from({ length: first.variableCount }, () => ''));
      } else {
        setSelectedTemplateKey('');
        setTemplateParams([]);
      }
    } catch (err) {
      setTemplates([]);
      setSelectedTemplateKey('');
      setTemplatesError(
        err instanceof Error ? err.message : 'Unable to fetch approved templates from Meta.',
      );
    } finally {
      setTemplatesLoading(false);
    }
  };

  useEffect(() => {
    if (mode === 'template' && accountId) {
      void loadTemplates(accountId);
    }
  }, [mode, accountId]);

  const activeTemplate = useMemo(() => {
    const [name, language] = selectedTemplateKey.split('::');
    return templates.find((t) => t.name === name && t.language === language) || null;
  }, [templates, selectedTemplateKey]);

  const filteredContacts = useMemo(() => {
    const q = contactFilter.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) => c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q),
    );
  }, [contacts, contactFilter]);

  const allRecipients = useMemo(() => {
    const set = new Set<string>(selectedContactPhones);
    const trimmedManual = manualPhone.trim();
    if (trimmedManual) {
      for (const part of trimmedManual.split(/[,;\n]+/)) {
        const normalized = normalizePhoneClient(part);
        if (normalized) set.add(normalized);
      }
    }
    return Array.from(set);
  }, [selectedContactPhones, manualPhone]);

  const invalidRecipients = useMemo(
    () => allRecipients.filter((p) => !isValidE164(p)),
    [allRecipients],
  );

  const previewText = useMemo(() => {
    if (mode === 'text') return textBody;
    if (!activeTemplate) return '';
    let rendered = activeTemplate.bodyText || `[Template: ${activeTemplate.name}]`;
    templateParams.forEach((val, idx) => {
      const placeholder = `{{${idx + 1}}}`;
      rendered = rendered.split(placeholder).join(val || placeholder);
    });
    return rendered;
  }, [mode, textBody, activeTemplate, templateParams]);

  const toggleContact = (phone: string) => {
    setSelectedContactPhones((prev) =>
      prev.includes(phone) ? prev.filter((p) => p !== phone) : [...prev, phone],
    );
  };

  const handleTemplateSelect = (key: string) => {
    setSelectedTemplateKey(key);
    const [name, language] = key.split('::');
    const tpl = templates.find((t) => t.name === name && t.language === language);
    setTemplateParams(Array.from({ length: tpl?.variableCount || 0 }, () => ''));
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setLastResults(null);

    if (!accountId) {
      setFormError('Connect and select a WhatsApp Business account before sending.');
      return;
    }
    if (allRecipients.length === 0) {
      setFormError('Enter a recipient phone number or select at least one contact.');
      return;
    }
    if (invalidRecipients.length > 0) {
      setFormError(
        `Invalid phone number format: ${invalidRecipients.join(', ')}. Use E.164 format (e.g. +14155550199).`,
      );
      return;
    }
    if (mode === 'text' && !textBody.trim()) {
      setFormError('Write a message before sending.');
      return;
    }
    if (mode === 'template' && !activeTemplate) {
      setFormError('Select an approved WhatsApp template from your Meta account.');
      return;
    }

    setSending(true);
    try {
      const res = await api.sendMessages({
        accountId,
        recipients: allRecipients,
        mode,
        text: mode === 'text' ? textBody.trim() : undefined,
        templateName: mode === 'template' ? activeTemplate?.name : undefined,
        templateLanguage: mode === 'template' ? activeTemplate?.language : undefined,
        templateParams: mode === 'template' ? templateParams : undefined,
      });
      setLastResults(res.results);
      onAfterSend();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const selectedAccount = accounts.find((a) => a.id === accountId);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#111816]">Message Sender</h1>
          <p className="text-sm text-[#4e5d56] mt-1">
            Send individual or bulk messages through the official Meta WhatsApp Cloud API.
          </p>
        </div>
        {connectedAccounts.length === 0 && (
          <button
            type="button"
            onClick={() => onNavigate('accounts')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#16a34a] rounded-lg hover:bg-[#15803d] cursor-pointer whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Smartphone className="w-4 h-4" />
            Connect WhatsApp
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        {/* Composer Form */}
        <form
          onSubmit={handleSend}
          className="xl:col-span-2 bg-white border border-[#e2e8e4] rounded-xl p-6 space-y-5"
        >
          {formError && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          {/* Account Selector */}
          <div>
            <label
              htmlFor="sender-account"
              className="block text-sm font-medium text-[#111816] mb-1.5"
            >
              WhatsApp Business Account
            </label>
            {connectedAccounts.length === 0 ? (
              <div className="px-4 py-3 rounded-lg bg-[#f8faf9] border border-[#e2e8e4] text-sm text-[#4e5d56]">
                No connected WhatsApp Business number yet. Connect an eligible number in{' '}
                <button
                  type="button"
                  onClick={() => onNavigate('accounts')}
                  className="text-[#16a34a] font-medium hover:underline cursor-pointer"
                >
                  WhatsApp Accounts
                </button>{' '}
                to send messages.
              </div>
            ) : (
              <select
                id="sender-account"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm border border-[#e2e8e4] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#16a34a]/30 focus:border-[#16a34a]"
              >
                {connectedAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.displayPhoneNumber} — {acc.wabaName}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Recipient Input + Contact Multi-Select */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="manual-recipient"
                className="block text-sm font-medium text-[#111816]"
              >
                Recipient phone number(s)
              </label>
              <span className="text-xs font-mono text-[#607068] tabular-nums">
                {allRecipients.length} selected
              </span>
            </div>
            <input
              id="manual-recipient"
              type="text"
              value={manualPhone}
              onChange={(e) => setManualPhone(e.target.value)}
              placeholder="+14155550199 (separate multiple with commas)"
              className="w-full px-3.5 py-2 text-sm font-mono border border-[#e2e8e4] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16a34a]/30 focus:border-[#16a34a]"
            />

            {contacts.length > 0 && (
              <div className="border border-[#e2e8e4] rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-[#f8faf9] border-b border-[#e2e8e4] flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={contactFilter}
                    onChange={(e) => setContactFilter(e.target.value)}
                    placeholder="Filter saved contacts"
                    className="flex-1 bg-transparent text-xs text-[#111816] focus:outline-none"
                  />
                  {selectedContactPhones.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedContactPhones([])}
                      className="text-xs font-medium text-[#4e5d56] hover:text-[#111816] cursor-pointer whitespace-nowrap"
                    >
                      Clear selection
                    </button>
                  )}
                </div>
                <div className="max-h-40 overflow-y-auto crm-scroll divide-y divide-[#e2e8e4]">
                  {filteredContacts.map((c) => {
                    const checked = selectedContactPhones.includes(c.phone);
                    return (
                      <label
                        key={c.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-[#f8faf9] cursor-pointer"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleContact(c.phone)}
                            className="w-4 h-4 accent-[#16a34a] rounded cursor-pointer shrink-0"
                          />
                          <span className="font-medium text-[#111816] truncate">{c.name}</span>
                        </span>
                        <span className="text-xs font-mono text-[#607068] tabular-nums shrink-0">
                          {c.phone}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Mode Selector */}
          <div className="space-y-2">
            <div className="inline-flex items-center gap-1 p-1 bg-[#f2f6f3] rounded-lg">
              <button
                type="button"
                onClick={() => setMode('text')}
                className={`px-3.5 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  mode === 'text'
                    ? 'bg-white text-[#111816] shadow-xs'
                    : 'text-[#4e5d56] hover:text-[#111816]'
                }`}
              >
                Text Message (24h Window)
              </button>
              <button
                type="button"
                onClick={() => setMode('template')}
                className={`px-3.5 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  mode === 'template'
                    ? 'bg-white text-[#111816] shadow-xs'
                    : 'text-[#4e5d56] hover:text-[#111816]'
                }`}
              >
                Approved Template
              </button>
            </div>
            <p className="text-xs text-[#607068]">
              {mode === 'text'
                ? "Meta permits free-form text messages only within 24 hours of a recipient's last inbound message."
                : 'Use an existing approved WhatsApp template from Meta to initiate conversations outside the 24-hour window.'}
            </p>
          </div>

          {mode === 'text' ? (
            <div>
              <label
                htmlFor="sender-text"
                className="block text-sm font-medium text-[#111816] mb-1.5"
              >
                Message text
              </label>
              <textarea
                id="sender-text"
                rows={4}
                maxLength={4096}
                value={textBody}
                onChange={(e) => setTextBody(e.target.value)}
                placeholder="Write your WhatsApp message…"
                className="w-full px-3.5 py-2.5 text-sm border border-[#e2e8e4] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16a34a]/30 focus:border-[#16a34a] resize-y"
              />
              <div className="text-xs text-[#6c7c74] text-right mt-1 font-mono tabular-nums">
                {textBody.length} / 4096
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="template-select"
                  className="block text-sm font-medium text-[#111816]"
                >
                  Existing approved template
                </label>
                {accountId && (
                  <button
                    type="button"
                    onClick={() => loadTemplates(accountId)}
                    disabled={templatesLoading}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#16a34a] hover:text-[#15803d] cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${templatesLoading ? 'animate-spin' : ''}`} />
                    Refresh from Meta
                  </button>
                )}
              </div>

              {templatesError && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  {templatesError}
                </div>
              )}

              {templates.length > 0 ? (
                <select
                  id="template-select"
                  value={selectedTemplateKey}
                  onChange={(e) => handleTemplateSelect(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-[#e2e8e4] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#16a34a]/30 focus:border-[#16a34a]"
                >
                  {templates.map((t) => (
                    <option key={`${t.name}::${t.language}`} value={`${t.name}::${t.language}`}>
                      {t.name} ({t.language}) — {t.category}
                    </option>
                  ))}
                </select>
              ) : (
                !templatesLoading &&
                !templatesError && (
                  <div className="p-3.5 rounded-lg bg-[#f8faf9] border border-[#e2e8e4] text-xs text-[#4e5d56]">
                    No approved templates found for this WhatsApp Business Account. Manage templates
                    directly inside Meta WhatsApp Manager.
                  </div>
                )
              )}

              {activeTemplate && activeTemplate.variableCount > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-medium text-[#4e5d56]">Template parameters</div>
                  {templateParams.map((val, i) => (
                    <input
                      key={i}
                      type="text"
                      value={val}
                      onChange={(e) => {
                        const next = [...templateParams];
                        next[i] = e.target.value;
                        setTemplateParams(next);
                      }}
                      placeholder={`Value for {{${i + 1}}}`}
                      className="w-full px-3 py-2 text-sm border border-[#e2e8e4] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#16a34a]/30 focus:border-[#16a34a]"
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="pt-2 flex items-center justify-end">
            <button
              type="submit"
              disabled={sending || connectedAccounts.length === 0 || allRecipients.length === 0}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#16a34a] rounded-lg hover:bg-[#15803d] transition-colors cursor-pointer disabled:bg-[#9cb5a5] disabled:cursor-not-allowed whitespace-nowrap min-h-[42px]"
            >
              <Send className="w-4 h-4" />
              {sending
                ? 'Sending via Meta API…'
                : `Send to ${allRecipients.length || 0} recipient${
                    allRecipients.length === 1 ? '' : 's'
                  }`}
            </button>
          </div>
        </form>

        {/* Live Preview + Actual API Results */}
        <div className="space-y-6">
          <section className="bg-white border border-[#e2e8e4] rounded-xl p-5">
            <h2 className="text-sm font-semibold text-[#111816] mb-3">Message Preview</h2>
            <div className="rounded-lg bg-[#efeae2] p-4 min-h-[140px] flex flex-col justify-end">
              {previewText ? (
                <div className="self-end max-w-[90%] rounded-lg rounded-tr-xs bg-[#e6f6ec] border border-[#cde8d6] px-3.5 py-2.5 text-sm text-[#111816] whitespace-pre-wrap break-words shadow-xs">
                  {previewText}
                  <div className="text-[11px] text-[#607068] text-right mt-1 font-mono">
                    {selectedAccount?.displayPhoneNumber || 'Preview'}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[#607068] text-center my-auto">
                  Message content preview will appear here.
                </p>
              )}
            </div>
          </section>

          {lastResults && (
            <section className="bg-white border border-[#e2e8e4] rounded-xl p-5">
              <h2 className="text-sm font-semibold text-[#111816] mb-3">Actual Sending Results</h2>
              <ul className="divide-y divide-[#e2e8e4] text-xs">
                {lastResults.map((res) => (
                  <li key={res.recipientPhone} className="py-2.5 flex items-start gap-2.5">
                    {res.status === 'accepted' ? (
                      <CheckCircle2 className="w-4 h-4 text-[#16a34a] shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className="font-mono text-[#111816] font-medium">
                        {res.recipientPhone}
                      </div>
                      {res.status === 'accepted' ? (
                        <div className="text-[#0b5d44] mt-0.5 break-all">
                          Accepted by Meta · ID {res.metaMessageId}
                        </div>
                      ) : (
                        <div className="text-red-700 mt-0.5 break-words">{res.errorMessage}</div>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>

      {/* Sending History */}
      <section className="bg-white border border-[#e2e8e4] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#e2e8e4]">
          <h2 className="text-base font-semibold text-[#111816]">Sending History</h2>
        </div>

        {history.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-[#4e5d56]">
            No send attempts recorded yet. Only actual Meta Cloud API requests and results appear
            here.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#e2e8e4] bg-[#f8faf9] text-xs font-medium text-[#4e5d56]">
                  <th className="py-3 px-6 whitespace-nowrap">Recipient</th>
                  <th className="py-3 px-4 whitespace-nowrap">Type</th>
                  <th className="py-3 px-4">Message</th>
                  <th className="py-3 px-4 whitespace-nowrap">Status</th>
                  <th className="py-3 px-6 text-right whitespace-nowrap">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e2e8e4] text-sm">
                {history.map((item) => (
                  <tr key={item.id} className="hover:bg-[#f8faf9]">
                    <td className="py-3 px-6 whitespace-nowrap">
                      <div className="font-mono text-xs font-medium text-[#111816] tabular-nums">
                        {item.recipientPhone}
                      </div>
                      {item.recipientName && (
                        <div className="text-xs text-[#607068]">{item.recipientName}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#4e5d56] capitalize whitespace-nowrap">
                      {item.mode}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#4e5d56] max-w-md">
                      <div className="truncate">{item.bodyPreview}</div>
                      {item.errorMessage && (
                        <div className="text-red-700 mt-0.5 break-words">{item.errorMessage}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`text-xs font-medium ${
                          item.status === 'failed'
                            ? 'text-red-700'
                            : item.status === 'read' || item.status === 'delivered'
                              ? 'text-[#16a34a]'
                              : 'text-[#111816]'
                        }`}
                      >
                        {statusLabel(item.status)}
                      </span>
                    </td>
                    <td className="py-3 px-6 text-right text-xs font-mono text-[#607068] tabular-nums whitespace-nowrap">
                      {formatDateTime(item.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
