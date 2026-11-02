export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Where to send the student after signing in, from the guarded route that bounced them. */
export function returnPath(state: unknown): string {
  const from = (state as { from?: { pathname: string } } | null)?.from?.pathname;
  return from?.startsWith('/') ? from : '/';
}

/** The "confirm your email" screen shown after sign-up. */
export function confirmEmailPath(email: string, next: string): string {
  const params = new URLSearchParams({ email, next });
  return `/verify-email?${params.toString()}`;
}

/** Finishes signing in: onboarding for new students, otherwise where they were going. */
export function afterSignInPath(next: string): string {
  return `/auth/callback?next=${encodeURIComponent(next)}`;
}
