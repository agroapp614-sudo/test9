import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  KeyRound,
  MoreHorizontal,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
import type {
  AccountStatus,
  ConfigStatus,
  EmbeddedSignupStartResponse,
  OnboardingMode,
  WhatsAppAccount,
} from '../types';
import { api, buildManualWebhookCallbackUrl, FN_VERIFY_WEBHOOK } from '../lib/api';
import { formatDateTime, statusLabel } from '../lib/format';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  ManualWhatsAppWizardModal,
  type WebhookSetupData,
} from '../components/ManualWhatsAppWizardModal';
import { useAuth } from '../context/AuthContext';

interface WhatsAppAccountsPageProps {
  accounts: WhatsAppAccount[];
  config: ConfigStatus | null;
  loading: boolean;
  onRefresh: () => void;
}

interface FacebookSdkInstance {
  init: (opts: {
    appId: string;
    autoLogAppEvents: boolean;
    status: boolean;
    cookie: boolean;
    xfbml: boolean;
    version: string;
  }) => void;
  login: (
    callback: (response: { authResponse?: { code?: string } }) => void,
    options: Record<string, unknown>,
  ) => void;
}

declare global {
  interface Window {
    FB?: FacebookSdkInstance;
    fbAsyncInit?: () => void;
  }
}

let initializedSdkKey: string | null = null;
let pendingSdkPromise: Promise<FacebookSdkInstance> | null = null;

function initMetaSdkOnce(fb: FacebookSdkInstance, appId: string, version: string): void {
  const key = `${appId}:${version}`;
  if (initializedSdkKey === key) return;
  fb.init({
    appId,
    autoLogAppEvents: false,
    status: false,
    cookie: false,
    xfbml: false,
    version,
  });
  initializedSdkKey = key;
}

function loadMetaSdk(appId: string, version: string): Promise<FacebookSdkInstance> {
  if (window.FB) {
    initMetaSdkOnce(window.FB, appId, version);
    return Promise.resolve(window.FB);
  }
  if (pendingSdkPromise) {
    return pendingSdkPromise;
  }

  pendingSdkPromise = new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        pendingSdkPromise = null;
        reject(new Error('Timed out loading the Facebook sign-in dialog. Please check your connection and try again.'));
      }
    }, 12000);

    const finishResolve = (fb: FacebookSdkInstance) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      initMetaSdkOnce(fb, appId, version);
      resolve(fb);
    };

    const finishReject = (message: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      pendingSdkPromise = null;
      reject(new Error(message));
    };

    const existing = document.getElementById('facebook-jssdk');
    if (existing) {
      existing.remove();
    }

    window.fbAsyncInit = () => {
      if (window.FB) {
        finishResolve(window.FB);
      } else {
        finishReject('Unable to initialize Facebook sign-in. Please retry.');
      }
    };

    const script = document.createElement('script');
    script.id = 'facebook-jssdk';
    script.async = true;
    script.defer = true;
    script.crossOrigin = 'anonymous';
    script.src = 'https://connect.facebook.net/en_US/sdk.js';
    script.onerror = () =>
      finishReject('Could not load Facebook sign-in. Check if an ad blocker is blocking connect.facebook.net.');
    document.body.appendChild(script);
  });

  return pendingSdkPromise;
}

function clientStatusBadge(status: AccountStatus): { label: string; className: string } {
  switch (status) {
    case 'connected':
      return {
        label: 'Connected',
        className: 'bg-[#ECFDF5] text-[#059669] border-emerald-200',
      };
    case 'authorizing':
      return {
        label: 'Connecting…',
        className: 'bg-sky-50 text-sky-700 border-sky-200',
      };
    case 'waiting_verification':
    case 'registration_pending':
    case 'webhook_pending':
    case 'configuration_required':
      return {
        label: 'Setup pending',
        className: 'bg-amber-50 text-amber-800 border-amber-200',
      };
    case 'failed':
      return {
        label: 'Needs attention',
        className: 'bg-red-50 text-red-700 border-red-200',
      };
    default:
      return {
        label: 'Disconnected',
        className: 'bg-slate-100 text-[#64748B] border-[#E2E8F0]',
      };
  }
}

export function WhatsAppAccountsPage({
  accounts,
  config,
  loading,
  onRefresh,
}: WhatsAppAccountsPageProps) {
  const { whatsappConfig, clearWhatsAppConfig } = useAuth();
  const [onboardingMode, setOnboardingMode] = useState<OnboardingMode>('coexistence');
  const [authorizing, setAuthorizing] = useState(false);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<WhatsAppAccount | null>(null);
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [registerTarget, setRegisterTarget] = useState<WhatsAppAccount | null>(null);
  const [pinValue, setPinValue] = useState('');
  const [registerBusy, setRegisterBusy] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [manualWizardOpen, setManualWizardOpen] = useState(false);
  const [resumeWebhookSetup, setResumeWebhookSetup] = useState<WebhookSetupData | null>(null);

  const sessionDataRef = useRef<{
    wabaId?: string;
    phoneNumberId?: string;
    businessPortfolioId?: string;
    isOnBizAppEvent?: boolean;
  } | null>(null);

  const preparedStartRef = useRef<EmbeddedSignupStartResponse | null>(null);

  useEffect(() => {
    const closeMenu = () => setOpenMenuId(null);
    if (!openMenuId) return;
    window.addEventListener('click', closeMenu);
    return () => window.removeEventListener('click', closeMenu);
  }, [openMenuId]);

  useEffect(() => {
    if (!config?.embeddedSignupReady || !config.metaAppId) return;
    let cancelled = false;

    void loadMetaSdk(config.metaAppId, config.graphApiVersion).catch(() => undefined);

    preparedStartRef.current = null;
    void api
      .startEmbeddedSignup(onboardingMode)
      .then((res) => {
        if (!cancelled) {
          preparedStartRef.current = res;
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [config?.embeddedSignupReady, config?.metaAppId, config?.graphApiVersion, onboardingMode]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const isFacebookOrigin =
        event.origin === 'https://facebook.com' ||
        (event.origin.startsWith('https://') && event.origin.endsWith('.facebook.com'));
      if (!isFacebookOrigin) return;

      try {
        const payload =
          typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (!payload || payload.type !== 'WA_EMBEDDED_SIGNUP') return;

        if (
          payload.event === 'FINISH' ||
          payload.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' ||
          payload.event === 'FINISH_ONLY_WABA'
        ) {
          const data = payload.data || {};
          const wabaId =
            typeof data.waba_id === 'string'
              ? data.waba_id
              : Array.isArray(data.messaging_account_ids) &&
                  typeof data.messaging_account_ids[0] === 'string'
                ? data.messaging_account_ids[0]
                : undefined;
          const phoneNumberId =
            typeof data.phone_number_id === 'string' ? data.phone_number_id : undefined;
          const businessPortfolioId =
            typeof data.business_id === 'string' ? data.business_id : undefined;

          sessionDataRef.current = {
            wabaId,
            phoneNumberId,
            businessPortfolioId,
            isOnBizAppEvent: payload.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
          };
        } else if (payload.event === 'CANCEL') {
          setAuthorizing(false);
          setFeedback({
            type: 'warning',
            text: 'Sign-in was cancelled before finishing. No business number was connected.',
          });
        } else if (payload.event === 'ERROR') {
          const message =
            typeof payload.data?.error_message === 'string'
              ? payload.data.error_message
              : 'Could not complete WhatsApp sign-in.';
          setAuthorizing(false);
          setFeedback({ type: 'error', text: message });
        }
      } catch {
        // Ignore unrelated postMessage payloads.
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const refreshPreparedStart = (mode: OnboardingMode) => {
    preparedStartRef.current = null;
    if (!config?.embeddedSignupReady) return;
    void api
      .startEmbeddedSignup(mode)
      .then((res) => {
        preparedStartRef.current = res;
      })
      .catch(() => undefined);
  };

  const launchPopup = (fb: FacebookSdkInstance, start: EmbeddedSignupStartResponse) => {
    fb.login(
      (response) => {
        const code = response?.authResponse?.code;
        if (!code) {
          setAuthorizing(false);
          refreshPreparedStart(start.onboardingMode);
          setFeedback({
            type: 'warning',
            text: 'The sign-in window was closed before completion. No channel was connected.',
          });
          return;
        }

        void (async () => {
          if (!sessionDataRef.current) {
            await new Promise((resolve) => setTimeout(resolve, 900));
          }

          const session = sessionDataRef.current || {};
          try {
            const result = await api.exchangeEmbeddedSignup({
              state: start.state,
              code,
              wabaId: session.wabaId,
              phoneNumberId: session.phoneNumberId,
              businessPortfolioId: session.businessPortfolioId,
              onboardingMode: start.onboardingMode,
              isOnBizAppEvent: session.isOnBizAppEvent,
            });
            setAuthorizing(false);
            setConnectModalOpen(false);
            if (result.account.status === 'connected') {
              setFeedback({
                type: 'success',
                text: `Connected ${result.account.displayPhoneNumber}.`,
              });
            } else {
              setFeedback({
                type: 'warning',
                text:
                  result.warning ||
                  `Channel saved (${statusLabel(result.account.status)}). Open Manage to finish setup.`,
              });
            }
            onRefresh();
          } catch (err) {
            setAuthorizing(false);
            setFeedback({
              type: 'error',
              text:
                err instanceof Error
                  ? err.message
                  : 'Unable to finish connecting this WhatsApp number.',
            });
          } finally {
            refreshPreparedStart(start.onboardingMode);
          }
        })();
      },
      {
        config_id: start.configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: start.extras,
      },
    );
  };

  const handleConnectWithFacebook = () => {
    setFeedback(null);

    if (!config?.embeddedSignupReady || !config.metaAppId) {
      setConnectModalOpen(false);
      setFeedback({
        type: 'warning',
        text: 'One-click Facebook sign-in is not yet enabled on this workspace. Ask your administrator to configure it in Settings → Advanced, or use API Credentials.',
      });
      return;
    }

    sessionDataRef.current = null;
    setAuthorizing(true);

    const readyStart = preparedStartRef.current;
    if (window.FB && readyStart && readyStart.onboardingMode === onboardingMode) {
      preparedStartRef.current = null;
      initMetaSdkOnce(window.FB, readyStart.appId, readyStart.graphApiVersion);
      launchPopup(window.FB, readyStart);
      return;
    }

    void (async () => {
      try {
        const start =
          readyStart && readyStart.onboardingMode === onboardingMode
            ? readyStart
            : await api.startEmbeddedSignup(onboardingMode);
        preparedStartRef.current = null;
        const fb = await loadMetaSdk(start.appId, start.graphApiVersion);
        launchPopup(fb, start);
      } catch (err) {
        setAuthorizing(false);
        refreshPreparedStart(onboardingMode);
        setFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'Unable to start Facebook sign-in.',
        });
      }
    })();
  };

  const handleConfirmDisconnect = async () => {
    if (!disconnectTarget) return;
    setDisconnectBusy(true);
    try {
      await api.disconnectChannel(disconnectTarget.id);
      if (
        whatsappConfig &&
        (whatsappConfig.accountId === disconnectTarget.id ||
          whatsappConfig.phoneNumberId === disconnectTarget.phoneNumberId)
      ) {
        await clearWhatsAppConfig().catch(() => undefined);
      }
      setFeedback({
        type: 'success',
        text: `Disconnected ${disconnectTarget.displayPhoneNumber}.`,
      });
      setDisconnectTarget(null);
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to disconnect channel.',
      });
    } finally {
      setDisconnectBusy(false);
    }
  };

  const handleRegisterPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!registerTarget) return;
    if (!/^[0-9]{6}$/.test(pinValue.trim())) {
      setFeedback({ type: 'error', text: 'Enter a valid 6-digit verification PIN.' });
      return;
    }
    setRegisterBusy(true);
    try {
      const result = await api.registerAccount(registerTarget.id, pinValue.trim());
      setFeedback({
        type: result.account.status === 'connected' ? 'success' : 'warning',
        text:
          result.warning ||
          `Updated registration for ${result.account.displayPhoneNumber}.`,
      });
      setRegisterTarget(null);
      setPinValue('');
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'PIN registration failed.',
      });
    } finally {
      setRegisterBusy(false);
    }
  };

  const handleRetryWebhook = async (account: WhatsAppAccount) => {
    setActionBusyId(account.id);
    setFeedback(null);
    try {
      const res = await api.subscribeAccountWebhook(account.id);
      setFeedback({
        type: res.account.status === 'connected' ? 'success' : 'warning',
        text:
          res.warning ||
          (res.account.webhookSubscribed
            ? `Sync verified for ${res.account.displayPhoneNumber}.`
            : `Setup is still pending for ${res.account.displayPhoneNumber}.`),
      });
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to complete setup.',
      });
      onRefresh();
    } finally {
      setActionBusyId(null);
    }
  };

  const handleVerifyAccount = async (account: WhatsAppAccount) => {
    setActionBusyId(account.id);
    setFeedback(null);
    try {
      if (account.connectionType === 'manual' || FN_VERIFY_WEBHOOK) {
        const res = await api.verifyManualWebhook(account.id);
        setFeedback({
          type: res.ok ? 'success' : res.error ? 'error' : 'warning',
          text:
            res.error ||
            res.message ||
            `${account.displayPhoneNumber}: ${res.ok ? 'Connected' : 'Setup pending'}.`,
        });
        onRefresh();
        return;
      }

      const res = await api.verifyAccount(account.id);
      setFeedback({
        type: res.account.status === 'connected' ? 'success' : 'warning',
        text:
          res.warning ||
          `Checked ${res.account.displayPhoneNumber}: ${statusLabel(res.account.status)}.`,
      });
      onRefresh();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Connection check failed.',
      });
      onRefresh();
    } finally {
      setActionBusyId(null);
    }
  };

  const handleOpenManualWizard = () => {
    setFeedback(null);
    setConnectModalOpen(false);
    setResumeWebhookSetup(null);
    setManualWizardOpen(true);
  };

  const handleResumeWebhookSetup = async (account: WhatsAppAccount) => {
    setActionBusyId(account.id);
    setFeedback(null);
    try {
      const setup = await api.getManualWebhookSetup(account.id);
      setResumeWebhookSetup({
        accountId: setup.accountId,
        callbackUrl: buildManualWebhookCallbackUrl(setup.callbackUrl),
        callbackUrlWarning: setup.callbackUrlWarning,
        verifyToken: setup.verifyToken,
        displayPhoneNumber: account.displayPhoneNumber,
        inboxName: account.inboxName || account.wabaName,
      });
      setManualWizardOpen(true);
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Unable to load setup details for this channel.',
      });
    } finally {
      setActionBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#0F172A]">Channels</h1>
          <p className="text-sm text-[#64748B] mt-1">
            Connect and manage the WhatsApp Business numbers your team uses to message customers.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap min-h-[38px]"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              setConnectModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] transition-colors cursor-pointer whitespace-nowrap min-h-[38px]"
          >
            <Plus className="w-4 h-4" />
            Connect WhatsApp
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-start justify-between gap-3 px-4 py-3 rounded-xl border text-sm ${
            feedback.type === 'success'
              ? 'bg-[#ECFDF5] border-emerald-200 text-emerald-900'
              : feedback.type === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#059669]" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="break-words">{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss message"
            className="p-0.5 rounded hover:bg-black/5 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Channel Cards */}
      {loading && accounts.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[0, 1].map((i) => (
            <div
              key={i}
              className="h-32 rounded-xl bg-white border border-[#E2E8F0] p-5 animate-pulse"
            />
          ))}
        </div>
      ) : accounts.length === 0 ? (
        <div className="bg-white border border-[#E2E8F0] rounded-xl px-6 py-16 text-center">
          <div className="w-12 h-12 rounded-2xl bg-[#ECFDF5] border border-emerald-100 flex items-center justify-center mx-auto mb-4">
            <Smartphone className="w-5 h-5 text-[#059669]" />
          </div>
          <h2 className="text-base font-semibold text-[#0F172A]">No WhatsApp channels yet</h2>
          <p className="text-sm text-[#64748B] max-w-md mx-auto mt-1.5 leading-relaxed">
            Connect your WhatsApp Business number to start replying to customers, sending approved
            templates, and running campaigns.
          </p>
          <button
            type="button"
            onClick={() => setConnectModalOpen(true)}
            className="mt-6 inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Connect WhatsApp
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {accounts.map((account) => {
            const busy = actionBusyId === account.id;
            const badge = clientStatusBadge(account.status);
            const displayName =
              account.inboxName || account.verifiedName || account.wabaName || 'WhatsApp Business';
            const menuOpen = openMenuId === account.id;

            return (
              <div
                key={account.id}
                className="bg-white border border-[#E2E8F0] rounded-xl p-5 flex flex-col justify-between gap-4 relative"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <span className="w-10 h-10 rounded-xl bg-[#ECFDF5] border border-emerald-100 text-[#059669] flex items-center justify-center shrink-0">
                      <Smartphone className="w-5 h-5" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-[15px] font-semibold text-[#0F172A] truncate">
                        {displayName}
                      </h3>
                      <p className="text-sm text-[#64748B] tabular-nums mt-0.5">
                        {account.displayPhoneNumber}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-xs font-medium whitespace-nowrap shrink-0 ${badge.className}`}
                  >
                    {badge.label}
                  </span>
                </div>

                <div className="pt-3.5 border-t border-[#E2E8F0] flex items-center justify-between gap-3">
                  <span className="text-xs text-[#64748B] truncate tabular-nums">
                    {account.status === 'disconnected' && account.disconnectedAt
                      ? `Disconnected ${formatDateTime(account.disconnectedAt)}`
                      : `Updated ${formatDateTime(account.updatedAt)}`}
                  </span>

                  <div className="relative" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setOpenMenuId(menuOpen ? null : account.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {busy ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <MoreHorizontal className="w-3.5 h-3.5 text-[#64748B]" />
                      )}
                      Manage
                    </button>

                    {menuOpen && (
                      <div className="absolute right-0 mt-1.5 w-48 bg-white border border-[#E2E8F0] rounded-xl shadow-lg py-1.5 z-20">
                        <button
                          type="button"
                          disabled={!account.hasServerToken}
                          onClick={() => {
                            setOpenMenuId(null);
                            void handleVerifyAccount(account);
                          }}
                          className="w-full px-3.5 py-2 text-left text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] flex items-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 text-[#64748B]" />
                          Verify connection
                        </button>

                        {account.status === 'registration_pending' &&
                          account.onboardingMode === 'new_number' && (
                            <button
                              type="button"
                              disabled={!account.hasServerToken}
                              onClick={() => {
                                setOpenMenuId(null);
                                setRegisterTarget(account);
                                setPinValue('');
                              }}
                              className="w-full px-3.5 py-2 text-left text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] flex items-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                              <KeyRound className="w-3.5 h-3.5 text-[#64748B]" />
                              Register PIN
                            </button>
                          )}

                        {account.status === 'webhook_pending' && (
                          <button
                            type="button"
                            disabled={!account.hasServerToken}
                            onClick={() => {
                              setOpenMenuId(null);
                              if (account.connectionType === 'manual') {
                                void handleResumeWebhookSetup(account);
                              } else {
                                void handleRetryWebhook(account);
                              }
                            }}
                            className="w-full px-3.5 py-2 text-left text-xs font-medium text-[#059669] hover:bg-[#ECFDF5] flex items-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            <Webhook className="w-3.5 h-3.5" />
                            Complete setup
                          </button>
                        )}

                        <div className="my-1 border-t border-[#E2E8F0]" />

                        {account.status === 'disconnected' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              setFeedback(null);
                              setConnectModalOpen(true);
                            }}
                            className="w-full px-3.5 py-2 text-left text-xs font-medium text-[#059669] hover:bg-[#ECFDF5] flex items-center gap-2 cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Reconnect
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              setDisconnectTarget(account);
                            }}
                            className="w-full px-3.5 py-2 text-left text-xs font-medium text-red-600 hover:bg-red-50 flex items-center gap-2 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Disconnect
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Connect Channel Modal */}
      {connectModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 backdrop-blur-[1px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="connect-channel-title"
          onClick={() => {
            if (!authorizing) setConnectModalOpen(false);
          }}
        >
          <div
            className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div>
                <h2 id="connect-channel-title" className="text-base font-semibold text-[#0F172A]">
                  Connect WhatsApp
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Choose how you would like to link your business number.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConnectModalOpen(false)}
                disabled={authorizing}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-[#64748B] hover:bg-slate-100 cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <div className="p-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] space-y-3">
                <div className="flex items-start gap-3">
                  <span className="w-9 h-9 rounded-lg bg-[#ECFDF5] text-[#059669] flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#0F172A]">
                      Sign in with Facebook
                    </div>
                    <p className="text-xs text-[#64748B] mt-0.5 leading-relaxed">
                      Recommended for guided onboarding with your existing business account.
                    </p>
                  </div>
                </div>

                <div className="inline-flex items-center p-1 bg-white border border-[#E2E8F0] rounded-lg w-full">
                  <button
                    type="button"
                    onClick={() => setOnboardingMode('coexistence')}
                    disabled={authorizing}
                    className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      onboardingMode === 'coexistence'
                        ? 'bg-[#0F172A] text-white'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    Existing Business App
                  </button>
                  <button
                    type="button"
                    onClick={() => setOnboardingMode('new_number')}
                    disabled={authorizing}
                    className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      onboardingMode === 'new_number'
                        ? 'bg-[#0F172A] text-white'
                        : 'text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    New Number
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleConnectWithFacebook}
                  disabled={authorizing}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] transition-colors cursor-pointer disabled:opacity-60"
                >
                  {authorizing ? 'Connecting…' : 'Continue with Facebook'}
                </button>
              </div>

              <button
                type="button"
                onClick={handleOpenManualWizard}
                disabled={authorizing}
                className="w-full p-4 rounded-xl border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] transition-colors flex items-center justify-between gap-3 text-left cursor-pointer disabled:opacity-50"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-lg bg-slate-100 text-[#0F172A] flex items-center justify-center shrink-0">
                    <KeyRound className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#0F172A]">
                      Connect with API Credentials
                    </div>
                    <div className="text-xs text-[#64748B] mt-0.5">
                      Use your business account access token and IDs
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#64748B] shrink-0" />
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(disconnectTarget)}
        title="Disconnect channel?"
        description={
          disconnectTarget
            ? `Disconnect ${disconnectTarget.displayPhoneNumber} from your workspace? It will stop sending and receiving messages until an admin reconnects it.`
            : ''
        }
        confirmLabel="Disconnect"
        destructive
        busy={disconnectBusy}
        onConfirm={handleConfirmDisconnect}
        onCancel={() => setDisconnectTarget(null)}
      />

      {registerTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRegisterPin}
            className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl shadow-lg p-6"
          >
            <h2 className="text-lg font-semibold text-[#0F172A]">Register phone number</h2>
            <p className="text-sm text-[#64748B] mt-1">
              Enter your 6-digit verification PIN for{' '}
              <span className="font-medium text-[#0F172A] tabular-nums">
                {registerTarget.displayPhoneNumber}
              </span>{' '}
              to finish activation.
            </p>
            <div className="mt-4">
              <label
                htmlFor="reg-pin-input"
                className="block text-sm font-medium text-[#0F172A] mb-1.5"
              >
                6-digit PIN
              </label>
              <input
                id="reg-pin-input"
                type="password"
                inputMode="numeric"
                maxLength={6}
                pattern="[0-9]{6}"
                value={pinValue}
                onChange={(e) => setPinValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                required
                className="w-full px-3.5 py-2 text-sm tabular-nums border border-[#E2E8F0] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#059669]/20 focus:border-[#059669]"
              />
            </div>
            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setRegisterTarget(null)}
                disabled={registerBusy}
                className="px-4 py-2 text-sm font-medium text-[#0F172A] bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={registerBusy || pinValue.length !== 6}
                className="px-4 py-2 text-sm font-medium text-white bg-[#059669] rounded-lg hover:bg-[#047857] cursor-pointer disabled:opacity-50"
              >
                {registerBusy ? 'Registering…' : 'Register'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ManualWhatsAppWizardModal
        open={manualWizardOpen}
        graphApiVersion={config?.graphApiVersion || 'v22.0'}
        initialWebhookSetup={resumeWebhookSetup}
        onClose={() => {
          setManualWizardOpen(false);
          setResumeWebhookSetup(null);
        }}
        onAccountChanged={(msg) => {
          if (msg) {
            setFeedback(msg);
          }
          onRefresh();
        }}
      />
    </div>
  );
}
