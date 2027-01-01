import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  Info,
  LayoutGrid,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { MetaTemplate, WhatsAppAccount } from '../types';
import type { StudioLanguage, StudioTemplate } from '../types/studioTemplate';
import { api } from '../lib/api';
import { studioTemplateToMetaPayload } from '../lib/studioToMeta';
import { TEMPLATE_PRESETS, type TemplatePreset, type TemplatePresetGroup } from '../data/templatePresets';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  TemplateEditorModal,
  type TemplateEditorInitialData,
} from '../components/TemplateEditorModal';
import { TemplateStudioView } from '../components/studio/TemplateStudioView';

interface TemplatesPageProps {
  accounts: WhatsAppAccount[];
  onUseTemplateInSender: (templateName: string, templateLanguage: string, accountId: string) => void;
  onUseStudioTemplate?: (renderedText: string) => void;
}

type SectionView = 'studio' | 'meta';
type PageTab = 'templates' | 'library';
type StatusFilter = 'ALL' | 'APPROVED' | 'PENDING' | 'REJECTED' | 'DRAFT';
type LibraryFilter = 'ALL' | TemplatePresetGroup;

function statusBadgeClass(status: string): string {
  switch (status.toUpperCase()) {
    case 'APPROVED':
      return 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]';
    case 'PENDING':
    case 'IN_APPEAL':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'REJECTED':
      return 'bg-red-50 text-red-700 border-red-200';
    case 'DRAFT':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    default:
      return 'bg-[#F1F5F9] text-[#64748B] border-[#E2E8F0]';
  }
}

export function TemplatesPage({
  accounts,
  onUseTemplateInSender,
  onUseStudioTemplate,
}: TemplatesPageProps) {
  const [sectionView, setSectionView] = useState<SectionView>('studio');
  const [activeTab, setActiveTab] = useState<PageTab>('templates');
  const [accountId, setAccountId] = useState('');
  const [templates, setTemplates] = useState<MetaTemplate[]>([]);
  const [isTestNumber, setIsTestNumber] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);

  // My Templates filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [hideTestOnly, setHideTestOnly] = useState(true);

  // Template Library filters
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('ALL');
  const [librarySearch, setLibrarySearch] = useState('');

  // Split-screen editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorInitial, setEditorInitial] = useState<TemplateEditorInitialData | null>(null);

  // Delete confirmation state
  const [deleteTarget, setDeleteTarget] = useState<MetaTemplate | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [submittingPresetId, setSubmittingPresetId] = useState<string | null>(null);

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === accountId) || null,
    [accounts, accountId],
  );

  useEffect(() => {
    if (!accountId && accounts.length > 0) {
      const preferred = accounts.find((a) => a.status === 'connected') || accounts[0];
      setAccountId(preferred.id);
    } else if (accountId && !accounts.some((a) => a.id === accountId)) {
      setAccountId(accounts[0]?.id || '');
    }
  }, [accountId, accounts]);

  const loadDraftsFallback = useCallback(async (targetId?: string) => {
    try {
      const res = await api.getTemplateDrafts(targetId);
      setTemplates(res.drafts || []);
    } catch {
      setTemplates([]);
    }
  }, []);

  const syncTemplates = useCallback(
    async (targetId: string) => {
      if (!targetId) {
        await loadDraftsFallback();
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await api.getTemplates(targetId);
        setTemplates(res.templates || []);
        setIsTestNumber(Boolean(res.isTestNumber));
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Unable to sync templates from Meta Graph API.',
        );
        await loadDraftsFallback(targetId);
      } finally {
        setLoading(false);
      }
    },
    [loadDraftsFallback],
  );

  useEffect(() => {
    void syncTemplates(accountId);
  }, [accountId, syncTemplates]);

  // Automatically refresh live Meta approval statuses whenever opening Verified Templates
  useEffect(() => {
    if (sectionView === 'meta' && accountId) {
      void syncTemplates(accountId);
    }
  }, [sectionView, accountId, syncTemplates]);

  const openStudioCustomizeInMetaEditor = useCallback(
    (tpl: StudioTemplate, preferredLang?: StudioLanguage) => {
      const converted = studioTemplateToMetaPayload(tpl, preferredLang);
      setEditorInitial({
        source: 'preset',
        presetTitle: converted.originalTitle,
        name: converted.name,
        category: converted.category,
        language: converted.language,
        headerText: converted.headerText,
        bodyText: converted.bodyText,
        footerText: converted.footerText,
        sampleVars: converted.sampleVars,
      });
      setEditorOpen(true);
    },
    [],
  );

  const handleStudioSubmittedToMeta = useCallback(
    async (_submitted: MetaTemplate, toastMessage: string) => {
      setFeedback({ type: 'success', text: toastMessage });
      setSectionView('meta');
      setActiveTab('templates');
      setStatusFilter('ALL');
      await syncTemplates(accountId);
    },
    [accountId, syncTemplates],
  );

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return templates.filter((tpl) => {
      if (hideTestOnly && !isTestNumber && tpl.name === 'hello_world') {
        return false;
      }
      if (statusFilter !== 'ALL' && tpl.status.toUpperCase() !== statusFilter) {
        return false;
      }
      if (
        q &&
        !tpl.name.toLowerCase().includes(q) &&
        !tpl.bodyText.toLowerCase().includes(q) &&
        !tpl.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [templates, search, statusFilter, hideTestOnly, isTestNumber]);

  const filteredPresets = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    return TEMPLATE_PRESETS.filter((preset) => {
      if (libraryFilter !== 'ALL' && preset.group !== libraryFilter) return false;
      if (!q) return true;
      return (
        preset.title.toLowerCase().includes(q) ||
        preset.name.toLowerCase().includes(q) ||
        preset.description.toLowerCase().includes(q) ||
        preset.bodyText.toLowerCase().includes(q) ||
        preset.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    });
  }, [libraryFilter, librarySearch]);

  const presetCounts = useMemo(
    () => ({
      ALL: TEMPLATE_PRESETS.length,
      marketing: TEMPLATE_PRESETS.filter((p) => p.group === 'marketing').length,
      freelancing: TEMPLATE_PRESETS.filter((p) => p.group === 'freelancing').length,
    }),
    [],
  );

  const hasHiddenHelloWorld =
    !isTestNumber && hideTestOnly && templates.some((t) => t.name === 'hello_world');

  const statusCounts = useMemo(() => {
    const counts = { ALL: 0, APPROVED: 0, PENDING: 0, REJECTED: 0, DRAFT: 0 };
    for (const tpl of templates) {
      if (hideTestOnly && !isTestNumber && tpl.name === 'hello_world') continue;
      counts.ALL += 1;
      const st = tpl.status.toUpperCase();
      if (st === 'APPROVED') counts.APPROVED += 1;
      else if (st === 'PENDING') counts.PENDING += 1;
      else if (st === 'REJECTED') counts.REJECTED += 1;
      else if (st === 'DRAFT') counts.DRAFT += 1;
    }
    return counts;
  }, [templates, hideTestOnly, isTestNumber]);

  const openBlankEditor = () => {
    setEditorInitial({
      source: 'blank',
      name: '',
      category: 'MARKETING',
      language: 'en_US',
      headerText: '',
      bodyText: '',
      footerText: '',
      sampleVars: [],
    });
    setEditorOpen(true);
  };

  const openPresetEditor = (preset: TemplatePreset) => {
    setEditorInitial({
      source: 'preset',
      presetTitle: preset.title,
      name: preset.name,
      category: preset.category,
      language: preset.language,
      headerText: preset.headerText || '',
      bodyText: preset.bodyText,
      footerText: preset.footerText || '',
      sampleVars: preset.sampleVars,
    });
    setEditorOpen(true);
  };

  const handleQuickSubmitPreset = async (preset: TemplatePreset) => {
    if (!accountId) {
      setFeedback({
        type: 'error',
        text: 'Select a connected WhatsApp Business Account at the top of the page before submitting for Meta approval.',
      });
      return;
    }
    setSubmittingPresetId(preset.id);
    setFeedback(null);
    try {
      const res = await api.submitTemplate({
        accountId,
        name: preset.name,
        category: preset.category,
        language: preset.language,
        headerText: preset.headerText || undefined,
        bodyText: preset.bodyText,
        footerText: preset.footerText || undefined,
        sampleVars: preset.sampleVars,
        bodyExamples: preset.sampleVars,
      });
      const st = (res.template.status || 'PENDING').toUpperCase();
      setActiveTab('templates');
      setStatusFilter('ALL');
      setFeedback({
        type: 'success',
        text:
          st === 'APPROVED'
            ? `Submitted "${preset.name}" to Meta — status APPROVED and ready in Verified Templates.`
            : 'Submitted to Meta for approval — moved to Verified Templates (Pending).',
      });
      await syncTemplates(accountId);
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to submit preset to Meta Graph API.',
      });
    } finally {
      setSubmittingPresetId(null);
    }
  };

  const openTemplateEditor = (tpl: MetaTemplate) => {
    const cat = tpl.category.toUpperCase();
    const safeCategory: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION' =
      cat === 'UTILITY' || cat === 'AUTHENTICATION' ? cat : 'MARKETING';
    setEditorInitial({
      source: tpl.isLocalDraft && tpl.status.toUpperCase() === 'DRAFT' ? 'draft' : 'meta',
      draftId: tpl.draftId,
      originalStatus: tpl.status,
      name: tpl.name,
      category: safeCategory,
      language: tpl.language || 'en_US',
      headerText: tpl.headerText || '',
      bodyText: tpl.bodyText || '',
      footerText: tpl.footerText || '',
      sampleVars: tpl.sampleVars || [],
    });
    setEditorOpen(true);
  };

  const handleDraftSaved = async (draft: MetaTemplate) => {
    setEditorOpen(false);
    setSectionView('meta');
    setActiveTab('templates');
    setStatusFilter('ALL');
    setFeedback({
      type: 'success',
      text: `Saved draft "${draft.name}". You can reopen and submit it to Meta anytime.`,
    });
    await syncTemplates(accountId);
  };

  const handleTemplateSubmitted = async (tpl: MetaTemplate) => {
    setEditorOpen(false);
    setSectionView('meta');
    setActiveTab('templates');
    setStatusFilter('ALL');
    const st = (tpl.status || 'PENDING').toUpperCase();
    setFeedback({
      type: 'success',
      text:
        st === 'APPROVED'
          ? `Submitted "${tpl.name}" to Meta — status APPROVED and ready in Verified Templates.`
          : 'Submitted to Meta for approval — moved to Verified Templates (Pending).',
    });
    await syncTemplates(accountId);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget.isLocalDraft && deleteTarget.status.toUpperCase() === 'DRAFT' && deleteTarget.draftId) {
        await api.deleteTemplateDraft(deleteTarget.draftId);
        setFeedback({
          type: 'success',
          text: `Deleted draft "${deleteTarget.name}".`,
        });
      } else if (accountId) {
        await api.deleteTemplate(deleteTarget.name, accountId);
        setFeedback({
          type: 'success',
          text: `Deleted template "${deleteTarget.name}" from Meta WhatsApp Business Account.`,
        });
      }
      setDeleteTarget(null);
      await syncTemplates(accountId);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete template.',
      });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top-level Workspace Switcher + Account Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-[#E2E8F0] pb-3">
        <div className="inline-flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-xl w-fit">
          <button
            type="button"
            onClick={() => setSectionView('studio')}
            className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
              sectionView === 'studio'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            <LayoutGrid className="w-4 h-4 text-[#059669]" />
            Template Library
          </button>
          <button
            type="button"
            onClick={() => {
              setSectionView('meta');
              setActiveTab('templates');
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
              sectionView === 'meta'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#64748B] hover:text-[#0F172A]'
            }`}
          >
            <ShieldCheck className="w-4 h-4 text-[#065F46]" />
            Verified Templates
            <span className="font-mono text-xs text-[#64748B] tabular-nums">
              {statusCounts.ALL}
            </span>
          </button>
        </div>

        <select
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
          disabled={accounts.length === 0}
          aria-label="Select WhatsApp Business Account"
          className="px-3.5 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/25 focus:border-[#059669] min-w-[240px]"
        >
          {accounts.length === 0 ? (
            <option value="">No WhatsApp accounts connected</option>
          ) : (
            accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.displayPhoneNumber} — {acc.wabaName}
              </option>
            ))
          )}
        </select>
      </div>

      {/* Global Toast / Feedback Banner (visible across both tabs) */}
      {feedback && (
        <div
          className={`flex items-center justify-between gap-3 p-4 rounded-xl border text-sm ${
            feedback.type === 'success'
              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
              : feedback.type === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span className="flex items-start gap-3 min-w-0">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="break-words">{feedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss notification"
            className="p-1 rounded hover:bg-black/5 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {sectionView === 'studio' ? (
        <TemplateStudioView
          accountId={accountId}
          accounts={accounts}
          verifiedTemplates={templates}
          onAccountChange={setAccountId}
          onUseTemplate={(text) => {
            if (onUseStudioTemplate) {
              onUseStudioTemplate(text);
            }
          }}
          onUseApprovedMetaTemplate={onUseTemplateInSender}
          onCustomizeForMeta={openStudioCustomizeInMetaEditor}
          onSubmittedToMeta={handleStudioSubmittedToMeta}
          onOpenMetaTemplates={() => {
            setSectionView('meta');
            setActiveTab('templates');
          }}
        />
      ) : (
        <div className="space-y-6">
          {/* Verified Templates Header */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">
                Verified Templates
              </h1>
              <p className="text-sm text-[#64748B] mt-1">
                Templates submitted to Meta for approval. Only APPROVED templates can be sent via
                Message Sender.
              </p>
            </div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => syncTemplates(accountId)}
                disabled={loading || !accountId}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-50 min-h-[40px]"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                Sync Status from Meta
              </button>
              <button
                type="button"
                onClick={openBlankEditor}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] transition-colors cursor-pointer min-h-[40px]"
              >
                <Plus className="w-4 h-4" />
                Create Template
              </button>
            </div>
          </div>

          {/* Sub-Tabs inside Verified Templates */}
          <div className="inline-flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-xl w-fit">
            <button
              type="button"
              onClick={() => setActiveTab('templates')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
                activeTab === 'templates'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <FileText className="w-4 h-4" />
              Submitted &amp; Live Status
              <span className="font-mono text-xs text-[#64748B]">{statusCounts.ALL}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('library')}
              className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
                activeTab === 'library'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <Sparkles className="w-4 h-4 text-[#059669]" />
              Quick Meta Presets
              <span className="font-mono text-xs text-[#64748B]">{TEMPLATE_PRESETS.length}</span>
            </button>
          </div>

      {error && activeTab === 'templates' && (
        <div className="flex items-start gap-3 p-4 rounded-xl border bg-red-50 border-red-200 text-sm text-red-800">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="break-words">{error}</span>
        </div>
      )}

      {activeTab === 'templates' ? (
        <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          {/* Filter Bar */}
          <div className="px-5 py-4 border-b border-[#E2E8F0] space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search templates by name, text, or category"
                  className="w-full pl-9 pr-3.5 py-2 text-sm border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#059669]/25 focus:border-[#059669]"
                />
              </div>

              <div className="inline-flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg overflow-x-auto">
                {(['ALL', 'APPROVED', 'PENDING', 'REJECTED', 'DRAFT'] as StatusFilter[]).map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                        statusFilter === st
                          ? 'bg-white text-[#0F172A] shadow-xs'
                          : 'text-[#64748B] hover:text-[#0F172A]'
                      }`}
                    >
                      {st === 'ALL'
                        ? 'All'
                        : st === 'APPROVED'
                          ? 'Approved'
                          : st === 'PENDING'
                            ? 'Pending'
                            : st === 'REJECTED'
                              ? 'Rejected'
                              : 'Draft'}{' '}
                      <span className="font-mono text-[#64748B] ml-0.5">{statusCounts[st]}</span>
                    </button>
                  ),
                )}
              </div>
            </div>

            {!isTestNumber && templates.some((t) => t.name === 'hello_world') && (
              <div className="flex items-center justify-between gap-2 text-xs text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg px-3 py-2">
                <span className="flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 shrink-0" />
                  {hasHiddenHelloWorld
                    ? 'Meta only allows hello_world on Public Test Numbers, so it is hidden for this production number.'
                    : 'Showing hello_world (disabled for production numbers — Meta only allows hello_world on Public Test Numbers).'}
                </span>
                <button
                  type="button"
                  onClick={() => setHideTestOnly((v) => !v)}
                  className="font-medium text-[#065F46] hover:underline cursor-pointer whitespace-nowrap"
                >
                  {hideTestOnly ? 'Show anyway' : 'Hide hello_world'}
                </button>
              </div>
            )}
          </div>

          {/* Table */}
          {loading && templates.length === 0 ? (
            <div className="p-6 space-y-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-14 rounded-lg bg-[#F1F5F9] animate-pulse" />
              ))}
            </div>
          ) : filteredTemplates.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <FileText className="w-8 h-8 text-[#94A3B8] mx-auto mb-3" />
              <p className="text-sm font-semibold text-[#0F172A]">
                {accounts.length === 0
                  ? 'No connected WhatsApp account yet'
                  : 'No templates match your filter'}
              </p>
              <p className="text-sm text-[#64748B] max-w-md mx-auto mt-1">
                Start from one of our {TEMPLATE_PRESETS.length} ready-to-use Marketing & Freelancing
                presets, save a draft, or submit directly to Meta for approval.
              </p>
              <button
                type="button"
                onClick={() => setSectionView('studio')}
                className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg hover:bg-[#dcfce7] cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-[#059669]" />
                Browse Template Library
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                    <th className="py-3 px-6 whitespace-nowrap">Template Name</th>
                    <th className="py-3 px-4 whitespace-nowrap">Status</th>
                    <th className="py-3 px-4 whitespace-nowrap">Category & Lang</th>
                    <th className="py-3 px-4">Message Body</th>
                    <th className="py-3 px-6 text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-sm">
                  {filteredTemplates.map((tpl) => {
                    const upperStatus = tpl.status.toUpperCase();
                    const isApproved = upperStatus === 'APPROVED';
                    const isDraft = upperStatus === 'DRAFT';
                    const disabledTestTemplate = Boolean(tpl.isTestOnly && !isTestNumber);
                    return (
                      <tr
                        key={`${tpl.id || tpl.draftId || tpl.name}_${tpl.language}_${tpl.status}`}
                        className={`hover:bg-[#F8FAFC] align-top ${
                          disabledTestTemplate ? 'opacity-65' : ''
                        }`}
                      >
                        <td className="py-3.5 px-6 whitespace-nowrap">
                          <div className="font-mono text-xs font-semibold text-[#0F172A]">
                            {tpl.name}
                          </div>
                          {tpl.variableCount > 0 && (
                            <div className="text-[11px] text-[#64748B] mt-0.5">
                              {tpl.variableCount} variable{tpl.variableCount === 1 ? '' : 's'}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${statusBadgeClass(
                              tpl.status,
                            )}`}
                          >
                            {upperStatus}
                          </span>
                          {tpl.rejectedReason && (
                            <div className="text-[11px] text-red-700 mt-1 max-w-[200px] whitespace-normal break-words">
                              {tpl.rejectedReason}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-[#64748B] whitespace-nowrap">
                          <div className="font-medium text-[#0F172A]">{tpl.category}</div>
                          <div className="font-mono text-[#64748B] mt-0.5">{tpl.language}</div>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-[#64748B] max-w-md">
                          {tpl.headerText && (
                            <div className="font-semibold text-[#0F172A] mb-0.5">
                              {tpl.headerText}
                            </div>
                          )}
                          <div className="whitespace-pre-wrap break-words line-clamp-3">
                            {tpl.bodyText || '—'}
                          </div>
                          {tpl.footerText && (
                            <div className="text-[11px] text-[#64748B] mt-1">{tpl.footerText}</div>
                          )}
                        </td>
                        <td className="py-3.5 px-6 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                            {isApproved ? (
                              <>
                                <button
                                  type="button"
                                  disabled={disabledTestTemplate || !accountId}
                                  title={
                                    disabledTestTemplate
                                      ? 'Meta only allows hello_world on Public Test Numbers'
                                      : 'Open in Message Sender'
                                  }
                                  onClick={() =>
                                    onUseTemplateInSender(tpl.name, tpl.language, accountId)
                                  }
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#059669] rounded-md hover:bg-[#047857] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  Use Template
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openTemplateEditor(tpl)}
                                  title="Edit template (resubmitting sends it back to Meta for re-approval)"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-md hover:bg-[#F8FAFC] cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5 text-[#64748B]" />
                                  Edit
                                </button>
                              </>
                            ) : upperStatus === 'PENDING' || upperStatus === 'IN_APPEAL' ? (
                              <button
                                type="button"
                                disabled
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md cursor-not-allowed"
                              >
                                <Clock className="w-3.5 h-3.5" />
                                Waiting for Meta Approval
                              </button>
                            ) : upperStatus === 'REJECTED' ? (
                              <button
                                type="button"
                                onClick={() => openTemplateEditor(tpl)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                Edit &amp; Resubmit
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openTemplateEditor(tpl)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-md hover:bg-[#F8FAFC] cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5 text-[#64748B]" />
                                {isDraft ? 'Edit & Submit' : 'Edit'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(tpl)}
                              aria-label={`Delete ${tpl.name}`}
                              className="p-1.5 text-[#64748B] hover:text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        /* Template Library Tab */
        <section className="space-y-4">
          <div className="bg-white border border-[#E2E8F0] rounded-xl px-5 py-4 flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={librarySearch}
                onChange={(e) => setLibrarySearch(e.target.value)}
                placeholder="Search presets (e.g., shopify, flash sale, seo, n8n, cart)…"
                className="w-full pl-9 pr-3.5 py-2 text-sm border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#059669]/25 focus:border-[#059669]"
              />
            </div>
            <div className="inline-flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg w-fit">
              {(
                [
                  { id: 'ALL', label: 'All', count: presetCounts.ALL },
                  { id: 'marketing', label: 'Marketing', count: presetCounts.marketing },
                  { id: 'freelancing', label: 'Freelancing', count: presetCounts.freelancing },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setLibraryFilter(tab.id)}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                    libraryFilter === tab.id
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {tab.label} <span className="font-mono text-[#64748B] ml-0.5">{tab.count}</span>
                </button>
              ))}
            </div>
          </div>

          {filteredPresets.length === 0 ? (
            <div className="bg-white border border-[#E2E8F0] rounded-xl px-6 py-14 text-center text-sm text-[#64748B]">
              No presets matched “{librarySearch}”.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredPresets.map((preset) => (
                <article
                  key={preset.id}
                  className="bg-white border border-[#E2E8F0] rounded-xl p-5 flex flex-col justify-between gap-4 hover:border-[#A7F3D0] hover:shadow-xs transition-all"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-[#0F172A] truncate">
                          {preset.title}
                        </h3>
                        <p className="text-[11px] font-mono text-[#64748B] truncate mt-0.5">
                          {preset.name}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-md border text-[10px] font-semibold uppercase tracking-wide ${
                          preset.group === 'marketing'
                            ? 'bg-emerald-50 text-[#065F46] border-[#A7F3D0]'
                            : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                        }`}
                      >
                        {preset.group === 'marketing' ? 'Marketing' : 'Freelancing'}
                      </span>
                    </div>

                    <p className="text-xs text-[#64748B] leading-relaxed">{preset.description}</p>

                    <div className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-3 space-y-1">
                      {preset.headerText && (
                        <div className="text-[12px] font-semibold text-[#0F172A] truncate">
                          {preset.headerText}
                        </div>
                      )}
                      <p className="text-[12px] text-[#3c4a44] line-clamp-3 leading-relaxed">
                        {preset.bodyText}
                      </p>
                      {preset.footerText && (
                        <div className="text-[10.5px] text-[#64748B] truncate pt-0.5">
                          {preset.footerText}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-[#E2E8F0] space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
                      <span className="font-medium text-[#0F172A]">{preset.category}</span>
                      <span className="font-mono">{preset.sampleVars.length} vars</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => openPresetEditor(preset)}
                        className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] cursor-pointer whitespace-nowrap min-h-[34px]"
                      >
                        <Pencil className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                        Customize
                      </button>
                      <button
                        type="button"
                        disabled={submittingPresetId === preset.id}
                        onClick={() => void handleQuickSubmitPreset(preset)}
                        className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-white bg-[#059669] rounded-lg hover:bg-[#047857] cursor-pointer disabled:opacity-65 disabled:cursor-not-allowed whitespace-nowrap min-h-[34px]"
                      >
                        {submittingPresetId === preset.id ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            Submitting…
                          </>
                        ) : (
                          <>
                            <Send className="w-3.5 h-3.5 shrink-0" />
                            Submit
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Split-Screen Editor + Live WhatsApp Preview Modal */}
      <TemplateEditorModal
        open={editorOpen}
        initial={editorInitial}
        accountId={accountId}
        accountLabel={
          selectedAccount
            ? `${selectedAccount.displayPhoneNumber} — ${selectedAccount.wabaName}`
            : undefined
        }
        onClose={() => setEditorOpen(false)}
        onDraftSaved={handleDraftSaved}
        onSubmitted={handleTemplateSubmitted}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={
          deleteTarget?.isLocalDraft && deleteTarget?.status.toUpperCase() === 'DRAFT'
            ? 'Delete saved draft?'
            : 'Delete template from Meta?'
        }
        description={
          deleteTarget
            ? deleteTarget.isLocalDraft && deleteTarget.status.toUpperCase() === 'DRAFT'
              ? `Permanently delete local draft "${deleteTarget.name}" (${deleteTarget.language}).`
              : `Permanently delete "${deleteTarget.name}" (${deleteTarget.language}) from this WhatsApp Business Account in Meta.`
            : ''
        }
        confirmLabel={
          deleteTarget?.isLocalDraft && deleteTarget?.status.toUpperCase() === 'DRAFT'
            ? 'Delete draft'
            : 'Delete template'
        }
        destructive
        busy={deleting}
          onConfirm={handleConfirmDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      </div>
      )}
    </div>
  );
}
