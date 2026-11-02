import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { Session } from '@/api/schemas';
import { AuthContext, type AuthContextValue } from './authContext';
import { SignUpPage } from './SignUpPage';

function Where() {
  const location = useLocation();
  return <p>at {location.pathname + location.search}</p>;
}

function renderSignUp(signUp: AuthContextValue['signUp']) {
  const auth: AuthContextValue = {
    session: null,
    user: null,
    isGuest: false,
    hasEntered: false,
    isLoading: false,
    continueAsGuest: vi.fn(),
    signIn: vi.fn(),
    signUp,
    resendConfirmation: vi.fn(),
    signOut: vi.fn(),
  };
  render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={['/sign-up']}>
        <Routes>
          <Route path="/sign-up" element={<SignUpPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  );
}

async function fillAndSubmit(password = 'correct-horse') {
  await userEvent.type(screen.getByLabelText('First name'), 'Maya');
  await userEvent.type(screen.getByLabelText('Last name'), 'Lee');
  await userEvent.type(screen.getByLabelText('University email'), 'maya@mail.uc.edu');
  await userEvent.type(screen.getByLabelText('Password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
}

describe('SignUpPage', () => {
  it('asks for a password of at least 8 characters', async () => {
    const signUp = vi.fn();
    renderSignUp(signUp);
    await fillAndSubmit('short');
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('sends the student to confirm their email when Supabase requires it', async () => {
    const signUp = vi.fn().mockResolvedValue(null);
    renderSignUp(signUp);
    await fillAndSubmit();
    expect(signUp).toHaveBeenCalledWith({
      firstName: 'Maya',
      lastName: 'Lee',
      email: 'maya@mail.uc.edu',
      password: 'correct-horse',
    });
    expect(await screen.findByText(/^at \/verify-email\?/)).toHaveTextContent(
      'email=maya%40mail.uc.edu',
    );
  });

  it('goes straight on when the account is ready to use', async () => {
    const session: Session = {
      user: { id: 'u1', name: 'Maya Lee', email: 'maya@mail.uc.edu' },
      token: 't',
    };
    renderSignUp(vi.fn().mockResolvedValue(session));
    await fillAndSubmit();
    expect(await screen.findByText(/^at \/auth\/callback/)).toBeInTheDocument();
  });
});
