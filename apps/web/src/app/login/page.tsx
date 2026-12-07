"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [otpRequested, setOtpRequested] = useState(false);
  const [status, setStatus] = useState("Verify your email to continue");

  function handleSendOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setOtp("");
    setOtpRequested(true);
    setStatus(
      "OTP delivery is not connected to MarketSphere yet. No code was sent.",
    );
  }

  function handleVerifyOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus(
      "OTP verification is not connected to MarketSphere yet. You have not been signed in.",
    );
  }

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

          <form className="login-form" onSubmit={handleSendOtp}>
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
                  setOtp("");
                  setOtpRequested(false);
                  setStatus("Verify your email to continue");
                }}
                required
              />
              <button type="submit" className="login-action-button">
                Send OTP
              </button>
            </div>
          </form>

          {otpRequested && (
            <form className="login-form" onSubmit={handleVerifyOtp}>
              <div className="login-input-row">
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  aria-label="Email OTP"
                  placeholder="Email OTP"
                  maxLength={8}
                  value={otp}
                  onChange={(event) => setOtp(event.target.value.replace(/\D/g, ""))}
                  required
                />
                <button type="submit" className="login-action-button">
                  Verify
                </button>
              </div>
              <p className="login-otp-hint">
                Enter the code sent to your email.
              </p>
            </form>
          )}

          <p className="login-locked-note">
            The shop opens only after email OTP verification.
          </p>
        </section>

        <footer className="login-footer">
          <span>MarketSphere</span>
          <Link href="/">Back to shop</Link>
        </footer>
      </div>
    </section>
  );
}
