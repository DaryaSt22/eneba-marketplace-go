import { useState, type FormEvent } from "react";
import { login, PurchaseApiError, register } from "./purchase-api";

const safeReturnRoutes = new Set(["/checkout", "/orders"]);

/** Shows the registration or sign-in form and resumes a safe internal route. */
export function AuthPage({ mode }: { mode: "login" | "register" }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const returnTo = safeReturnTo(
    new URL(window.location.href).searchParams.get("returnTo"),
  );
  const registering = mode === "register";

  /** Submits credentials without placing them in the URL or browser history. */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(undefined);
    const form = new FormData(event.currentTarget);
    try {
      const email = String(form.get("email") ?? "");
      const password = String(form.get("password") ?? "");
      await (registering ? register(email, password) : login(email, password));
      window.location.assign(returnTo);
    } catch (error) {
      setMessage(authMessage(error));
      setBusy(false);
    }
  }

  const alternate = registering ? "Sign in" : "Create account";
  const alternatePath = registering ? "/login" : "/register";
  return (
    <section className="account-panel">
      <div>
        <p className="eyebrow">Secure checkout</p>
        <h1 className="page-title">
          {registering ? "Create account" : "Sign in"}
        </h1>
        <p className="muted-copy">
          {registering
            ? "Create an account to receive your demo key and revisit the order."
            : "Sign in to continue checkout or view your orders."}
        </p>
      </div>
      <form className="account-form" onSubmit={submit}>
        <label htmlFor="account-email">Email</label>
        <input
          id="account-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
        />
        <label htmlFor="account-password">Password</label>
        <input
          id="account-password"
          name="password"
          type="password"
          autoComplete={registering ? "new-password" : "current-password"}
          required
          minLength={8}
          maxLength={128}
        />
        {message && <p role="alert">{message}</p>}
        <button className="button button-primary" type="submit" disabled={busy}>
          {busy ? "Please wait…" : registering ? "Create account" : "Sign in"}
        </button>
      </form>
      <a
        className="text-link"
        href={`${alternatePath}?${new URLSearchParams({ returnTo })}`}
      >
        {alternate}
      </a>
    </section>
  );
}

/** Allows only checkout and order screens as post-authentication destinations. */
function safeReturnTo(value: string | null): string {
  if (!value) return "/";
  const path = value.replace(/\/$/, "");
  if (safeReturnRoutes.has(path) || /^\/orders\/\d+$/.test(path)) return path;
  return "/";
}

/** Maps authentication outcomes to short, actionable form messages. */
function authMessage(error: unknown): string {
  if (!(error instanceof PurchaseApiError))
    return "Could not reach the marketplace. Try again.";
  switch (error.code) {
    case "account_exists":
      return "An account already exists for that email. Sign in instead.";
    case "invalid_credentials":
      return "Email or password is incorrect.";
    case "rate_limited":
      return "Too many attempts. Try again in a minute.";
    case "invalid_request":
      return "Enter a valid email and a password of at least eight characters.";
    default:
      return error.message;
  }
}
