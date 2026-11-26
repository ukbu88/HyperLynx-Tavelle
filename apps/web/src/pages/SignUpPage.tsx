import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Field } from "../app/ui";
import { authClient } from "../lib/auth-client";
import { sanitizeNextPath, withNextParam } from "../lib/auth-redirect";
import { useAmbient } from "../shell/Ambient";
import { Splash } from "../shell/Splash";

export function SignUpPage() {
  useAmbient(1);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const nextPath = useMemo(
    () => sanitizeNextPath(params.get("next")) ?? "/app",
    [params],
  );
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      const { error: err } = await authClient.signUp.email({
        name,
        email,
        password,
      });
      if (err) {
        setError(err.message ?? "Your account wasn’t created. Try again in a moment.");
        return;
      }
      navigate(nextPath);
    } finally {
      setPending(false);
    }
  }

  return (
    <Splash
      footer={
        <>
          Already have an account?{" "}
          <Link to={withNextParam("/sign-in", nextPath === "/app" ? null : nextPath)}>
            Sign in
          </Link>
        </>
      }
    >
      <h1 className="splash__title">Create account</h1>
      <p>
        Tavelle is invite-only. Use the email address your invitation was sent to, so
        it can be matched to you.
      </p>

      <form className="form" onSubmit={(e) => void onSubmit(e)}>
        <Field label="Name">
          <input
            type="text"
            autoComplete="name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Email">
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Password" hint="At least 8 characters.">
          <input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>

        {error && (
          <p className="form__error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="btn btn--primary btn--block" disabled={pending}>
          {pending ? "Creating…" : "Create account"}
        </button>
      </form>
    </Splash>
  );
}
