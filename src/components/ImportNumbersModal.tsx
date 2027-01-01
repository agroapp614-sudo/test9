import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Send,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type { ImportedRecipient } from '../types';
import {
  DEFAULT_COUNTRY_CODES,
  processRawRows,
  readSpreadsheetRows,
  type ParsedImportResult,
} from '../lib/importNumbers';
import { api } from '../lib/api';

interface ImportNumbersModalProps {
  open: boolean;
  mode?: 'contacts' | 'sender';
  onClose: () => void;
  onContactsSaved?: (summaryText: string) => void;
  onLoadToSender?: (recipients: ImportedRecipient[], varColumns: string[], fileName: string) => void;
}

export function ImportNumbersModal({
  open,
  mode = 'contacts',
  onClose,
  onContactsSaved,
  onLoadToSender,
}: ImportNumbersModalProps) {
  const [defaultCountryCode, setDefaultCountryCode] = useState('92');
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>> | null>(null);
  const [fileName, setFileName] = useState('');
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<'valid' | 'invalid'>('valid');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const parsed: ParsedImportResult | null = useMemo(() => {
    if (!rawRows) return null;
    try {
      return processRawRows(rawRows, fileName, defaultCountryCode);
    } catch (err) {
      return null;
    }
  }, [rawRows, fileName, defaultCountryCode]);

  if (!open) return null;

  const resetAndClose = () => {
    setRawRows(null);
    setFileName('');
    setError(null);
    setPreviewTab('valid');
    onClose();
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setParsing(true);
    try {
      const rows = await readSpreadsheetRows(file);
      // Validate column detection immediately
      const result = processRawRows(rows, file.name, defaultCountryCode);
      setFileName(file.name);
      setRawRows(rows);
      setPreviewTab(result.valid.length > 0 ? 'valid' : 'invalid');
    } catch (err) {
      setRawRows(null);
      setFileName('');
      setError(err instanceof Error ? err.message : 'Unable to parse the selected file.');
    } finally {
      setParsing(false);
    }
  };

  const handleSaveToContacts = async () => {
    if (!parsed || parsed.valid.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const payload = parsed.valid.map((item) => ({
        name: item.name || item.phone,
        phone: item.phone,
        notes:
          item.vars && Object.keys(item.vars).length > 0
            ? Object.entries(item.vars)
                .map(([k, v]) => `${k}: ${v}`)
                .join(' · ')
                .slice(0, 500)
            : undefined,
      }));
      const res = await api.importContacts(payload);
      onContactsSaved?.(
        `Imported ${res.imported} contact${res.imported === 1 ? '' : 's'}${
          res.skippedDuplicates > 0 ? ` · ${res.skippedDuplicates} duplicates skipped` : ''
        }${res.invalidRows > 0 ? ` · ${res.invalidRows} invalid rows skipped` : ''}.`,
      );
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save contacts.');
    } finally {
      setSaving(false);
    }
  };

  const handleLoadIntoSender = () => {
    if (!parsed || parsed.valid.length === 0 || !onLoadToSender) return;
    onLoadToSender(parsed.valid, parsed.varColumns, parsed.fileName);
    resetAndClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-numbers-title"
    >
      <div className="w-full max-w-2xl bg-white border border-[#E2E8F0] rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-4 h-4 text-[#059669]" />
            </div>
            <div>
              <h2 id="import-numbers-title" className="text-base font-semibold text-[#0F172A]">
                Import Numbers (CSV / Excel)
              </h2>
              <p className="text-xs text-[#64748B]">
                Auto-normalizes phone numbers to E.164 format and removes duplicates.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Close import modal"
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 overflow-y-auto flex-1 space-y-4">
          {error && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-words">{error}</span>
            </div>
          )}

          {/* Upload + Default Country Code */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="sm:col-span-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  void handleFileSelected(f);
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={parsing}
                className="w-full px-4 py-3 border-2 border-dashed border-[#cfd9d2] hover:border-[#059669] rounded-xl bg-[#F8FAFC] hover:bg-[#ECFDF5]/60 transition-colors flex items-center justify-center gap-2.5 text-sm font-medium text-[#0F172A] cursor-pointer disabled:opacity-60"
              >
                {parsing ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#059669]" />
                ) : (
                  <Upload className="w-4 h-4 text-[#059669]" />
                )}
                <span className="truncate">
                  {parsing
                    ? 'Parsing spreadsheet…'
                    : fileName
                      ? `Change file (${fileName})`
                      : 'Choose .csv or .xlsx file'}
                </span>
              </button>
            </div>

            <div>
              <label
                htmlFor="import-country-code"
                className="block text-xs font-medium text-[#64748B] mb-1"
              >
                Default local prefix (0…)
              </label>
              <select
                id="import-country-code"
                value={defaultCountryCode}
                onChange={(e) => setDefaultCountryCode(e.target.value)}
                className="w-full px-3 py-2.5 text-xs bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/25 focus:border-[#059669]"
              >
                {DEFAULT_COUNTRY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <p className="text-xs text-[#64748B] leading-relaxed">
            Required column: <span className="font-mono text-[#0F172A]">phone</span> (also accepts{' '}
            <span className="font-mono">mobile</span>, <span className="font-mono">whatsapp</span>,{' '}
            <span className="font-mono">number</span>). Optional:{' '}
            <span className="font-mono text-[#0F172A]">name</span>,{' '}
            <span className="font-mono">var1</span>, <span className="font-mono">var2</span>, etc.
            Local Pakistani numbers like <span className="font-mono">03001234567</span> convert
            automatically to <span className="font-mono">+923001234567</span>.
          </p>

          {/* Live Preview */}
          {parsed && (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  { label: 'Total Rows', value: parsed.totalRows, tone: 'text-[#0F172A]' },
                  { label: 'Valid Numbers', value: parsed.valid.length, tone: 'text-[#059669]' },
                  { label: 'Duplicates Removed', value: parsed.duplicateCount, tone: 'text-amber-700' },
                  { label: 'Invalid Rows', value: parsed.invalid.length, tone: 'text-red-700' },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]"
                  >
                    <div className="text-[11px] text-[#64748B]">{stat.label}</div>
                    <div className={`text-xl font-semibold font-mono tabular-nums mt-0.5 ${stat.tone}`}>
                      {stat.value}
                    </div>
                  </div>
                ))}
              </div>

              {parsed.varColumns.length > 0 && (
                <div className="text-xs text-[#64748B] bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg px-3 py-2 flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                  <span>
                    Extra variable columns detected:{' '}
                    <span className="font-mono font-medium text-[#065F46]">
                      {parsed.varColumns.join(', ')}
                    </span>
                  </span>
                </div>
              )}

              {/* Preview Tabs */}
              <div className="border border-[#E2E8F0] rounded-xl overflow-hidden">
                <div className="px-3 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewTab('valid')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      previewTab === 'valid'
                        ? 'bg-white text-[#0F172A] border border-[#E2E8F0]'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    Valid ({parsed.valid.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewTab('invalid')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      previewTab === 'invalid'
                        ? 'bg-white text-red-700 border border-[#E2E8F0]'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    Invalid ({parsed.invalid.length})
                  </button>
                </div>

                <div className="max-h-56 overflow-y-auto crm-scroll">
                  {previewTab === 'valid' ? (
                    parsed.valid.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[#64748B]">
                        No valid E.164 phone numbers found in this file.
                      </div>
                    ) : (
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-[#fafcfb] text-[#64748B] border-b border-[#E2E8F0] sticky top-0">
                          <tr>
                            <th className="py-2 px-3 font-medium">Phone (E.164)</th>
                            <th className="py-2 px-3 font-medium">Name</th>
                            {parsed.varColumns.slice(0, 3).map((col) => (
                              <th key={col} className="py-2 px-3 font-medium font-mono">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0]">
                          {parsed.valid.slice(0, 50).map((row) => (
                            <tr key={row.phone}>
                              <td className="py-2 px-3 font-mono text-[#0F172A] tabular-nums">
                                {row.phone}
                              </td>
                              <td className="py-2 px-3 text-[#64748B]">{row.name || '—'}</td>
                              {parsed.varColumns.slice(0, 3).map((col) => (
                                <td key={col} className="py-2 px-3 text-[#64748B]">
                                  {row.vars?.[col] || '—'}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )
                  ) : parsed.invalid.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#64748B]">
                      All rows passed E.164 validation.
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-[#fafcfb] text-[#64748B] border-b border-[#E2E8F0] sticky top-0">
                        <tr>
                          <th className="py-2 px-3 font-medium w-14">Row</th>
                          <th className="py-2 px-3 font-medium">Raw Value</th>
                          <th className="py-2 px-3 font-medium">Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {parsed.invalid.slice(0, 50).map((row) => (
                          <tr key={`${row.rowNumber}_${row.rawPhone}`}>
                            <td className="py-2 px-3 font-mono text-[#64748B]">{row.rowNumber}</td>
                            <td className="py-2 px-3 font-mono text-[#0F172A]">{row.rawPhone}</td>
                            <td className="py-2 px-3 text-red-700">{row.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
                {((previewTab === 'valid' && parsed.valid.length > 50) ||
                  (previewTab === 'invalid' && parsed.invalid.length > 50)) && (
                  <div className="px-3 py-1.5 bg-[#F8FAFC] border-t border-[#E2E8F0] text-[11px] text-[#64748B]">
                    Showing first 50 rows in preview. All valid rows will be imported/loaded.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#E2E8F0] bg-[#F8FAFC] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={resetAndClose}
            disabled={saving}
            className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] cursor-pointer min-h-[40px]"
          >
            Cancel
          </button>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            {mode !== 'sender' && onLoadToSender && (
              <button
                type="button"
                onClick={handleLoadIntoSender}
                disabled={!parsed || parsed.valid.length === 0 || saving}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg hover:bg-[#D1FAE5] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed min-h-[40px]"
              >
                <Send className="w-4 h-4" />
                Load into Sender ({parsed?.valid.length || 0})
              </button>
            )}
            <button
              type="button"
              onClick={handleSaveToContacts}
              disabled={!parsed || parsed.valid.length === 0 || saving}
              className={`inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed min-h-[40px] ${
                mode === 'sender'
                  ? 'text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F8FAFC]'
                  : 'text-white bg-[#059669] hover:bg-[#047857]'
              }`}
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
              Save to Contacts ({parsed?.valid.length || 0})
            </button>
            {mode === 'sender' && onLoadToSender && (
              <button
                type="button"
                onClick={handleLoadIntoSender}
                disabled={!parsed || parsed.valid.length === 0 || saving}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed min-h-[40px]"
              >
                <Send className="w-4 h-4" />
                Load into Sender ({parsed?.valid.length || 0})
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
