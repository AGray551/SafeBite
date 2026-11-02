import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { Session } from '@/api/schemas';
import { AuthContext, type AuthContextValue } from './authContext';
import { VerifyEmailPage } from './VerifyEmailPage';

const SESSION: Session = {
  user: { id: 'user-1', name: 'Maya', email: 'maya@mail.uc.edu' },
  token: 'jwt',
};

function renderVerify(overrides: Partial<AuthContextValue> = {}) {
  const auth: AuthContextValue = {
    session: null,
    user: null,
    isGuest: false,
    hasEntered: false,
    isLoading: false,
    continueAsGuest: vi.fn(),
    signIn: vi.fn(),
    signUp: vi.fn(),
    resendConfirmation: vi.fn(),
    signOut: vi.fn(),
    ...overrides,
  };
  render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={['/verify-email?email=maya%40mail.uc.edu&next=%2F']}>
        <Routes>
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/auth/callback" element={<p>Finishing sign-in</p>} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
  return auth;
}

describe('VerifyEmailPage', () => {
  it('asks the student to open the confirmation link', () => {
    renderVerify();
    expect(screen.getByText(/We sent a link to/)).toHaveTextContent('maya@mail.uc.edu');
    expect(screen.getByRole('link', { name: 'Already confirmed? Sign in' })).toBeInTheDocument();
  });

  it('resends the confirmation email after the wait', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const auth = renderVerify();
    // The countdown ticks once a second, re-rendering in between.
    for (let second = 0; second < 60; second++) {
      await act(() => vi.advanceTimersByTimeAsync(1_000));
    }
    await userEvent.click(await screen.findByRole('button', { name: 'Send the email again' }));
    expect(auth.resendConfirmation).toHaveBeenCalledWith('maya@mail.uc.edu');
    vi.useRealTimers();
  });

  it('moves on once the link signs this browser in', () => {
    renderVerify({ session: SESSION, user: SESSION.user });
    expect(screen.getByText('Finishing sign-in')).toBeInTheDocument();
  });
});
