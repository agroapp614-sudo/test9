import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { onAuthStateChanged, signOut as firebaseSignOut, type User } from 'firebase/auth';
import { setApiSessionContext } from '../lib/api';
import { auth, authPersistenceReady } from '../lib/firebase';
import {
  deleteUserWhatsAppConfig,
  loadUserProfile,
  loadUserWhatsAppConfig,
  saveUserWhatsAppConfig,
  type SaveUserWhatsAppConfigInput,
  type UserProfile,
  type UserWhatsAppConfig,
} from '../lib/userFirestore';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  whatsappConfig: UserWhatsAppConfig | null;
  authReady: boolean;
  configLoading: boolean;
  firestoreError: string | null;
  signOut: () => Promise<void>;
  refreshUserData: () => Promise<void>;
  saveWhatsAppConfig: (input: SaveUserWhatsAppConfigInput) => Promise<UserWhatsAppConfig | null>;
  clearWhatsAppConfig: () => Promise<void>;
  applyProfileLocally: (next: UserProfile) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [whatsappConfig, setWhatsappConfig] = useState<UserWhatsAppConfig | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [configLoading, setConfigLoading] = useState(false);
  const [firestoreError, setFirestoreError] = useState<string | null>(null);
  const activeUidRef = useRef<string | null>(null);

  const loadForUser = useCallback(async (uid: string) => {
    setConfigLoading(true);
    setFirestoreError(null);
    setApiSessionContext({ uid });

    try {
      const [loadedProfile, loadedConfig] = await Promise.all([
        loadUserProfile(uid).catch((err) => {
          setFirestoreError(err instanceof Error ? err.message : 'Unable to load user profile.');
          return null;
        }),
        loadUserWhatsAppConfig(uid).catch((err) => {
          setFirestoreError(
            err instanceof Error ? err.message : 'Unable to load saved WhatsApp config.',
          );
          return null;
        }),
      ]);

      // Ignore stale responses if the user signed out or switched accounts mid-request.
      if (activeUidRef.current !== uid) return;

      if (loadedProfile) {
        setProfile(loadedProfile);
      }
      setWhatsappConfig(loadedConfig);
      setApiSessionContext({
        uid,
        accountId: loadedConfig?.accountId || null,
        phoneNumberId: loadedConfig?.phoneNumberId || null,
        wabaId: loadedConfig?.wabaId || null,
      });
    } finally {
      if (activeUidRef.current === uid) {
        setConfigLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    let unsubscribe: (() => void) | null = null;

    void authPersistenceReady.finally(() => {
      if (!mounted) return;
      unsubscribe = onAuthStateChanged(auth, (nextUser) => {
        if (!mounted) return;
        setUser(nextUser);
        if (nextUser) {
          activeUidRef.current = nextUser.uid;
          void loadForUser(nextUser.uid).finally(() => {
            if (mounted) setAuthReady(true);
          });
        } else {
          activeUidRef.current = null;
          setProfile(null);
          setWhatsappConfig(null);
          setFirestoreError(null);
          setConfigLoading(false);
          setApiSessionContext(null);
          setAuthReady(true);
        }
      });
    });

    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, [loadForUser]);

  const signOut = useCallback(async () => {
    activeUidRef.current = null;
    setProfile(null);
    setWhatsappConfig(null);
    setFirestoreError(null);
    setApiSessionContext(null);
    await firebaseSignOut(auth);
  }, []);

  const refreshUserData = useCallback(async () => {
    if (!activeUidRef.current) return;
    await loadForUser(activeUidRef.current);
  }, [loadForUser]);

  const saveWhatsAppConfig = useCallback(
    async (input: SaveUserWhatsAppConfigInput): Promise<UserWhatsAppConfig | null> => {
      const uid = activeUidRef.current;
      if (!uid) return null;
      const saved = await saveUserWhatsAppConfig(uid, input);
      if (activeUidRef.current === uid) {
        setWhatsappConfig(saved);
        setApiSessionContext({
          uid,
          accountId: saved.accountId || null,
          phoneNumberId: saved.phoneNumberId || null,
          wabaId: saved.wabaId || null,
        });
      }
      return saved;
    },
    [],
  );

  const clearWhatsAppConfig = useCallback(async () => {
    const uid = activeUidRef.current;
    if (!uid) return;
    await deleteUserWhatsAppConfig(uid);
    if (activeUidRef.current === uid) {
      setWhatsappConfig(null);
      setApiSessionContext({ uid });
    }
  }, []);

  const applyProfileLocally = useCallback((next: UserProfile) => {
    setProfile(next);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      profile,
      whatsappConfig,
      authReady,
      configLoading,
      firestoreError,
      signOut,
      refreshUserData,
      saveWhatsAppConfig,
      clearWhatsAppConfig,
      applyProfileLocally,
    }),
    [
      user,
      profile,
      whatsappConfig,
      authReady,
      configLoading,
      firestoreError,
      signOut,
      refreshUserData,
      saveWhatsAppConfig,
      clearWhatsAppConfig,
      applyProfileLocally,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }
  return ctx;
}
