import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api, buildManualWebhookCallbackUrl } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { updateUserWhatsAppConfigStatus } from '../lib/userFirestore';

export interface WebhookSetupData {
  accountId: string;
  callbackUrl: string;
  callbackUrlWarning?: string;
  verifyToken: string;
  displayPhoneNumber?: string;
  inboxName?: string;
}

interface ManualWhatsAppWizardModalProps {
  open: boolean;
  graphApiVersion?: string;
  initialWebhookSetup?: WebhookSetupData | null;
  onClose: () => void;
  onAccountChanged: (feedback?: { type: 'success' | 'warning' | 'error'; text: string }) => void;
}

export function ManualWhatsAppWizardModal({
  open,
  graphApiVersion = 'v22.0',
  initialWebhookSetup,
  onClose,
  onAccountChanged,
}: ManualWhatsAppWizardModalProps) {
  const { user, saveWhatsAppConfig } = useAuth();
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 2 form fields (kept strictly in component memory, never browser storage)
  const [inboxName, setInboxName] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [metaAppId, setMetaAppId] = useState('');
  const [metaAppSecret, setMetaAppSecret] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Step 3 webhook setup fields
  const [webhookSetup, setWebhookSetup] = useState<WebhookSetupData | null>(null);
  const [copiedField, setCopiedField] = useState<'url' | 'token' | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyFeedback, setVerifyFeedback] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setVerifyFeedback(null);
    setCopiedField(null);
    setShowToken(false);
    setShowSecret(false);

    if (initialWebhookSetup) {
      setWebhookSetup(initialWebhookSetup);
      setStep(3);
    } else {
      setWebhookSetup(null);
      setInboxName('');
      setPhoneNumberId('');
      setWabaId('');
      setAccessToken('');
      setMetaAppId('');
      setMetaAppSecret('');
      setStep(1);
    }
  }, [open, initialWebhookSetup]);

  if (!open) return null;

  const clearSecretsAndClose = () => {
    setAccessToken('');
    setMetaAppSecret('');
    setShowToken(false);
    setShowSecret(false);
    onClose();
  };

  const handleCopy = async (value: string, field: 'url' | 'token') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2000);
    } catch {
      // Clipboard API may be restricted in some preview frames
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanPhoneId = phoneNumberId.trim();
    const cleanWabaId = wabaId.trim();
    const cleanToken = accessToken.trim();
    const cleanAppId = metaAppId.trim();
    const cleanSecret = metaAppSecret.trim();

    if (!/^[0-9]+$/.test(cleanPhoneId)) {
      setFormError('Phone Number ID is required and must contain digits only.');
      return;
    }
    if (!/^[0-9]+$/.test(cleanWabaId)) {
      setFormError('Business Account ID (WABA ID) is required and must contain digits only.');
      return;
    }
    if (!cleanToken) {
      setFormError('Meta Access Token is required.');
      return;
    }
    if (cleanAppId && !/^[0-9]+$/.test(cleanAppId)) {
      setFormError('Meta App ID must contain digits only when provided.');
      return;
    }
    if (!cleanSecret) {
      setFormError('Meta App Secret is required.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await api.connectManualWhatsApp({
        inboxName: inboxName.trim() || undefined,
        phoneNumberId: cleanPhoneId,
        wabaId: cleanWabaId,
        accessToken: cleanToken,
        metaAppId: cleanAppId || undefined,
        metaAppSecret: cleanSecret,
      });

      const resolvedCallbackUrl = buildManualWebhookCallbackUrl(result.callbackUrl);

      // Save per-user WhatsApp connection credentials in Firestore under users/{uid}/whatsappConfig/default.
      // Production secrets should also be protected by Firestore Security Rules (request.auth.uid == uid)
      // and backend proxy routes. Never persist credentials in localStorage, sessionStorage, or cookies.
      if (user) {
        await saveWhatsAppConfig({
          accessToken: cleanToken,
          phoneNumberId: cleanPhoneId,
          wabaId: cleanWabaId,
          verifyToken: result.verifyToken,
          graphApiVersion,
          inboxName:
            inboxName.trim() ||
            result.account?.inboxName ||
            result.account?.wabaName ||
            result.inboxName ||
            result.verifiedName,
          displayPhoneNumber: result.account?.displayPhoneNumber || result.displayPhoneNumber,
          verifiedName: result.account?.verifiedName || result.verifiedName,
          metaAppId: cleanAppId || undefined,
          accountId: result.accountId,
          status: result.status || result.account?.status || 'webhook_pending',
          webhookStatus: result.account?.webhookStatus || 'pending',
          callbackUrl: resolvedCallbackUrl,
        }).catch((saveErr) => {
          console.error('Failed to save per-user WhatsApp config to Firestore:', saveErr);
        });
      }

      // Immediately clear sensitive credentials from React state once saved.
      setAccessToken('');
      setMetaAppSecret('');
      setShowToken(false);
      setShowSecret(false);

      setWebhookSetup({
        accountId: result.accountId,
        callbackUrl: resolvedCallbackUrl,
        callbackUrlWarning: result.callbackUrlWarning,
        verifyToken: result.verifyToken,
        displayPhoneNumber: result.account?.displayPhoneNumber || result.displayPhoneNumber,
        inboxName:
          result.account?.inboxName ||
          result.account?.wabaName ||
          result.inboxName ||
          result.verifiedName,
      });
      setStep(3);
      onAccountChanged();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Failed to validate credentials against Meta Graph API.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSkipForNow = () => {
    const label = webhookSetup?.displayPhoneNumber || 'Account';
    onAccountChanged({
      type: 'warning',
      text: `${label} saved with status "Webhook Setup Pending". Complete webhook verification anytime from the account row.`,
    });
    clearSecretsAndClose();
  };

  const handleVerifyWebhook = async () => {
    if (!webhookSetup) return;
    setVerifyFeedback(null);
    setVerifying(true);
    try {
      const result = await api.verifyManualWebhook(webhookSetup.accountId);
      if (result.ok) {
        if (user && webhookSetup.accountId) {
          void updateUserWhatsAppConfigStatus(user.uid, 'connected', 'verified').catch(
            () => undefined,
          );
        }
        onAccountChanged({
          type: 'success',
          text:
            result.message ||
            `Webhook verified and ${webhookSetup.displayPhoneNumber || 'WhatsApp account'} is now Connected.`,
        });
        clearSecretsAndClose();
        return;
      }

      if (result.error) {
        setVerifyFeedback({ type: 'error', text: result.error });
      } else {
        setVerifyFeedback({
          type: 'warning',
          text:
            result.message ||
            'Webhook is not yet verified in Meta. Add the Callback URL and Verify Token inside Meta Developer Dashboard and click Verify and Save, then retry.',
        });
      }
      onAccountChanged();
    } catch (err) {
      setVerifyFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to verify webhook with Meta.',
      });
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-wa-wizard-title"
    >
      <div className="w-full max-w-lg bg-white border border-[#E2E8F0] rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* Top bar */}
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono font-medium text-[#059669] bg-[#ECFDF5] border border-[#A7F3D0] px-2 py-0.5 rounded-md tabular-nums">
              Step {step} of 3
            </span>
            <span className="text-xs font-medium text-[#64748B]">
              {step === 1
                ? 'Connection Method'
                : step === 2
                  ? 'Meta API Credentials'
                  : 'Webhook Setup'}
            </span>
          </div>
          <button
            type="button"
            onClick={clearSecretsAndClose}
            aria-label="Close wizard"
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 overflow-y-auto flex-1">
          {step === 1 && (
            <div className="space-y-4">
              <div className="w-11 h-11 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center">
                <KeyRound className="w-5 h-5 text-[#059669]" />
              </div>
              <div>
                <h2
                  id="manual-wa-wizard-title"
                  className="text-lg font-semibold text-[#0F172A]"
                >
                  Connect Manually via API Credentials
                </h2>
                <p className="text-sm text-[#64748B] mt-1 leading-relaxed">
                  Connect an official Meta WhatsApp Cloud API phone number using credentials from
                  your Meta Developer Dashboard. Your credentials are verified live against Meta
                  Graph API and encrypted strictly on the server.
                </p>
              </div>

              <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-4 space-y-2 text-xs text-[#64748B]">
                <div className="font-medium text-[#0F172A]">What you will need from Meta:</div>
                <ul className="space-y-1.5 list-disc pl-4">
                  <li>
                    <span className="font-medium text-[#0F172A]">Phone Number ID</span> &amp;{' '}
                    <span className="font-medium text-[#0F172A]">
                      Business Account ID (WABA ID)
                    </span>{' '}
                    (from WhatsApp → API Setup)
                  </li>
                  <li>
                    <span className="font-medium text-[#0F172A]">Meta Access Token</span> (with{' '}
                    <span className="font-mono">whatsapp_business_management</span> and{' '}
                    <span className="font-mono">whatsapp_business_messaging</span>)
                  </li>
                  <li>
                    <span className="font-medium text-[#0F172A]">Meta App Secret</span> (from App
                    Settings → Basic, used to verify incoming webhooks)
                  </li>
                </ul>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={clearSecretsAndClose}
                  className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] transition-colors cursor-pointer min-h-[40px]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] transition-colors cursor-pointer min-h-[40px]"
                >
                  Continue
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <form onSubmit={handleCreateChannel} className="space-y-4">
              <div>
                <h2
                  id="manual-wa-wizard-title"
                  className="text-lg font-semibold text-[#0F172A]"
                >
                  Enter Meta Credentials
                </h2>
                <p className="text-sm text-[#64748B] mt-1">
                  We validate these directly with Meta Graph API before creating your WhatsApp
                  channel.
                </p>
              </div>

              {formError && (
                <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="break-words">{formError}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="manual-inbox-name"
                  className="block text-xs font-medium text-[#0F172A] mb-1"
                >
                  Inbox Name <span className="text-[#64748B] font-normal">(Optional)</span>
                </label>
                <input
                  id="manual-inbox-name"
                  type="text"
                  value={inboxName}
                  onChange={(e) => setInboxName(e.target.value)}
                  placeholder="Sales Inbox or EM - 1"
                  maxLength={120}
                  className="w-full px-3.5 py-2 text-sm text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/25 focus:border-[#059669]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="manual-phone-id"
                    className="block text-xs font-medium text-[#0F172A] mb-1"
                  >
                    Phone Number ID <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="manual-phone-id"
                    type="text"
                    inputMode="numeric"
                    value={phoneNumberId}
                    onChange={(e) => setPhoneNumberId(e.target.value.replace(/\s/g, ''))}
                    placeholder="e.g. 123456789012345"
                    required
                    className="w-full px-3.5 py-2 text-sm font-mono text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/25 focus:border-[#059669]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="manual-waba-id"
                    className="block text-xs font-medium text-[#0F172A] mb-1"
                  >
                    Business Account ID (WABA ID) <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="manual-waba-id"
                    type="text"
                    inputMode="numeric"
                    value={wabaId}
                    onChange={(e) => setWabaId(e.target.value.replace(/\s/g, ''))}
                    placeholder="e.g. 987654321098765"
                    required
                    className="w-full px-3.5 py-2 text-sm font-mono text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/25 focus:border-[#059669]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="manual-access-token"
                  className="block text-xs font-medium text-[#0F172A] mb-1"
                >
                  Meta Access Token <span className="text-red-600">*</span>
                </label>
                <div className="relative">
                  <input
                    id="manual-access-token"
                    type={showToken ? 'text' : 'password'}
                    autoComplete="off"
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    placeholder="EAAG..."
                    required
                    className="w-full pl-3.5 pr-10 py-2 text-sm font-mono text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/25 focus:border-[#059669]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    aria-label={showToken ? 'Hide access token' : 'Show access token'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  >
                    {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="manual-app-id"
                    className="block text-xs font-medium text-[#0F172A] mb-1"
                  >
                    Meta App ID <span className="text-[#64748B] font-normal">(Optional)</span>
                  </label>
                  <input
                    id="manual-app-id"
                    type="text"
                    inputMode="numeric"
                    value={metaAppId}
                    onChange={(e) => setMetaAppId(e.target.value.replace(/\s/g, ''))}
                    placeholder="e.g. 2413889632479067"
                    className="w-full px-3.5 py-2 text-sm font-mono text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/25 focus:border-[#059669]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="manual-app-secret"
                    className="block text-xs font-medium text-[#0F172A] mb-1"
                  >
                    Meta App Secret <span className="text-red-600">*</span>
                  </label>
                  <div className="relative">
                    <input
                      id="manual-app-secret"
                      type={showSecret ? 'text' : 'password'}
                      autoComplete="off"
                      value={metaAppSecret}
                      onChange={(e) => setMetaAppSecret(e.target.value)}
                      placeholder="App Secret"
                      required
                      className="w-full pl-3.5 pr-10 py-2 text-sm font-mono text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/25 focus:border-[#059669]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((v) => !v)}
                      aria-label={showSecret ? 'Hide app secret' : 'Show app secret'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                    >
                      {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-[#64748B] leading-relaxed rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] px-3 py-2">
                Credentials are saved to your private Firestore profile (protected by owner-only
                security rules) and never stored in browser storage or cookies. For production,
                keep long-lived Meta secrets routed through your backend proxy.
              </p>

              <div className="pt-2 flex items-center justify-between gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setFormError(null);
                    setStep(1);
                  }}
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-60 min-h-[40px]"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] transition-colors cursor-pointer disabled:opacity-70 min-h-[40px]"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {submitting ? 'Validating with Meta…' : 'Create WhatsApp Channel'}
                </button>
              </div>
            </form>
          )}

          {step === 3 && webhookSetup && (
            <div className="space-y-4">
              <div className="text-center">
                <div className="w-12 h-12 rounded-2xl bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center mx-auto mb-3">
                  <ShieldCheck className="w-6 h-6 text-[#059669]" />
                </div>
                <h2
                  id="manual-wa-wizard-title"
                  className="text-lg font-semibold text-[#0F172A]"
                >
                  Complete webhook setup
                </h2>
                <p className="text-sm text-[#64748B] mt-1 max-w-sm mx-auto leading-relaxed">
                  Add these credentials inside Meta. You can verify them now or skip this step and
                  complete it later.
                </p>
              </div>

              {verifyFeedback && (
                <div
                  className={`flex items-start gap-2.5 p-3 rounded-lg border text-xs ${
                    verifyFeedback.type === 'success'
                      ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                      : verifyFeedback.type === 'warning'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {verifyFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span className="break-words">{verifyFeedback.text}</span>
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="webhook-callback-url"
                    className="block text-xs font-medium text-[#0F172A] mb-1"
                  >
                    Callback / Webhook URL
                  </label>
                  {(() => {
                    const effectiveCallbackUrl = buildManualWebhookCallbackUrl(
                      webhookSetup.callbackUrl,
                    );
                    const isFullHttpUrl = /^https?:\/\//i.test(effectiveCallbackUrl);
                    const lowerUrl = effectiveCallbackUrl.toLowerCase();
                    const isLocalOrPreview =
                      !isFullHttpUrl ||
                      lowerUrl.includes('ais-dev-') ||
                      lowerUrl.includes('localhost') ||
                      lowerUrl.includes('127.0.0.1') ||
                      lowerUrl.includes('0.0.0.0') ||
                      lowerUrl.includes('[::1]');
                    const warningText = isLocalOrPreview
                      ? webhookSetup.callbackUrlWarning ||
                        'PUBLIC_URL is not configured. Deploy on a public HTTPS URL or set PUBLIC_URL (without trailing slash) so Meta can verify your webhook.'
                      : null;

                    return (
                      <>
                        <div className="flex items-center gap-2">
                          <input
                            id="webhook-callback-url"
                            type="text"
                            readOnly
                            value={isFullHttpUrl ? effectiveCallbackUrl : ''}
                            placeholder="Set PUBLIC_URL to generate a public HTTPS webhook URL"
                            className="flex-1 px-3 py-2 text-xs font-mono text-[#0F172A] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:outline-none placeholder:text-[#64748B]"
                          />
                          <button
                            type="button"
                            disabled={!isFullHttpUrl}
                            onClick={() => handleCopy(effectiveCallbackUrl, 'url')}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] transition-colors cursor-pointer shrink-0 min-h-[34px] disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {copiedField === 'url' ? (
                              <Check className="w-3.5 h-3.5 text-[#059669]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedField === 'url' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        {warningText && (
                          <div className="mt-2 flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{warningText}</span>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>

                <div>
                  <label
                    htmlFor="webhook-verify-token"
                    className="block text-xs font-medium text-[#0F172A] mb-1"
                  >
                    Verify Token
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="webhook-verify-token"
                      type="text"
                      readOnly
                      value={webhookSetup.verifyToken}
                      className="flex-1 px-3 py-2 text-xs font-mono text-[#0F172A] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopy(webhookSetup.verifyToken, 'token')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] transition-colors cursor-pointer shrink-0 min-h-[34px]"
                    >
                      {copiedField === 'token' ? (
                        <Check className="w-3.5 h-3.5 text-[#059669]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedField === 'token' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3.5 text-xs text-[#64748B] leading-relaxed">
                Open Meta Developer Dashboard, select your app, then go to{' '}
                <span className="font-medium text-[#0F172A]">
                  WhatsApp &gt; Configuration &gt; Webhook
                </span>{' '}
                and add these credentials. Subscribe to the{' '}
                <span className="font-mono text-[#0F172A]">messages</span> field.
              </div>

              <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <button
                  type="button"
                  onClick={handleSkipForNow}
                  disabled={verifying}
                  className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-60 min-h-[40px]"
                >
                  Skip for now
                </button>
                <button
                  type="button"
                  onClick={handleVerifyWebhook}
                  disabled={verifying}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] transition-colors cursor-pointer disabled:opacity-70 min-h-[40px]"
                >
                  {verifying && <Loader2 className="w-4 h-4 animate-spin" />}
                  {verifying ? 'Verifying…' : 'Verify Webhook'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
