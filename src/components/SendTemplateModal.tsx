import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  Send,
  X,
} from 'lucide-react';
import type { ApprovedTemplate, WhatsAppAccount } from '../types';
import { api } from '../lib/api';

interface SendTemplateModalProps {
  open: boolean;
  recipientPhone: string;
  recipientName?: string;
  defaultAccountId?: string;
  accounts: WhatsAppAccount[];
  onClose: () => void;
  onSent: () => void | Promise<void>;
  onNavigateAccounts?: () => void;
}

function interpolatePreview(bodyText: string, params: string[]): string {
  return bodyText.replace(/\{\{(\d+)\}\}/g, (_match, rawIdx) => {
    const idx = Number(rawIdx) - 1;
    const val = params[idx]?.trim();
    return val ? val : `{{${rawIdx}}}`;
  });
}

export function SendTemplateModal({
  open,
  recipientPhone,
  recipientName,
  defaultAccountId,
  accounts,
  onClose,
  onSent,
  onNavigateAccounts,
}: SendTemplateModalProps) {
  const connectedAccounts = useMemo(
    () => accounts.filter((a) => a.status === 'connected'),
    [accounts],
  );

  const [accountId, setAccountId] = useState('');
  const [templates, setTemplates] = useState<ApprovedTemplate[]>([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [params, setParams] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const preferred =
      connectedAccounts.find((a) => a.id === defaultAccountId)?.id ||
      connectedAccounts[0]?.id ||
      accounts.find((a) => a.id === defaultAccountId)?.id ||
      accounts[0]?.id ||
      '';
    setAccountId(preferred);
    setError(null);
    setSuccessMsg(null);
    setParams([]);
  }, [open, defaultAccountId, connectedAccounts, accounts]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !sending) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, sending, onClose]);

  useEffect(() => {
    if (!open || !accountId) {
      setTemplates([]);
      setSelectedKey('');
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getApprovedTemplates(accountId)
      .then((res) => {
        if (cancelled) return;
        const list = Array.isArray(res.templates) ? res.templates : [];
        setTemplates(list);
        if (list.length > 0) {
          setSelectedKey(`${list[0].name}::${list[0].language}`);
        } else {
          setSelectedKey('');
          if (res.error) setError(res.error);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setTemplates([]);
        setSelectedKey('');
        setError(err instanceof Error ? err.message : 'Unable to load approved templates.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, accountId]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => `${t.name}::${t.language}` === selectedKey) || null,
    [templates, selectedKey],
  );

  useEffect(() => {
    if (!selectedTemplate) {
      setParams([]);
      return;
    }
    const count = Math.max(0, Number(selectedTemplate.variableCount || 0));
    setParams((prev) => {
      const next = Array.from({ length: count }, (_, idx) => {
        if (prev[idx] !== undefined) return prev[idx];
        if (idx === 0 && recipientName && recipientName !== recipientPhone) return recipientName;
        return '';
      });
      return next;
    });
  }, [selectedTemplate, recipientName, recipientPhone]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId || !selectedTemplate) return;
    setSending(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await api.sendMessages({
        accountId,
        recipients: [recipientPhone],
        recipientPayloads: [
          {
            phone: recipientPhone,
            name: recipientName,
            templateParams: params.map((p) => p.trim()),
          },
        ],
        mode: 'template',
        templateName: selectedTemplate.name,
        templateLanguage: selectedTemplate.language,
        templateParams: params.map((p) => p.trim()),
      });
      const first = res.results[0];
      if (!first || first.status === 'failed') {
        setError(first?.errorMessage || 'Meta Cloud API rejected this template message.');
        return;
      }
      setSuccessMsg(`Template "${selectedTemplate.name}" sent to ${recipientPhone}.`);
      await Promise.resolve(onSent());
      window.setTimeout(() => {
        onClose();
      }, 650);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send approved template.');
    } finally {
      setSending(false);
    }
  };

  const previewText = selectedTemplate
    ? interpolatePreview(selectedTemplate.bodyText || '', params)
    : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="send-template-modal-title"
      onClick={() => {
        if (!sending) onClose();
      }}
    >
      <div
        className="w-full max-w-lg bg-white rounded-2xl border border-[#E2E8F0] shadow-xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2
                id="send-template-modal-title"
                className="text-base font-semibold text-[#0F172A] truncate"
              >
                Send Approved Template
              </h2>
              <p className="text-xs font-mono text-[#64748B] truncate">
                To: {recipientName && recipientName !== recipientPhone ? `${recipientName} · ` : ''}
                {recipientPhone}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto crm-scroll p-5 space-y-4">
          {accounts.length === 0 ? (
            <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-4 text-xs text-[#64748B] space-y-2.5">
              <p className="font-semibold text-[#0F172A]">No WhatsApp channel connected.</p>
              <p className="leading-relaxed">
                Connect a business number in Channels first to send approved templates.
              </p>
              {onNavigateAccounts && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigateAccounts();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] cursor-pointer"
                >
                  Open Channels
                </button>
              )}
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-medium text-[#64748B] mb-1.5">
                  Sending Account
                </label>
                <select
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  disabled={sending}
                  className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#059669]/30 focus:border-[#059669]"
                >
                  {accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.inboxName || acc.verifiedName || acc.displayPhoneNumber} ({acc.displayPhoneNumber})
                      {acc.status !== 'connected' ? ` — ${acc.status}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#64748B] mb-1.5">
                  Approved Template
                </label>
                {loading ? (
                  <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Loading approved templates from Meta…
                  </div>
                ) : templates.length === 0 ? (
                  <div className="px-3 py-2.5 text-xs text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
                    No approved templates found for this account.
                  </div>
                ) : (
                  <select
                    value={selectedKey}
                    onChange={(e) => setSelectedKey(e.target.value)}
                    disabled={sending}
                    className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#059669]/30 focus:border-[#059669]"
                  >
                    {templates.map((t) => (
                      <option key={`${t.name}::${t.language}`} value={`${t.name}::${t.language}`}>
                        {t.name} ({t.language}) — {t.category}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {selectedTemplate && params.length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-medium text-[#64748B]">Template Variables</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {params.map((val, idx) => (
                      <label key={idx} className="block">
                        <span className="block text-[11px] font-mono text-[#64748B] mb-1">
                          {`{{${idx + 1}}}`}
                        </span>
                        <input
                          type="text"
                          value={val}
                          onChange={(e) =>
                            setParams((prev) => prev.map((p, i) => (i === idx ? e.target.value : p)))
                          }
                          disabled={sending}
                          placeholder={`Value for {{${idx + 1}}}`}
                          className="w-full px-3 py-2 text-sm bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#059669]/30 focus:border-[#059669]"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {selectedTemplate && (
                <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3.5">
                  <div className="text-[11px] font-medium text-[#64748B] mb-1.5">Live Preview</div>
                  <div className="bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg px-3.5 py-2.5 text-sm text-[#0F172A] whitespace-pre-wrap break-words leading-relaxed">
                    {selectedTemplate.headerText && (
                      <div className="font-semibold mb-1">{selectedTemplate.headerText}</div>
                    )}
                    <div>{previewText}</div>
                    {selectedTemplate.footerText && (
                      <div className="text-xs text-[#64748B] mt-1.5">{selectedTemplate.footerText}</div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {error && (
            <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={onClose}
              disabled={sending}
              className="px-4 py-2 text-sm font-medium text-[#64748B] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            {accounts.length > 0 && (
              <button
                type="submit"
                disabled={sending || loading || !selectedTemplate}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] cursor-pointer disabled:bg-[#CBD5E1] disabled:cursor-not-allowed"
              >
                {sending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Sending…
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    Send Template
                  </>
                )}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
