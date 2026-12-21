import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Field } from "../app/ui";
import { authClient } from "../lib/auth-client";
import { sanitizeNextPath, withNextParam } from "../lib/auth-redirect";
import { useAmbient } from "../shell/Ambient";
import { Splash } from "../shell/Splash";

type Mode = "password" | "magic";

export function SignInPage() {
  useAmbient(1);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const nextPath = useMemo(
    () => sanitizeNextPath(params.get("next")) ?? "/app",
    [params],
  );
  const prefilledEmail = params.get("email") ?? "";
  const isPortalSignIn = nextPath.startsWith("/portal");
  const [mode, setMode] = useState<Mode>("password");
  const [email, setEmail] = useState(prefilledEmail);
  const [password, setPassword] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function choose(next: Mode) {
    setMode(next);
    setError(null);
    setSentTo(null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSentTo(null);
    setPending(true);
    try {
      if (mode === "password") {
        const { error: err } = await authClient.signIn.email({
          email,
          password,
        });
        if (err) {
          setError(
            err.message ?? "That didn’t sign you in. Check the email and password and try again.",
          );
          return;
        }
        navigate(nextPath);
        return;
      }

      const { error: err } = await authClient.signIn.magicLink({
        email,
        callbackURL: nextPath,
      });
      if (err) {
        setError(err.message ?? "The sign-in link wasn’t sent. Try again in a moment.");
        return;
      }
      setSentTo(email);
    } finally {
      setPending(false);
    }
  }

  return (
    <Splash
      footer={
        <>
          No account yet?{" "}
          <Link to={withNextParam("/sign-up", nextPath === "/app" ? null : nextPath)}>
            Create one
          </Link>
        </>
      }
    >
      <h1 className="splash__title">{isPortalSignIn ? "Client portal sign in" : "Sign in"}</h1>
      <p>
        {isPortalSignIn
          ? "Sign in with the email and password sent to you, or request a one-click email link."
          : "Use your password, or get a sign-in link by email."}
      </p>

      <div className="views views--inline" role="group" aria-label="How to sign in">
        <button
          type="button"
          aria-pressed={mode === "password"}
          className={mode === "password" ? "view view--active" : "view"}
          onClick={() => choose("password")}
        >
          Password
        </button>
        <button
          type="button"
          aria-pressed={mode === "magic"}
          className={mode === "magic" ? "view view--active" : "view"}
          onClick={() => choose("magic")}
        >
          Email link
        </button>
      </div>

      <form className="form" onSubmit={(e) => void onSubmit(e)}>
        <Field label="Email">
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>

        {mode === "password" && (
          <Field label="Password">
            <input
              type="password"
              autoComplete="current-password"
              required
              minLength={8}
              autoFocus={Boolean(prefilledEmail)}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        )}

        {error && (
          <p className="form__error" role="alert">
            {error}
          </p>
        )}
        {sentTo && (
          <p className="form__ok" role="status">
            Sign-in link sent to {sentTo}. Open it on this device to finish signing in.
            {import.meta.env.DEV && " Local development: the link is printed in the API log."}
          </p>
        )}

        <button type="submit" className="btn btn--primary btn--block" disabled={pending}>
          {pending
            ? mode === "password"
              ? "Signing in…"
              : "Sending…"
            : mode === "password"
              ? "Sign in"
              : "Send sign-in link"}
        </button>
      </form>
    </Splash>
  );
}
