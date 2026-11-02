import { createContext, useContext } from 'react';
import type { Session, User } from '@/api/schemas';

export interface SignUpDetails {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
}

export interface AuthContextValue {
  session: Session | null;
  user: User | null;
  /** True when the student chose "Continue without an account". */
  isGuest: boolean;
  /** Signed in or browsing as a guest, i.e. past the welcome screen. */
  hasEntered: boolean;
  isLoading: boolean;
  continueAsGuest: () => void;
  signIn: (email: string, password: string) => Promise<Session>;
  /** Null when the student has to confirm their email first; a link is on its way. */
  signUp: (details: SignUpDetails) => Promise<Session | null>;
  /** Sends the sign-up confirmation email again. */
  resendConfirmation: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
