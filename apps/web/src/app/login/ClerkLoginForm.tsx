"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAuth, useSignIn, useSignUp } from "@clerk/nextjs";
import { api } from "@/lib/api";

function messageFrom(error: unknown): string {
  if (error && typeof error === "object") {
    const detail = error as { longMessage?: unknown; message?: unknown };
    if (typeof detail.longMessage === "string" && detail.longMessage) return detail.longMessage;
    if (typeof detail.message === "string" && detail.message) return detail.message;
  }
  return "The request could not be completed. Please try again.";
}

function codeFrom(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const detail = error as { errors?: Array<{ code?: unknown }> };
  const code = detail.errors?.[0]?.code;
  return typeof code === "string" ? code : null;
}

export function ClerkLoginForm() {
  const router = useRouter();
  const { getToken, isLoaded: authLoaded } = useAuth();
  const { signIn, fetchStatus: signInFetchStatus } = useSignIn();
  const { signUp, fetchStatus: signUpFetchStatus } = useSignUp();

  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [codeRequested, setCodeRequested] = useState(false);
  const [secondFactor, setSecondFactor] = useState(false);
  const [status, setStatus] = useState("Verify your email to continue");
  const [submitting, setSubmitting] = useState(false);

  const busy = submitting || signInFetchStatus === "fetching" || signUpFetchStatus === "fetching";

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

  async function finalizeSignIn() {
    await signIn.finalize({
      navigate: async ({ session, decorateUrl }) => {
        if (session?.currentTask) {
          setStatus("Your account has an additional Clerk verification task that must be completed first.");
          return;
        }
        await finishAuthentication(decorateUrl);
      },
    });
  }

  async function finalizeSignUp() {
    await signUp.finalize({
      navigate: async ({ session, decorateUrl }) => {
        if (session?.currentTask) {
          setStatus("Your account has an additional Clerk verification task that must be completed first.");
          return;
        }
        await finishAuthentication(decorateUrl);
      },
    });
  }

  async function handleSendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const identifier = email.trim().toLowerCase();
    if (!identifier || !signIn) return;

    setSubmitting(true);
    setStatus("Preparing your secure email verification…");
    setCode("");
    setSecondFactor(false);

    try {
      // signUpIfMissing avoids revealing whether an email is already registered.
      const { error: createError } = await signIn.create({
        identifier,
        signUpIfMissing: true,
      });
      if (createError) throw createError;

      const { error: sendError } = await signIn.emailCode.sendCode();
      if (sendError) throw sendError;

      setCodeRequested(true);
      setStatus(`Enter the verification code sent to ${identifier}`);
    } catch (error) {
      setStatus(messageFrom(error));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTransferToSignUp() {
    const { error } = await signUp.create({ transfer: true });
    if (error) throw error;

    if (signUp.status === "complete") {
      await finalizeSignUp();
      return;
    }

    if (signUp.status === "missing_requirements") {
      const missing = signUp.missingFields.join(", ") || "additional account information";
      setStatus(`Your email is verified. Clerk still requires: ${missing}. These fields need to be configured before sign-up can finish.`);
      return;
    }

    setStatus(`Clerk returned an unexpected sign-up state: ${signUp.status}`);
  }

  async function handleVerifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const oneTimeCode = code.trim();
    if (!oneTimeCode || !signIn) return;

    setSubmitting(true);
    setStatus("Verifying your email…");

    try {
      if (secondFactor) {
        const { error } = await signIn.mfa.verifyEmailCode({ code: oneTimeCode });
        if (error) throw error;
        if (signIn.status === "complete") {
          await finalizeSignIn();
        } else {
          setStatus("Clerk requires another sign-in step before MarketSphere can open.");
        }
        return;
      }

      const { error } = await signIn.emailCode.verifyCode({ code: oneTimeCode });
      if (error) {
        if (codeFrom(error) === "sign_up_if_missing_transfer") {
          await handleTransferToSignUp();
          return;
        }
        throw error;
      }

      if (signIn.status === "complete") {
        await finalizeSignIn();
        return;
      }

      if (signIn.status === "needs_second_factor" || signIn.status === "needs_client_trust") {
        const emailFactor = signIn.supportedSecondFactors?.find(
          (factor) => factor.strategy === "email_code",
        );
        if (emailFactor) {
          const { error: mfaError } = await signIn.mfa.sendEmailCode();
          if (mfaError) throw mfaError;
          setSecondFactor(true);
          setCode("");
          setStatus("A second verification code was sent to your email.");
          return;
        }
      }

      setStatus(`Clerk requires another sign-in step: ${signIn.status}`);
    } catch (error) {
      setStatus(messageFrom(error));
    } finally {
      setSubmitting(false);
    }
  }

  function resetVerification() {
    signIn?.reset();
    signUp?.reset();
    setCode("");
    setCodeRequested(false);
    setSecondFactor(false);
    setStatus("Verify your email to continue");
  }

  function changeEmail() {
    resetVerification();
    setEmail("");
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
                  resetVerification();
                }}
                required
              />
              <button type="submit" className="login-action-button" disabled={!canSubmit || codeRequested}>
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
          <button type="button" className="login-resend-button" onClick={changeEmail}>
            Change email
          </button>
        </footer>
      </div>
    </section>
  );
}
