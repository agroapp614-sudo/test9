import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type { Conversation, Message } from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';
import { computeCustomerServiceWindow, parseTimestampMs, phoneDigitsOnly } from './format';

/**
 * SECURITY NOTE:
 * All records below are strictly scoped under users/{uid} and guarded by Firestore Security Rules
 * requiring `request.auth != null && request.auth.uid == uid`.
 * For production deployments handling long-lived Meta Graph API Access Tokens, also route token
 * usage through your secure backend proxy / Cloud Functions and avoid exposing secrets in client logs
 * or browser storage (localStorage, sessionStorage, cookies).
 */

export interface UserProfile {
  businessName: string;
  email: string;
  createdAt: string;
  updatedAt?: string;
}

export interface UserWhatsAppConfig {
  accessToken: string;
  phoneNumberId: string;
  wabaId: string;
  verifyToken: string;
  graphApiVersion: string;
  inboxName?: string;
  displayPhoneNumber?: string;
  verifiedName?: string;
  metaAppId?: string;
  accountId?: string;
  status?: string;
  webhookStatus?: string;
  callbackUrl?: string;
  updatedAt: string;
}

export interface SaveUserWhatsAppConfigInput {
  accessToken: string;
  phoneNumberId: string;
  wabaId: string;
  verifyToken?: string;
  graphApiVersion?: string;
  inboxName?: string;
  displayPhoneNumber?: string;
  verifiedName?: string;
  metaAppId?: string;
  accountId?: string;
  status?: string;
  webhookStatus?: string;
  callbackUrl?: string;
}

function toIsoString(value: unknown, fallback?: string): string {
  const ms = parseTimestampMs(value);
  if (ms > 0) {
    return new Date(ms).toISOString();
  }
  return fallback !== undefined ? fallback : new Date().toISOString();
}

function trimMax(value: string | undefined, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

/**
 * Create or update the user profile document at users/{uid}.
 * Uses updateDoc (businessName + updatedAt only) when the document already exists
 * so immutable createdAt/email security rules are always respected.
 */
export async function saveUserProfile(
  uid: string,
  input: { businessName: string; email: string },
): Promise<UserProfile> {
  const path = `users/${uid}`;
  const cleanName = input.businessName.trim().slice(0, 120);
  const cleanEmail = input.email.trim().toLowerCase().slice(0, 254);

  const ref = doc(db, 'users', uid);
  let exists = false;
  try {
    const existingSnap = await getDoc(ref);
    exists = existingSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  try {
    if (exists) {
      await updateDoc(ref, {
        businessName: cleanName,
        updatedAt: serverTimestamp(),
      });
      const nowIso = new Date().toISOString();
      return {
        businessName: cleanName,
        email: cleanEmail,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }

    await setDoc(ref, {
      businessName: cleanName,
      email: cleanEmail,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const nowIso = new Date().toISOString();
    return {
      businessName: cleanName,
      email: cleanEmail,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, exists ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

/**
 * Load the authenticated user's profile from users/{uid}.
 */
export async function loadUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return {
      businessName: typeof data.businessName === 'string' ? data.businessName : '',
      email: typeof data.email === 'string' ? data.email : '',
      createdAt: toIsoString(data.createdAt),
      updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Persist the authenticated user's WhatsApp API connection config under users/{uid}/whatsappConfig/default.
 * NOTE: Production secrets should remain protected by Firestore Security Rules (`request.auth.uid == uid`)
 * and backend proxy routes rather than browser storage.
 */
export async function saveUserWhatsAppConfig(
  uid: string,
  input: SaveUserWhatsAppConfigInput,
): Promise<UserWhatsAppConfig> {
  const path = `users/${uid}/whatsappConfig/default`;

  const payload: Record<string, unknown> = {
    accessToken: input.accessToken.trim().slice(0, 2048),
    phoneNumberId: input.phoneNumberId.trim().slice(0, 64),
    wabaId: input.wabaId.trim().slice(0, 64),
    verifyToken: (input.verifyToken || '').trim().slice(0, 256),
    graphApiVersion: (input.graphApiVersion || 'v22.0').trim().slice(0, 16),
    updatedAt: serverTimestamp(),
  };

  const optionalStrings: Array<[string, string | undefined, number]> = [
    ['inboxName', input.inboxName, 120],
    ['displayPhoneNumber', input.displayPhoneNumber, 40],
    ['verifiedName', input.verifiedName, 160],
    ['metaAppId', input.metaAppId, 64],
    ['accountId', input.accountId, 128],
    ['status', input.status, 64],
    ['webhookStatus', input.webhookStatus, 32],
    ['callbackUrl', input.callbackUrl, 512],
  ];

  for (const [key, value, maxLen] of optionalStrings) {
    const cleaned = trimMax(value, maxLen);
    if (cleaned !== undefined) {
      payload[key] = cleaned;
    }
  }

  try {
    await setDoc(doc(db, 'users', uid, 'whatsappConfig', 'default'), payload);
    return {
      accessToken: payload.accessToken as string,
      phoneNumberId: payload.phoneNumberId as string,
      wabaId: payload.wabaId as string,
      verifyToken: payload.verifyToken as string,
      graphApiVersion: payload.graphApiVersion as string,
      inboxName: payload.inboxName as string | undefined,
      displayPhoneNumber: payload.displayPhoneNumber as string | undefined,
      verifiedName: payload.verifiedName as string | undefined,
      metaAppId: payload.metaAppId as string | undefined,
      accountId: payload.accountId as string | undefined,
      status: payload.status as string | undefined,
      webhookStatus: payload.webhookStatus as string | undefined,
      callbackUrl: payload.callbackUrl as string | undefined,
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserWhatsAppConfigStatus(
  uid: string,
  status: string,
  webhookStatus: string,
): Promise<void> {
  const path = `users/${uid}/whatsappConfig/default`;
  try {
    await setDoc(
      doc(db, 'users', uid, 'whatsappConfig', 'default'),
      {
        status: status.trim().slice(0, 64),
        webhookStatus: webhookStatus.trim().slice(0, 32),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Load the authenticated user's saved WhatsApp API config from users/{uid}/whatsappConfig/default.
 */
export async function loadUserWhatsAppConfig(uid: string): Promise<UserWhatsAppConfig | null> {
  const path = `users/${uid}/whatsappConfig/default`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'whatsappConfig', 'default'));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return {
      accessToken: typeof data.accessToken === 'string' ? data.accessToken : '',
      phoneNumberId: typeof data.phoneNumberId === 'string' ? data.phoneNumberId : '',
      wabaId: typeof data.wabaId === 'string' ? data.wabaId : '',
      verifyToken: typeof data.verifyToken === 'string' ? data.verifyToken : '',
      graphApiVersion: typeof data.graphApiVersion === 'string' ? data.graphApiVersion : 'v22.0',
      inboxName: typeof data.inboxName === 'string' ? data.inboxName : undefined,
      displayPhoneNumber:
        typeof data.displayPhoneNumber === 'string' ? data.displayPhoneNumber : undefined,
      verifiedName: typeof data.verifiedName === 'string' ? data.verifiedName : undefined,
      metaAppId: typeof data.metaAppId === 'string' ? data.metaAppId : undefined,
      accountId: typeof data.accountId === 'string' ? data.accountId : undefined,
      status: typeof data.status === 'string' ? data.status : undefined,
      webhookStatus: typeof data.webhookStatus === 'string' ? data.webhookStatus : undefined,
      callbackUrl: typeof data.callbackUrl === 'string' ? data.callbackUrl : undefined,
      updatedAt: toIsoString(data.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Remove the authenticated user's saved WhatsApp API config when they disconnect the channel.
 */
export async function deleteUserWhatsAppConfig(uid: string): Promise<void> {
  const path = `users/${uid}/whatsappConfig/default`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'whatsappConfig', 'default'));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Real-time listener for synced conversations under users/{uid}/conversations.
 * Bounded with limit(100) and sorted client-side by parsed timestamp so docs written
 * with either camelCase or snake_case timestamp fields are never excluded by Firestore orderBy.
 */
export function subscribeUserConversations(
  uid: string,
  onData: (conversations: Conversation[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/conversations`;
  const q = query(collection(db, 'users', uid, 'conversations'), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: Conversation[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const lastInboundMs = Math.max(
          parseTimestampMs(data.lastInboundAt),
          parseTimestampMs(data.last_inbound_at),
          parseTimestampMs(data.lastInboundTimestamp),
        );
        const lastMsgMs = Math.max(
          parseTimestampMs(data.lastMessageAt),
          parseTimestampMs(data.last_message_at),
          parseTimestampMs(data.timestamp),
        );
        const updatedMs = Math.max(
          parseTimestampMs(data.updatedAt),
          parseTimestampMs(data.updated_at),
          lastMsgMs,
          lastInboundMs,
        );
        const createdMs = Math.max(
          parseTimestampMs(data.createdAt),
          parseTimestampMs(data.created_at),
          updatedMs,
        );

        const win = computeCustomerServiceWindow(lastInboundMs);
        const rawPhone =
          (typeof data.contactPhone === 'string' && data.contactPhone) ||
          (typeof data.contact_phone === 'string' && data.contact_phone) ||
          (typeof data.waId === 'string' && data.waId) ||
          (typeof data.from === 'string' && data.from) ||
          '';
        const digits = phoneDigitsOnly(rawPhone);
        const normalizedPhone = digits ? `+${digits}` : rawPhone;

        const rawName =
          (typeof data.contactName === 'string' && data.contactName) ||
          (typeof data.contact_name === 'string' && data.contact_name) ||
          normalizedPhone ||
          'Unknown';

        const lastDirRaw = data.lastMessageDirection ?? data.last_message_direction;

        return {
          id: d.id,
          accountId:
            (typeof data.accountId === 'string' && data.accountId) ||
            (typeof data.account_id === 'string' && data.account_id) ||
            '',
          accountPhone:
            (typeof data.accountPhone === 'string' && data.accountPhone) ||
            (typeof data.phone_number_id === 'string' && data.phone_number_id) ||
            undefined,
          contactPhone: normalizedPhone,
          contactName: rawName,
          lastMessageText:
            (typeof data.lastMessageText === 'string' && data.lastMessageText) ||
            (typeof data.last_message === 'string' && data.last_message) ||
            (typeof data.text === 'string' && data.text) ||
            undefined,
          lastMessageDirection:
            lastDirRaw === 'inbound' || lastDirRaw === 'outbound' ? lastDirRaw : undefined,
          lastMessageAt: lastMsgMs > 0 ? new Date(lastMsgMs).toISOString() : undefined,
          lastInboundAt: win.lastInboundIso || undefined,
          unreadCount: Math.max(0, Number(data.unreadCount ?? data.unread_count ?? 0) || 0),
          windowOpen: win.windowOpen,
          windowExpiresAt: win.windowExpiresAt,
          createdAt: createdMs > 0 ? new Date(createdMs).toISOString() : new Date().toISOString(),
          updatedAt: updatedMs > 0 ? new Date(updatedMs).toISOString() : new Date().toISOString(),
        };
      });

      items.sort((a, b) => {
        const aMs = Math.max(parseTimestampMs(a.lastMessageAt), parseTimestampMs(a.updatedAt));
        const bMs = Math.max(parseTimestampMs(b.lastMessageAt), parseTimestampMs(b.updatedAt));
        return bMs - aMs;
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

/**
 * Real-time listener for synced messages inside users/{uid}/conversations/{conversationId}/messages.
 * Bounded with limit(250) and sorted client-side by parsed Unix ms timestamp.
 * Handles Firestore Timestamp, ISO string, Unix seconds, and Unix milliseconds seamlessly.
 */
export function subscribeUserConversationMessages(
  uid: string,
  conversationId: string,
  onData: (messages: Message[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/conversations/${conversationId}/messages`;
  const q = query(
    collection(db, 'users', uid, 'conversations', conversationId, 'messages'),
    limit(250),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: Message[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const tsMs =
          parseTimestampMs(data.timestamp) ||
          parseTimestampMs(data.timestampMs) ||
          parseTimestampMs(data.createdAt) ||
          parseTimestampMs(data.created_at) ||
          Date.now();
        const createdMs =
          parseTimestampMs(data.createdAt) || parseTimestampMs(data.created_at) || tsMs;
        const updatedMs =
          parseTimestampMs(data.updatedAt) || parseTimestampMs(data.updated_at) || createdMs;

        const dirRaw = typeof data.direction === 'string' ? data.direction.toLowerCase() : '';
        const direction: Message['direction'] = dirRaw === 'inbound' ? 'inbound' : 'outbound';
        const bodyText =
          (typeof data.body === 'string' && data.body) ||
          (typeof data.text === 'string' && data.text) ||
          '';
        const metaId =
          (typeof data.metaMessageId === 'string' && data.metaMessageId) ||
          (typeof data.meta_message_id === 'string' && data.meta_message_id) ||
          (typeof data.messageId === 'string' && data.messageId) ||
          undefined;

        return {
          id: d.id,
          conversationId:
            (typeof data.conversationId === 'string' && data.conversationId) ||
            (typeof data.conversation_id === 'string' && data.conversation_id) ||
            conversationId,
          accountId:
            (typeof data.accountId === 'string' && data.accountId) ||
            (typeof data.account_id === 'string' && data.account_id) ||
            '',
          metaMessageId: metaId,
          direction,
          type: typeof data.type === 'string' ? (data.type as Message['type']) : 'text',
          body: bodyText,
          templateName: typeof data.templateName === 'string' ? data.templateName : undefined,
          status:
            typeof data.status === 'string'
              ? (data.status as Message['status'])
              : direction === 'inbound'
                ? 'received'
                : 'sent',
          errorMessage:
            (typeof data.errorMessage === 'string' && data.errorMessage) ||
            (typeof data.error_message === 'string' && data.error_message) ||
            undefined,
          timestamp: new Date(tsMs).toISOString(),
          createdAt: new Date(createdMs).toISOString(),
          updatedAt: new Date(updatedMs).toISOString(),
        };
      });

      items.sort((a, b) => parseTimestampMs(a.timestamp) - parseTimestampMs(b.timestamp));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

/**
 * Shared single-user real-time listener for top-level `conversations` collection.
 * Works immediately even when WhatsApp Accounts shows 0 connected accounts.
 * Parses Firestore Timestamp, ISO string, Unix seconds, and Unix milliseconds client-side.
 */
export function subscribeSharedConversations(
  onData: (conversations: Conversation[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'conversations';
  const q = query(collection(db, 'conversations'), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: Conversation[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const lastInboundMs = Math.max(
          parseTimestampMs(data.lastInboundAt),
          parseTimestampMs(data.last_inbound_at),
          parseTimestampMs(data.lastInboundTimestamp),
          parseTimestampMs(data.last_inbound_timestamp),
        );
        const lastMsgMs = Math.max(
          parseTimestampMs(data.lastMessageAt),
          parseTimestampMs(data.last_message_at),
          parseTimestampMs(data.timestamp),
        );
        const updatedMs = Math.max(
          parseTimestampMs(data.updatedAt),
          parseTimestampMs(data.updated_at),
          lastMsgMs,
          lastInboundMs,
        );
        const createdMs = Math.max(
          parseTimestampMs(data.createdAt),
          parseTimestampMs(data.created_at),
          updatedMs,
        );

        const win = computeCustomerServiceWindow(lastInboundMs);
        const rawPhone =
          (typeof data.contactPhone === 'string' && data.contactPhone) ||
          (typeof data.contact_phone === 'string' && data.contact_phone) ||
          (typeof data.waId === 'string' && data.waId) ||
          (typeof data.wa_id === 'string' && data.wa_id) ||
          (typeof data.from === 'string' && data.from) ||
          d.id;
        const digits = phoneDigitsOnly(rawPhone);
        const normalizedPhone = digits ? `+${digits}` : rawPhone;
        const phoneNumberId =
          (typeof data.phoneNumberId === 'string' && data.phoneNumberId) ||
          (typeof data.phone_number_id === 'string' && data.phone_number_id) ||
          undefined;
        const rawName =
          (typeof data.contactName === 'string' && data.contactName) ||
          (typeof data.contact_name === 'string' && data.contact_name) ||
          normalizedPhone ||
          'Unknown';
        const lastDirRaw = data.lastMessageDirection ?? data.last_message_direction;

        return {
          id: d.id,
          accountId:
            (typeof data.accountId === 'string' && data.accountId) ||
            (typeof data.account_id === 'string' && data.account_id) ||
            (phoneNumberId ? `unlinked_${phoneNumberId}` : ''),
          accountPhone:
            (typeof data.accountPhone === 'string' && data.accountPhone) ||
            phoneNumberId ||
            undefined,
          phoneNumberId,
          waId: digits || d.id,
          contactPhone: normalizedPhone,
          contactName: rawName,
          lastMessageText:
            (typeof data.lastMessageText === 'string' && data.lastMessageText) ||
            (typeof data.last_message_preview === 'string' && data.last_message_preview) ||
            (typeof data.last_message === 'string' && data.last_message) ||
            (typeof data.text === 'string' && data.text) ||
            undefined,
          lastMessagePreview:
            (typeof data.lastMessagePreview === 'string' && data.lastMessagePreview) ||
            (typeof data.last_message_preview === 'string' && data.last_message_preview) ||
            (typeof data.lastMessageText === 'string' && data.lastMessageText) ||
            (typeof data.last_message === 'string' && data.last_message) ||
            (typeof data.text === 'string' && data.text) ||
            undefined,
          lastMessageDirection:
            lastDirRaw === 'inbound' || lastDirRaw === 'outbound' ? lastDirRaw : undefined,
          lastMessageAt: lastMsgMs > 0 ? new Date(lastMsgMs).toISOString() : undefined,
          lastInboundAt: win.lastInboundIso || undefined,
          unreadCount: Math.max(0, Number(data.unreadCount ?? data.unread_count ?? 0) || 0),
          windowOpen: win.windowOpen,
          windowExpiresAt: win.windowExpiresAt,
          remainingMs: win.remainingMs,
          createdAt: createdMs > 0 ? new Date(createdMs).toISOString() : new Date().toISOString(),
          updatedAt: updatedMs > 0 ? new Date(updatedMs).toISOString() : new Date().toISOString(),
        };
      });

      items.sort((a, b) => {
        const aMs = Math.max(parseTimestampMs(a.lastMessageAt), parseTimestampMs(a.updatedAt));
        const bMs = Math.max(parseTimestampMs(b.lastMessageAt), parseTimestampMs(b.updatedAt));
        return bMs - aMs;
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

/**
 * Shared single-user real-time listener for top-level `inbox_messages` filtered by normalized `wa_id`.
 * Uses a single equality filter so no composite Firestore index is required.
 */
export function subscribeSharedInboxMessages(
  waId: string,
  onData: (messages: Message[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const normalizedWaId = phoneDigitsOnly(waId) || waId;
  const path = `inbox_messages?wa_id=${normalizedWaId}`;
  const q = query(
    collection(db, 'inbox_messages'),
    where('wa_id', '==', normalizedWaId),
    limit(250),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: Message[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const tsMs =
          parseTimestampMs(data.timestamp) ||
          parseTimestampMs(data.timestampMs) ||
          parseTimestampMs(data.timestamp_iso) ||
          parseTimestampMs(data.created_at) ||
          parseTimestampMs(data.createdAt) ||
          Date.now();
        const createdMs =
          parseTimestampMs(data.createdAt) || parseTimestampMs(data.created_at) || tsMs;
        const updatedMs =
          parseTimestampMs(data.updatedAt) || parseTimestampMs(data.updated_at) || createdMs;

        const dirRaw = typeof data.direction === 'string' ? data.direction.toLowerCase() : '';
        const direction: Message['direction'] = dirRaw === 'inbound' ? 'inbound' : 'outbound';
        const bodyText =
          (typeof data.body === 'string' && data.body) ||
          (typeof data.text === 'string' && data.text) ||
          '';
        const metaId =
          (typeof data.metaMessageId === 'string' && data.metaMessageId) ||
          (typeof data.meta_message_id === 'string' && data.meta_message_id) ||
          (typeof data.messageId === 'string' && data.messageId) ||
          undefined;

        return {
          id: d.id,
          conversationId:
            (typeof data.conversation_id === 'string' && data.conversation_id) ||
            (typeof data.conversationId === 'string' && data.conversationId) ||
            normalizedWaId,
          accountId:
            (typeof data.account_id === 'string' && data.account_id) ||
            (typeof data.accountId === 'string' && data.accountId) ||
            '',
          metaMessageId: metaId,
          direction,
          type: typeof data.type === 'string' ? (data.type as Message['type']) : 'text',
          body: bodyText,
          templateName: typeof data.templateName === 'string' ? data.templateName : undefined,
          status:
            typeof data.status === 'string'
              ? (data.status as Message['status'])
              : direction === 'inbound'
                ? 'received'
                : 'sent',
          errorMessage:
            (typeof data.errorMessage === 'string' && data.errorMessage) ||
            (typeof data.error_message === 'string' && data.error_message) ||
            undefined,
          timestamp: new Date(tsMs).toISOString(),
          createdAt: new Date(createdMs).toISOString(),
          updatedAt: new Date(updatedMs).toISOString(),
        };
      });

      items.sort((a, b) => parseTimestampMs(a.timestamp) - parseTimestampMs(b.timestamp));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}
