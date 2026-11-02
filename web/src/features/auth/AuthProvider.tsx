import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '@/api';
import { queryKeys } from '@/api/queries';
import type { Session } from '@/api/schemas';
import { storeBackendSession, supabase, toSafeBiteSession } from '@/lib/supabase';
import { AuthContext, type AuthContextValue, type SignUpDetails } from './authContext';

const GUEST_KEY = 'safebite.guest';

function readGuestFlag(): boolean {
  try {
    return localStorage.getItem(GUEST_KEY) === 'true';
  } catch {
    return false;
  }
}

function fullName({ firstName, lastName }: Pick<SignUpDetails, 'firstName' | 'lastName'>): string {
  return [firstName, lastName].filter(Boolean).join(' ');
}

/** Holds the signed-in session (or device-only guest mode) for the whole app. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [isGuest, setIsGuest] = useState(readGuestFlag);

  const sessionQuery = useQuery({
    queryKey: queryKeys.session,
    queryFn: async () => {
      if (!supabase) return api.auth.getSession();
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      return data.session ? toSafeBiteSession(data.session) : null;
    },
    staleTime: Infinity,
  });

  const setGuest = useCallback((value: boolean) => {
    setIsGuest(value);
    if (value) localStorage.setItem(GUEST_KEY, 'true');
    else localStorage.removeItem(GUEST_KEY);
  }, []);

  const onSignedIn = useCallback(
    (session: Session) => {
      setGuest(false);
      storeBackendSession(session);
      queryClient.setQueryData(queryKeys.session, session);
      void queryClient.invalidateQueries({ queryKey: queryKeys.profile });
      void queryClient.invalidateQueries({ queryKey: queryKeys.favorites });
      void queryClient.invalidateQueries({ queryKey: queryKeys.alerts });
    },
    [queryClient, setGuest],
  );

  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (nextSession) onSignedIn(toSafeBiteSession(nextSession));
      else {
        storeBackendSession(null);
        queryClient.setQueryData(queryKeys.session, null);
      }
    });
    return () => data.subscription.unsubscribe();
  }, [onSignedIn, queryClient]);

  const signOutMutation = useMutation({
    mutationFn: async () => {
      if (supabase) {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
      } else {
        await api.auth.signOut();
      }
    },
    onSuccess: () => {
      setGuest(false);
      storeBackendSession(null);
      queryClient.setQueryData(queryKeys.session, null);
      queryClient.removeQueries({ queryKey: queryKeys.profile });
      queryClient.removeQueries({ queryKey: queryKeys.favorites });
      queryClient.removeQueries({ queryKey: queryKeys.alerts });
    },
  });

  const session = sessionQuery.data ?? null;
  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      isGuest,
      hasEntered: Boolean(session) || isGuest,
      isLoading: sessionQuery.isLoading,
      continueAsGuest: () => setGuest(true),
      // api.auth is Supabase when it's configured, otherwise the mock or the REST API.
      signIn: async (email, password) => {
        const nextSession = await api.auth.signIn({ email, password });
        onSignedIn(nextSession);
        return nextSession;
      },
      signUp: async (details) => {
        const nextSession = await api.auth.signUp({
          name: fullName(details),
          email: details.email,
          password: details.password,
        });
        // No session yet means "confirm your email"; the link signs them in later.
        if (nextSession) onSignedIn(nextSession);
        return nextSession;
      },
      resendConfirmation: (email) => api.auth.resendConfirmation(email),
      signOut: signOutMutation.mutateAsync,
    }),
    [isGuest, onSignedIn, session, sessionQuery.isLoading, setGuest, signOutMutation.mutateAsync],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
