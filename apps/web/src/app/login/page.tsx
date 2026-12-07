import Link from "next/link";
import { ClerkLoginForm } from "./ClerkLoginForm";

function ClerkSetupRequired() {
  return (
    <section className="login-screen" aria-label="MarketSphere sign in setup">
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
        <div className="login-status">Authentication setup required</div>
        <section className="login-panel">
          <h2>Connect MarketSphere to Clerk</h2>
          <p className="login-panel-copy">
            Add the selected Clerk development instance's publishable key to
            NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and its server secret to
            CLERK_SECRET_KEY. No email will be sent until those keys are configured.
          </p>
          <Link className="login-footer-link" href="/">Back to shop</Link>
        </section>
        <footer className="login-footer">
          <span>MarketSphere</span>
          <span>Clerk setup pending</span>
        </footer>
      </div>
    </section>
  );
}

export default function LoginPage() {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) {
    return <ClerkSetupRequired />;
  }

  return <ClerkLoginForm />;
}
