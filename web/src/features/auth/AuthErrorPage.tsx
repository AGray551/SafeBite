import { PageHeader } from '@/components/layout/PageHeader';
import { ButtonLink } from '@/components/ui/Button';

export function AuthErrorPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <PageHeader title="Link didn’t work" fallbackTo="/sign-in" className="md:top-0" />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-5 px-6 pt-8 pb-7">
        <div>
          <h2 className="mb-1.5 text-title">We couldn’t sign you in</h2>
          <p className="m-0 text-ink-2">
            This link may have expired, already been used, or been opened in a different browser. If
            you were confirming your email, it may already be confirmed: try signing in with your
            password.
          </p>
        </div>
        <ButtonLink to="/sign-in">Go to sign in</ButtonLink>
      </main>
    </div>
  );
}
