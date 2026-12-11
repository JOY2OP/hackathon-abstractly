import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/Logo";
import { getCurrentUser, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/auth";

const errors: Record<string, string> = {
  invalid: "Enter a valid email address and password.",
  password: `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`,
  credentials: "Email or password is incorrect.",
  signup: "Couldn't create the account. Try logging in if you've already registered.",
  limited: "Too many attempts. Try again in 15 minutes.",
  stripe: "Stripe setup is temporarily unavailable. Sign in again to finish setting up your account.",
};

export async function AuthPage({
  mode,
  error,
}: {
  mode: "login" | "signup";
  error?: string | string[];
}) {
  if (await getCurrentUser()) redirect("/");
  const signingUp = mode === "signup";
  const message = typeof error === "string" && Object.hasOwn(errors, error) ? errors[error] : undefined;

  return (
    <main className="authPage">
      <section className="uploadCard authCard" aria-labelledby="auth-heading">
        <Logo />
        <h1 id="auth-heading">{signingUp ? "Create your account" : "Log in"}</h1>
        {message && <p className="errorBanner" role="alert">{message}</p>}
        <form className="authForm" method="post" action={`/api/auth/${mode}`}>
          <label htmlFor="email">Email address</label>
          <input id="email" name="email" type="email" autoComplete="username" maxLength={254} required />
          <label htmlFor="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete={signingUp ? "new-password" : "current-password"}
            minLength={signingUp ? MIN_PASSWORD_LENGTH : undefined}
            maxLength={MAX_PASSWORD_LENGTH}
            aria-describedby={signingUp ? "password-hint" : undefined}
            required
          />
          {signingUp && <p id="password-hint">Use at least {MIN_PASSWORD_LENGTH} characters.</p>}
          <button className="primaryButton" type="submit">{signingUp ? "Sign up" : "Log in"}</button>
        </form>
        <p className="authSwitch">
          {signingUp ? "Already have an account?" : "New to Abstractly?"}{" "}
          <Link className="historyLink" href={signingUp ? "/login" : "/signup"}>
            {signingUp ? "Log in" : "Sign up"}
          </Link>
        </p>
      </section>
    </main>
  );
}
