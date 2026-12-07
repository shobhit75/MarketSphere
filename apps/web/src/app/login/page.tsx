"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [feedback, setFeedback] = useState("");

  function handleSendOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(
      "Email OTP delivery is not connected to MarketSphere yet. No code was sent.",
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

        <div className="login-status" role="status">
          Verify your email to continue
        </div>

        <section className="login-panel" aria-labelledby="login-title">
          <div className="login-panel-heading">
            <span className="login-overline">MARKETSPHERE ACCOUNT</span>
            <h2 id="login-title">Email verification</h2>
            <p>Enter your email address to continue to the marketplace.</p>
          </div>

          <form className="login-form" onSubmit={handleSendOtp}>
            <label htmlFor="login-email">Email address</label>
            <div className="login-input-row">
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="you@example.com"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setFeedback("");
                }}
                required
              />
              <button type="submit" className="login-send-button">
                Send OTP
              </button>
            </div>
          </form>

          <p className="login-locked-note">
            The marketplace opens after your email has been verified.
          </p>

          {feedback && (
            <p className="login-feedback" role="status">
              {feedback}
            </p>
          )}
        </section>

        <footer className="login-footer">
          <span>MarketSphere</span>
          <Link href="/">Back to shop</Link>
        </footer>
      </div>
    </section>
  );
}
