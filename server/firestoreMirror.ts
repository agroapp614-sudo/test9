import crypto from 'node:crypto';
import fs from 'node:fs';

interface MirrorMessageInput {
  waId: string;
  contactPhone: string;
  contactName?: string;
  phoneNumberId?: string;
  accountId?: string;
  metaMessageId?: string;
  direction: 'inbound' | 'outbound';
  type: 'text' | 'template' | 'image' | 'document' | 'audio' | 'video' | 'unknown';
  body: string;
  templateName?: string;
  status: 'received' | 'accepted' | 'sent' | 'delivered' | 'read' | 'failed';
  errorMessage?: string;
  timestampMs: number;
}

interface MirrorStatusInput {
  metaMessageId: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  errorMessage?: string;
}

export interface MirroredEncryptedSecretRecord {
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface MirroredChannelSecrets {
  token?: MirroredEncryptedSecretRecord;
  appSecret?: MirroredEncryptedSecretRecord;
  verifyToken?: MirroredEncryptedSecretRecord;
  updatedAt: string;
}

export interface MirroredChannelRecord {
  id: string;
  workspaceId: string;
  tenantId: string;
  connectionType?: 'embedded_signup' | 'manual';
  inboxName?: string;
  metaAppId?: string;
  businessPortfolioId?: string;
  businessPortfolioName?: string;
  wabaId: string;
  wabaName: string;
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName?: string;
  onboardingMode: 'new_number' | 'coexistence';
  status: string;
  disconnectedAt?: string | null;
  webhookSubscribed: boolean;
  webhookStatus?: 'pending' | 'verified';
  webhookVerifiedAt?: string;
  webhookVerifyTokenHash?: string;
  codeVerificationStatus?: string;
  isOnBizApp?: boolean;
  platformType?: string;
  qualityRating?: string;
  tokenRef: string;
  lastError?: string;
  lastVerifiedAt?: string;
  createdAt: string;
  updatedAt: string;
  encryptedSecrets?: MirroredChannelSecrets | null;
}

type FirestoreDocSnap = {
  id: string;
  exists: boolean;
  data: () => Record<string, unknown> | undefined;
  ref: { set: (data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void> };
};

type FirestoreLike = {
  collection: (name: string) => {
    doc: (id: string) => {
      get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
      set: (data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void>;
    };
    get: () => Promise<{ docs: FirestoreDocSnap[] }>;
    where: (field: string, op: string, value: unknown) => {
      get: () => Promise<{ docs: FirestoreDocSnap[] }>;
      limit: (n: number) => {
        get: () => Promise<{ docs: FirestoreDocSnap[] }>;
      };
    };
    count: () => { get: () => Promise<{ data: () => { count: number } }> };
  };
};

let initAttempted = false;
let firestoreInstance: FirestoreLike | null = null;
let configuredDatabaseId = '';
let lastInitError: string | null = null;

function sanitizeDocId(raw: string): string {
  const cleaned = String(raw || '').trim();
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(cleaned)) {
    return cleaned;
  }
  return `msg_${crypto.createHash('sha256').update(cleaned || String(Date.now())).digest('hex').slice(0, 32)}`;
}

export async function initFirestoreMirror(defaultDatabaseId?: string): Promise<boolean> {
  if (initAttempted) return Boolean(firestoreInstance);
  initAttempted = true;

  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() || '';
  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim() || '';
  const dbId =
    process.env.FIRESTORE_DATABASE_ID?.trim() ||
    (defaultDatabaseId || '').trim() ||
    '(default)';
  configuredDatabaseId = dbId;

  if (!rawJson && !credPath) {
    return false;
  }

  try {
    // Dynamic import using computed module specifiers so builds succeed even when
    // firebase-admin is not installed in the root workspace package.json.
    const appModName = 'firebase-admin/app';
    const fsModName = 'firebase-admin/firestore';
    const appMod = (await import(/* @vite-ignore */ appModName)) as {
      getApps: () => Array<{ name: string }>;
      initializeApp: (opts: Record<string, unknown>) => unknown;
      cert: (serviceAccount: Record<string, unknown>) => unknown;
    };
    const fsMod = (await import(/* @vite-ignore */ fsModName)) as {
      getFirestore: (databaseId?: string) => FirestoreLike;
    };

    if (appMod.getApps().length === 0) {
      let serviceAccount: Record<string, unknown> | null = null;
      if (rawJson) {
        serviceAccount = JSON.parse(rawJson) as Record<string, unknown>;
      } else if (credPath && fs.existsSync(credPath)) {
        serviceAccount = JSON.parse(fs.readFileSync(credPath, 'utf8')) as Record<string, unknown>;
      }
      if (!serviceAccount) {
        lastInitError = 'Firebase Admin credentials file could not be read.';
        return false;
      }
      appMod.initializeApp({
        credential: appMod.cert(serviceAccount),
        projectId:
          typeof serviceAccount.project_id === 'string' ? serviceAccount.project_id : undefined,
      });
    }

    firestoreInstance =
      dbId && dbId !== '(default)' ? fsMod.getFirestore(dbId) : fsMod.getFirestore();
    lastInitError = null;
    console.log(`[firestore-mirror] Enabled for database "${dbId}"`);
    return true;
  } catch (err) {
    lastInitError = err instanceof Error ? err.message : 'Unable to initialize firebase-admin.';
    console.warn(`[firestore-mirror] Disabled (${lastInitError})`);
    firestoreInstance = null;
    return false;
  }
}

export function getFirestoreMirrorStatus(): {
  hasFirebaseAdmin: boolean;
  databaseId: string | null;
  error: string | null;
} {
  return {
    hasFirebaseAdmin: Boolean(firestoreInstance),
    databaseId: firestoreInstance ? configuredDatabaseId : null,
    error: lastInitError,
  };
}

export async function mirrorMessageToFirestore(input: MirrorMessageInput): Promise<void> {
  if (!firestoreInstance) return;
  const waId = String(input.waId || '').replace(/\D/g, '');
  if (!waId) return;

  const nowIso = new Date().toISOString();
  const tsMs = Number.isFinite(input.timestampMs) && input.timestampMs > 0 ? input.timestampMs : Date.now();
  const tsIso = new Date(tsMs).toISOString();
  const msgDocId = sanitizeDocId(input.metaMessageId || `${waId}_${tsMs}_${input.direction}`);

  try {
    const msgRef = firestoreInstance.collection('inbox_messages').doc(msgDocId);
    const existingMsg = await msgRef.get();
    if (existingMsg.exists) {
      return;
    }

    await msgRef.set({
      wa_id: waId,
      from: waId,
      phone: input.contactPhone || `+${waId}`,
      contact_phone: input.contactPhone || `+${waId}`,
      conversation_id: waId,
      direction: input.direction,
      type: input.type,
      text: input.body,
      body: input.body,
      template_name: input.templateName || null,
      status: input.status,
      error_message: input.errorMessage || null,
      message_id: input.metaMessageId || msgDocId,
      messageId: input.metaMessageId || msgDocId,
      meta_message_id: input.metaMessageId || null,
      phone_number_id: input.phoneNumberId || null,
      account_id: input.accountId || null,
      timestamp: tsMs,
      timestamp_iso: tsIso,
      created_at: nowIso,
      updated_at: nowIso,
    });

    const convRef = firestoreInstance.collection('conversations').doc(waId);
    const convSnap = await convRef.get();
    const convData = convSnap.exists ? convSnap.data() || {} : {};
    const prevInboundMs = Number(convData.last_inbound_timestamp || 0);
    const prevUnread = Number(convData.unread_count || 0);
    const isInbound = input.direction === 'inbound';
    const nextInboundMs = isInbound ? Math.max(prevInboundMs, tsMs) : prevInboundMs;

    await convRef.set(
      {
        wa_id: waId,
        phone: input.contactPhone || `+${waId}`,
        contact_phone: input.contactPhone || `+${waId}`,
        contact_name:
          input.contactName ||
          (typeof convData.contact_name === 'string' && convData.contact_name) ||
          input.contactPhone ||
          `+${waId}`,
        phone_number_id: input.phoneNumberId || convData.phone_number_id || null,
        account_id: input.accountId || convData.account_id || null,
        last_message: input.body,
        last_message_preview: input.body,
        last_message_direction: input.direction,
        last_message_timestamp: tsMs,
        last_message_at: tsIso,
        ...(nextInboundMs > 0
          ? {
              last_inbound_timestamp: nextInboundMs,
              last_inbound_at: new Date(nextInboundMs).toISOString(),
            }
          : {}),
        unread_count: isInbound ? prevUnread + 1 : prevUnread,
        updated_at: nowIso,
      },
      { merge: true },
    );
  } catch (err) {
    console.warn(
      '[firestore-mirror] write failed:',
      err instanceof Error ? err.message : 'unknown error',
    );
  }
}

export async function mirrorStatusToFirestore(input: MirrorStatusInput): Promise<void> {
  if (!firestoreInstance || !input.metaMessageId) return;
  try {
    const nowIso = new Date().toISOString();
    const docRef = firestoreInstance.collection('inbox_messages').doc(sanitizeDocId(input.metaMessageId));
    const snap = await docRef.get();
    if (snap.exists) {
      await docRef.set(
        {
          status: input.status,
          ...(input.errorMessage ? { error_message: input.errorMessage } : {}),
          updated_at: nowIso,
        },
        { merge: true },
      );
      return;
    }

    const qSnap = await firestoreInstance
      .collection('inbox_messages')
      .where('meta_message_id', '==', input.metaMessageId)
      .limit(1)
      .get();
    if (qSnap.docs[0]) {
      await qSnap.docs[0].ref.set(
        {
          status: input.status,
          ...(input.errorMessage ? { error_message: input.errorMessage } : {}),
          updated_at: nowIso,
        },
        { merge: true },
      );
    }
  } catch {
    // Non-fatal mirror failure
  }
}

export async function mirrorConversationReadToFirestore(waIdRaw: string): Promise<void> {
  if (!firestoreInstance) return;
  const waId = String(waIdRaw || '').replace(/\D/g, '');
  if (!waId) return;
  try {
    await firestoreInstance.collection('conversations').doc(waId).set(
      {
        unread_count: 0,
        updated_at: new Date().toISOString(),
      },
      { merge: true },
    );
  } catch {
    // Non-fatal mirror failure
  }
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

export async function mirrorChannelToFirestore(
  channel: Omit<MirroredChannelRecord, 'encryptedSecrets'>,
  encryptedSecrets?: MirroredChannelSecrets,
): Promise<void> {
  if (!firestoreInstance || !channel.id) return;
  try {
    const docRef = firestoreInstance.collection('whatsapp_accounts').doc(sanitizeDocId(channel.id));
    const payload = stripUndefined({
      ...channel,
      disconnectedAt: channel.disconnectedAt ?? null,
      ...(encryptedSecrets ? { encryptedSecrets } : {}),
    });
    await docRef.set(payload, { merge: true });
  } catch (err) {
    console.warn(
      '[firestore-mirror] channel write failed:',
      err instanceof Error ? err.message : 'unknown error',
    );
  }
}

export async function mirrorChannelDisconnectToFirestore(
  channelId: string,
  workspaceId: string,
  disconnectedAt: string,
): Promise<void> {
  if (!firestoreInstance || !channelId) return;
  try {
    const docRef = firestoreInstance.collection('whatsapp_accounts').doc(sanitizeDocId(channelId));
    await docRef.set(
      {
        id: channelId,
        workspaceId,
        tenantId: workspaceId,
        status: 'disconnected',
        disconnectedAt,
        webhookSubscribed: false,
        webhookStatus: 'pending',
        webhookVerifiedAt: null,
        webhookVerifyTokenHash: null,
        encryptedSecrets: null,
        updatedAt: disconnectedAt,
      },
      { merge: true },
    );
  } catch (err) {
    console.warn(
      '[firestore-mirror] channel disconnect write failed:',
      err instanceof Error ? err.message : 'unknown error',
    );
  }
}

export async function loadChannelsFromFirestore(
  workspaceId?: string,
): Promise<MirroredChannelRecord[]> {
  if (!firestoreInstance) return [];
  try {
    const col = firestoreInstance.collection('whatsapp_accounts');
    const snap = workspaceId
      ? await col.where('workspaceId', '==', workspaceId).get()
      : await col.get();
    const results: MirroredChannelRecord[] = [];
    for (const doc of snap.docs) {
      const data = doc.data();
      if (!data || typeof data !== 'object') continue;
      const id = typeof data.id === 'string' && data.id.trim() ? data.id.trim() : doc.id;
      const wabaId = typeof data.wabaId === 'string' ? data.wabaId : '';
      const phoneNumberId = typeof data.phoneNumberId === 'string' ? data.phoneNumberId : '';
      if (!id || !wabaId || !phoneNumberId) continue;
      const ws =
        typeof data.workspaceId === 'string' && data.workspaceId.trim()
          ? data.workspaceId.trim()
          : typeof data.tenantId === 'string' && data.tenantId.trim()
            ? data.tenantId.trim()
            : 'ws_default';
      results.push({
        id,
        workspaceId: ws,
        tenantId: ws,
        connectionType: data.connectionType === 'manual' ? 'manual' : 'embedded_signup',
        ...(typeof data.inboxName === 'string' ? { inboxName: data.inboxName } : {}),
        ...(typeof data.metaAppId === 'string' ? { metaAppId: data.metaAppId } : {}),
        ...(typeof data.businessPortfolioId === 'string'
          ? { businessPortfolioId: data.businessPortfolioId }
          : {}),
        ...(typeof data.businessPortfolioName === 'string'
          ? { businessPortfolioName: data.businessPortfolioName }
          : {}),
        wabaId,
        wabaName: typeof data.wabaName === 'string' ? data.wabaName : `WABA ${wabaId}`,
        phoneNumberId,
        displayPhoneNumber:
          typeof data.displayPhoneNumber === 'string' ? data.displayPhoneNumber : '',
        ...(typeof data.verifiedName === 'string' ? { verifiedName: data.verifiedName } : {}),
        onboardingMode: data.onboardingMode === 'coexistence' ? 'coexistence' : 'new_number',
        status: typeof data.status === 'string' ? data.status : 'failed',
        disconnectedAt:
          typeof data.disconnectedAt === 'string' ? data.disconnectedAt : null,
        webhookSubscribed: Boolean(data.webhookSubscribed),
        webhookStatus: data.webhookStatus === 'verified' ? 'verified' : 'pending',
        ...(typeof data.webhookVerifiedAt === 'string'
          ? { webhookVerifiedAt: data.webhookVerifiedAt }
          : {}),
        ...(typeof data.webhookVerifyTokenHash === 'string'
          ? { webhookVerifyTokenHash: data.webhookVerifyTokenHash }
          : {}),
        ...(typeof data.codeVerificationStatus === 'string'
          ? { codeVerificationStatus: data.codeVerificationStatus }
          : {}),
        ...(typeof data.isOnBizApp === 'boolean' ? { isOnBizApp: data.isOnBizApp } : {}),
        ...(typeof data.platformType === 'string' ? { platformType: data.platformType } : {}),
        ...(typeof data.qualityRating === 'string' ? { qualityRating: data.qualityRating } : {}),
        tokenRef: typeof data.tokenRef === 'string' ? data.tokenRef : 'tok_unset',
        ...(typeof data.lastError === 'string' ? { lastError: data.lastError } : {}),
        ...(typeof data.lastVerifiedAt === 'string' ? { lastVerifiedAt: data.lastVerifiedAt } : {}),
        createdAt:
          typeof data.createdAt === 'string' ? data.createdAt : new Date().toISOString(),
        updatedAt:
          typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
        encryptedSecrets:
          data.encryptedSecrets && typeof data.encryptedSecrets === 'object'
            ? (data.encryptedSecrets as MirroredChannelSecrets)
            : null,
      });
    }
    return results;
  } catch (err) {
    console.warn(
      '[firestore-mirror] channel load failed:',
      err instanceof Error ? err.message : 'unknown error',
    );
    return [];
  }
}
