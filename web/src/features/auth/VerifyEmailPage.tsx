import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AuthShell } from './AuthShell';
import { useAuth } from './authContext';
import { afterSignInPath } from './authRoutes';

const RESEND_DELAY_SECONDS = 60;

function requestedDestination(value: string | null) {
  return value?.startsWith('/') && !value.startsWith('/auth/') ? value : '/';
}

/** Shown after sign-up while Supabase waits for the student to confirm their email. */
export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const email = searchParams.get('email') ?? '';
  const next = requestedDestination(searchParams.get('next'));
  const { session, resendConfirmation } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const [secondsUntilResend, setSecondsUntilResend] = useState(RESEND_DELAY_SECONDS);

  useEffect(() => {
    if (!email) navigate('/sign-up', { replace: true });
  }, [email, navigate]);

  // Opening the link in another tab of this browser signs this tab in too.
  useEffect(() => {
    if (session) navigate(afterSignInPath(next), { replace: true });
  }, [navigate, next, session]);

  useEffect(() => {
    if (!secondsUntilResend) return;
    const timeout = window.setTimeout(() => setSecondsUntilResend((value) => value - 1), 1_000);
    return () => window.clearTimeout(timeout);
  }, [secondsUntilResend]);

  const resend = async () => {
    setSending(true);
    setError(undefined);
    try {
      await resendConfirmation(email);
      setSecondsUntilResend(RESEND_DELAY_SECONDS);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'We could not send another email.');
    } finally {
      setSending(false);
    }
  };

  if (!email) return null;
  return (
    <AuthShell
      eyebrow="Check your inbox"
      title="Confirm your email to finish signing up."
      description={
        <>
          We sent a link to <strong className="text-ink">{email}</strong>. Open it in this browser
          to finish creating your account.
        </>
      }
    >
      {error && (
        <p role="alert" className="m-0 font-bold text-avoid">
          {error}
        </p>
      )}
      <div className="mt-6 flex flex-col items-start gap-2 text-sm text-ink-2">
        {secondsUntilResend ? (
          <span>You can request another email in {secondsUntilResend}s.</span>
        ) : (
          <button
            type="button"
            disabled={sending}
            onClick={() => void resend()}
            className="min-h-11 font-bold text-brand hover:text-brand-hover disabled:text-ink-3"
          >
            Send the email again
          </button>
        )}
        <Link to="/sign-in" className="min-h-11 pt-2 font-bold text-brand hover:text-brand-hover">
          Already confirmed? Sign in
        </Link>
        <Link to="/sign-up" className="min-h-11 font-bold text-brand hover:text-brand-hover">
          Use a different email
        </Link>
      </div>
    </AuthShell>
  );
}
