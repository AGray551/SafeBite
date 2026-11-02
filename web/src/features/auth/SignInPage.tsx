import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/TextField';
import { AuthShell } from './AuthShell';
import { useAuth } from './authContext';
import { afterSignInPath, EMAIL_PATTERN, returnPath } from './authRoutes';
import { PasswordField } from './PasswordField';

interface FieldErrors {
  email?: string;
  password?: string;
  form?: string;
}

export function SignInPage() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const normalizedEmail = email.trim();
    const nextErrors: FieldErrors = {};
    if (!EMAIL_PATTERN.test(normalizedEmail)) nextErrors.email = 'Enter a valid email address.';
    if (!password) nextErrors.password = 'Enter your password.';
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }

    setSubmitting(true);
    setErrors({});
    try {
      await signIn(normalizedEmail, password);
      navigate(afterSignInPath(returnPath(location.state)), { replace: true });
    } catch (cause) {
      setErrors({ form: cause instanceof Error ? cause.message : 'Sign in failed. Try again.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      eyebrow="Welcome back"
      title="Sign in to SafeBite"
      description="Sign in with your email and password to load your dietary profile."
    >
      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
        <TextField
          label="University email"
          type="email"
          autoComplete="email"
          placeholder="yourname@mail.uc.edu"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={errors.email}
        />
        <PasswordField
          label="Password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={errors.password}
        />
        {errors.form && (
          <p role="alert" className="m-0 font-bold text-avoid">
            {errors.form}
          </p>
        )}
        <Button type="submit" disabled={submitting}>
          {submitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
      <p className="mt-6 mb-0 text-center text-ink-2">
        New to SafeBite?{' '}
        <Link
          to="/sign-up"
          state={location.state}
          className="font-bold text-brand hover:text-brand-hover"
        >
          Create an account
        </Link>
      </p>
    </AuthShell>
  );
}
