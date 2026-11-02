# Authentication

SafeBite uses Supabase Auth with **email and password**. New students confirm their email address with a link before their account works. Supabase stores the passwords (hashed); SafeBite never stores them.

## Ways to use SafeBite

| Mode    | How                                    | Where dietary profile and favorites live             |
| ------- | -------------------------------------- | ---------------------------------------------------- |
| Account | Email + password through Supabase Auth | The Supabase database, tied to the student's user ID |
| Guest   | “Continue without an account”          | This browser only                                    |

When Supabase isn't configured, the mock accepts any email and password (8+ characters to sign up), and new accounts work straight away with no email.

## Create an account

1. `/sign-up` takes first name, last name, email and a password of at least 8 characters, and calls `supabase.auth.signUp`. The name is saved on the account; `emailRedirectTo` points the confirmation link at `/auth/callback`.
2. With **Confirm email** on (Supabase's default), there's no session yet, so the student goes to `/verify-email`: "We sent a link to … Open it in this browser." They can resend the email after 60 seconds (`supabase.auth.resend`).
3. The student opens the link **in the same browser**. Supabase confirms the email and returns to `/auth/callback`, where the client exchanges the link's one-time code for a session (PKCE). A `/verify-email` tab still open in that browser moves on too.
4. `/auth/callback` sends a student with no dietary profile to onboarding, and everyone else to where they were going.

If the link fails (expired, already used, opened in another browser, or opened first by an email scanner such as Outlook's link checking), `/auth/error` explains that the email may already be confirmed and points to sign-in. Supabase confirms the address as soon as the link is opened, so signing in with the password usually works.

Supabase's default **Confirm signup** email already contains this link, so no email template or SMTP changes are needed.

## Sign in

`/sign-in` takes email and password and calls `supabase.auth.signInWithPassword`, then goes through `/auth/callback` the same way. Signing in sends no email.

## Error messages

Supabase errors are reworded in `web/src/api/supabase/supabaseClient.ts`:

| Supabase code                | Student sees                                                   |
| ---------------------------- | -------------------------------------------------------------- |
| `invalid_credentials`        | That email and password don't match. Try again.                |
| `email_not_confirmed`        | Confirm your email first: open the link we sent you.           |
| `user_already_exists`        | An account with this email already exists. Sign in instead.    |
| `over_email_send_rate_limit` | Too many emails were sent. Wait a few minutes, then try again. |
| `over_request_rate_limit`    | Too many attempts. Wait a few minutes, then try again.         |

**Email limits are Supabase's, not the app's.** On Supabase's built-in email sender, all auth emails share a small hourly limit for the whole project (see **Authentication → Rate Limits** in the dashboard), and each address must wait 60 seconds between confirmation emails. Only sign-up and resending send email. Custom SMTP raises the limit.

Do not use the user-editable `user_metadata` for authorization. The display name is only a UI fallback; database access is always based on `auth.uid()` / the verified JWT subject.

## Session behavior

The Supabase client restores and refreshes its browser session. `AuthProvider` subscribes to every auth-state change, clears user-specific caches on sign-out, and invalidates profile, favorites, and alerts when the signed-in student changes.

## Where the code is

| File                                         | Responsibility                                                                                      |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `web/src/lib/supabase.ts`                    | Creates the browser client, maps sessions, and makes the access token available to the REST client. |
| `web/src/features/auth/AuthProvider.tsx`     | Session lifecycle, guest state, sign in, sign up, resend confirmation.                              |
| `web/src/features/auth/SignInPage.tsx`       | Sign in with email and password.                                                                    |
| `web/src/features/auth/SignUpPage.tsx`       | Create an account with name, email and password.                                                    |
| `web/src/features/auth/VerifyEmailPage.tsx`  | "Confirm your email" after sign-up, with resend.                                                    |
| `web/src/features/auth/AuthCallbackPage.tsx` | Where the confirmation link lands; post-sign-in routing.                                            |
| `web/src/features/auth/AuthErrorPage.tsx`    | Expired/invalid link recovery.                                                                      |

## Backend responsibility

The browser never gets a secret/service-role key. Each authenticated API request includes the Supabase access token. The backend must verify that JWT against the project's current signing keys/JWKS and use its `sub` claim as the user ID; it must not accept a user ID supplied in a JSON body.

## Not built yet

- Password reset. Supabase supports it (`resetPasswordForEmail`); the app needs a "set a new password" screen.
- Migration of guest-local data into a newly signed-in account.
- Admin/staff roles.
- A university-domain allowlist. If required, enforce it server-side or with Supabase Auth hooks; client-side email validation is not access control.
