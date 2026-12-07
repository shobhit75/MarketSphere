"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth, useSignIn, useSignUp } from "@clerk/nextjs";
import { api } from "@/lib/api";

type LoginMode = "sign-in" | "sign-up";

function messageFrom(error: unknown): string {
  if (error && typeof error === "object") {
    const detail = error as { longMessage?: unknown; message?: unknown };
    if (typeof detail.longMessage === "string" && detail.longMessage) return detail.longMessage;
    if (typeof detail.message === "string" && detail.message) return detail.message;
  }
  return "The request could not be completed. Please try again.";
}

export function ClerkLoginForm() {
  const router = useRouter();
  const { getToken, isLoaded: authLoaded } = useAuth();
  const { signIn, fetchStatus: signInFetchStatus } = useSignIn();
  const { signUp, fetchStatus: signUpFetchStatus } = useSignUp();

  const [mode, setMode] = useState<LoginMode>("sign-in");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeRequested, setCodeRequested] = useState(false);
  const [status, setStatus] = useState("Verify your email to continue");
  const [submitting, setSubmitting] = useState(false);

  const busy = submitting || signInFetchStatus === "fetching" || signUpFetchStatus === "fetching";

  function changeMode(next: LoginMode) {
    setMode(next);
    setCode("");
    setCodeRequested(false);
    setStatus(next === "sign-in" ? "Sign in with your email address" : "Create your MarketSphere account");
    signIn?.reset();
    signUp?.reset();
  }

  async function handleSendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const identifier = email.trim().toLowerCase();
    if (!identifier || !signIn || !signUp) return;

    setSubmitting(true);
    setStatus("Sending your email verification code…");
    try {
      if (mode === "sign-in") {
        const { error } = await signIn.emailCode.sendCode({ emailAddress: identifier });
        if (error) throw error;
      } else {
        const createError = await signUp.create({ emailAddress: identifier });
        if (createError) {
          if (signUp.isTransferable) {
            setMode("sign-in");
            setStatus("An account already exists for this email. Sign in to continue.");
            return;
          }
          throw createError;
        }
        const { error } = await signUp.verifications.sendEmailCode();
        if (error) throw error;
      }

      setCodeRequested(true);
      setStatus(`Email OTP sent to ${identifier}`);
    } catch (error) {
      setStatus(messageFrom(error));
    } finally {
      setSubmitting(false);
    }
  }

  async function finishAuthentication(decorateUrl: (path: string) => string) {
    const token = await getToken();
    if (!token) {
      setStatus("Your Clerk session was created, but no session token was available. Refresh and try again.");
      return;
    }

    try {
      await api.bootstrapAuth(token);
      const destination = decorateUrl("/");
      if (destination.startsWith("http")) {
        window.location.assign(destination);
      } else {
        router.replace(destination);
        router.refresh();
      }
    } catch (error) {
      setStatus(`Your email was verified, but MarketSphere account setup failed: ${messageFrom(error)}`);
    }
  }

  async function handleVerifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const oneTimeCode = code.trim();
    if (!oneTimeCode || !signIn || !signUp) return;

    setSubmitting(true);
    setStatus("Verifying your email…");
    try {
      if (mode === "sign-in") {
        const { error } = await signIn.emailCode.verifyCode({ code: oneTimeCode });
        if (error) throw error;
        if (signIn.status !== "complete") {
          setStatus("The sign-in needs another verification step. Check your Clerk account settings.");
          return;
        }
        await signIn.finalize({
          navigate: async ({ decorateUrl }) => finishAuthentication(decorateUrl),
        });
      } else {
        const { error } = await signUp.verifications.verifyEmailCode({ code: oneTimeCode });
        if (error) throw error;
        if (signUp.status !== "complete") {
          setStatus("Your email is verified, but this Clerk sign-up has additional required fields. Configure the required fields in Clerk and try again.");
          return;
        }
        await signUp.finalize({
          navigate: async ({ decorateUrl }) => finishAuthentication(decorateUrl),
        });
      }
    } catch (error) {
      setStatus(messageFrom(error));
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit = authLoaded && !busy && email.trim().length > 0;

  return (
    <section className="login-screen" aria-label="MarketSphere sign in">
      <div className="login-phone">
        <header className="login-header">
          <div className="login-header-row">
            <div>
              <h1>Verify</h1>
              <p>Verify email before shopping.</p>
            </div>
            <span className="login-otp-pill">OTP</span>
          </div>
        </header>

        <div className="login-status" role="status" aria-live="polite">
          {status}
        </div>

        <section className="login-panel" aria-labelledby="login-title">
          <h2 id="login-title">Email verification</h2>

          <div className="login-mode-toggle" role="group" aria-label="Account action">
            <button
              type="button"
              className={mode === "sign-in" ? "active" : ""}
              aria-pressed={mode === "sign-in"}
              onClick={() => changeMode("sign-in")}
              disabled={busy}
            >
              Sign in
            </button>
            <button
              type="button"
              className={mode === "sign-up" ? "active" : ""}
              aria-pressed={mode === "sign-up"}
              onClick={() => changeMode("sign-up")}
              disabled={busy}
            >
              Create account
            </button>
          </div>

          <form className="login-form" onSubmit={handleSendCode}>
            <div className="login-input-row">
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                inputMode="email"
                aria-label="Email address"
                placeholder="Email address"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setCode("");
                  setCodeRequested(false);
                  setStatus("Verify your email to continue");
                }}
                required
              />
              <button type="submit" className="login-action-button" disabled={!canSubmit}>
                {busy ? "Please wait…" : "Send OTP"}
              </button>
            </div>
          </form>

          {codeRequested && (
            <form className="login-form" onSubmit={handleVerifyCode}>
              <div className="login-input-row">
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  aria-label="Email OTP"
                  placeholder="Email OTP"
                  maxLength={6}
                  pattern="[0-9]{6}"
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  required
                />
                <button type="submit" className="login-action-button" disabled={busy || code.length !== 6}>
                  {busy ? "Verifying…" : "Verify"}
                </button>
              </div>
              <p className="login-otp-hint">Enter the six-digit code sent to your email.</p>
            </form>
          )}

          <p className="login-locked-note">
            The shop opens only after email OTP verification.
          </p>
        </section>

        <footer className="login-footer">
          <span>MarketSphere</span>
          <button
            type="button"
            className="login-resend-button"
            onClick={() => {
              if (codeRequested) {
                setCodeRequested(false);
                setCode("");
                setStatus("Enter your email address to request a new code.");
              } else {
                router.push("/");
              }
            }}
          >
            {codeRequested ? "Change email" : "Back to shop"}
          </button>
        </footer>
      </div>
    </section>
  );
}
