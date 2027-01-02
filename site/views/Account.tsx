import { useEffect, useState } from "react";

import { api } from "../lib/api.ts";

/**
 * The owner's account: Profile (name & required email in chloe.config.ts) and
 * Sign-in methods (Email & password, plus Google & 2FA coming soon).
 */
export function Account({ onUpdated }: { onUpdated?: () => void }) {
  const [exists, setExists] = useState<boolean | null>(null);
  const [loginEmail, setLoginEmail] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  const refresh = () => {
    api.account().then(
      (said) => setExists(said.exists),
      () => setExists(null),
    );
    api.ownName().then(
      (said) => setLoginEmail(said.name),
      () => setLoginEmail(""),
    );
    api.fields().then(
      (fields) => {
        const nameField = fields.find((f) => f.path === "ownerName");
        const emailField = fields.find((f) => f.path === "ownerEmail");
        setOwnerName(typeof nameField?.value === "string" ? nameField.value : "");
        setOwnerEmail(typeof emailField?.value === "string" ? emailField.value : "");
        setLoaded(true);
      },
      () => setLoaded(true),
    );
  };
  useEffect(refresh, []);

  return (
    <div className="overview">
      <div className="head">
        <h1>My account</h1>
      </div>

      <section className="overview-section">
        <h2>Profile</h2>
        {loaded && (
          <Profile
            initialName={ownerName}
            initialEmail={ownerEmail}
            saved={() => {
              refresh();
              onUpdated?.();
            }}
          />
        )}
      </section>

      <hr className="section-rule" />

      <section className="overview-section">
        <h2>Sign-in</h2>
        <div className="signin-methods">
          <div className="signin-method">
            <div className="signin-method-info">
              <b>Email &amp; password</b>
              <span>
                {exists
                  ? loginEmail || ownerEmail
                    ? loginEmail || ownerEmail
                    : "Password is set"
                  : "Opens with a login link"}
              </span>
            </div>
            <div className="signin-method-right">
              {exists ? (
                <button
                  type="button"
                  className="small"
                  onClick={() => setChangingPassword((open) => !open)}
                >
                  {changingPassword ? "Cancel" : "Change password"}
                </button>
              ) : (
                <button
                  type="button"
                  className="small"
                  onClick={() => setChangingPassword((open) => !open)}
                >
                  {changingPassword ? "Cancel" : "Set password"}
                </button>
              )}
            </div>
          </div>

          {changingPassword && (
            <div className="signin-expand">
              {exists ? (
                <Change
                  loginEmail={loginEmail || ownerEmail}
                  hasLoginEmail={Boolean(loginEmail)}
                  done={() => {
                    setChangingPassword(false);
                    refresh();
                  }}
                />
              ) : (
                <First
                  done={() => {
                    setChangingPassword(false);
                    refresh();
                  }}
                />
              )}
            </div>
          )}

          <div className="signin-method">
            <div className="signin-method-info">
              <b>Google (Gmail)</b>
              <span>Sign in with your Google account</span>
            </div>
            <span className="method-badge">Coming soon</span>
          </div>

          <div className="signin-method">
            <div className="signin-method-info">
              <b>Two-factor authentication</b>
              <span>Verify with an authenticator app</span>
            </div>
            <span className="method-badge">Coming soon</span>
          </div>
        </div>
        {exists && (
          <p className="dim signin-hint">
            Forgot your password? Run <code>npx chloe account</code> in your project folder.
          </p>
        )}
      </section>
    </div>
  );
}

/** Owner's display name and required email, saved to chloe.config.ts. */
function Profile({
  initialName,
  initialEmail,
  saved,
}: {
  initialName: string;
  initialEmail: string;
  saved: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [trouble, setTrouble] = useState("");

  useEffect(() => {
    setName(initialName);
    setEmail(initialEmail);
  }, [initialName, initialEmail]);

  const nameChanged = name.trim() !== initialName.trim();
  const emailChanged = email.trim() !== initialEmail.trim();
  const dirty = nameChanged || emailChanged;
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!dirty || !emailValid || busy) return;
    setBusy(true);
    setDone(false);
    setTrouble("");
    try {
      const changes: { path: string; value: unknown }[] = [];
      if (nameChanged) changes.push({ path: "ownerName", value: name.trim() || null });
      if (emailChanged) changes.push({ path: "ownerEmail", value: email.trim() });
      await api.changeSettings(changes);
      setDone(true);
      saved();
    } catch (error) {
      setTrouble((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="overview-form" onSubmit={save}>
      <div className="overview-grid">
        <label>
          Name
          <input
            value={name}
            autoComplete="name"
            placeholder="Your name"
            onChange={(event) => {
              setName(event.target.value);
              setDone(false);
            }}
          />
        </label>
        <label>
          Email
          <input
            type="email"
            required
            value={email}
            autoComplete="email"
            placeholder="you@example.com"
            onChange={(event) => {
              setEmail(event.target.value);
              setDone(false);
            }}
          />
        </label>
      </div>
      {email.trim() && !emailValid && <p className="bad">Enter a valid email address.</p>}
      <div className="overview-actions">
        <button className="save-primary" type="submit" disabled={!dirty || !emailValid || busy}>
          {busy ? "Saving…" : "Save changes"}
        </button>
        {done && <span className="dim">Saved.</span>}
      </div>
      {trouble && <p className="bad">{trouble}</p>}
    </form>
  );
}

/** First password setup when the server currently opens only with a link. */
function First({ done }: { done: () => void }) {
  const [password, setPassword] = useState("");
  const [trouble, setTrouble] = useState("");

  async function set(event: React.FormEvent) {
    event.preventDefault();
    setTrouble("");
    try {
      await api.setup(password);
      done();
    } catch (error) {
      setTrouble((error as Error).message);
    }
  }

  return (
    <form className="row" onSubmit={set}>
      <input
        type="password"
        autoComplete="new-password"
        minLength={8}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        placeholder="At least 8 characters"
        aria-label="Password"
      />
      <button className="small" type="submit" disabled={password.length < 8}>
        Set password
      </button>
      {trouble && <p className="bad">{trouble}</p>}
    </form>
  );
}

/** Update login email (required) and/or password, given the current password. */
function Change({ loginEmail, hasLoginEmail, done }: { loginEmail: string; hasLoginEmail: boolean; done: () => void }) {
  const [current, setCurrent] = useState("");
  const [email, setEmail] = useState(loginEmail);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [trouble, setTrouble] = useState("");

  useEffect(() => setEmail(loginEmail), [loginEmail]);

  const trimmedEmail = email.trim().toLowerCase();
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail);
  const emailChanged = !hasLoginEmail ? Boolean(trimmedEmail) : trimmedEmail !== loginEmail.trim().toLowerCase();
  const ready = Boolean(current) && emailValid && (emailChanged || Boolean(password)) && password === again && (!password || password.length >= 8);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!ready) return;
    setTrouble("");
    try {
      await api.changeAccount(current, {
        ...(emailChanged ? { name: trimmedEmail } : {}),
        ...(password ? { password } : {}),
      });
      done();
    } catch (error) {
      setTrouble((error as Error).message);
    }
  }

  return (
    <form className="fields" onSubmit={save}>
      <label>
        Login email
        <input
          type="email"
          required
          value={email}
          autoComplete="username"
          placeholder="you@example.com"
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
      <label>
        New password
        <input
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="Leave empty to keep current"
        />
      </label>
      {password && (
        <label>
          Confirm new password
          <input type="password" autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} />
        </label>
      )}
      <label>
        Current password
        <input type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} />
      </label>
      {email.trim() && !emailValid && <p className="bad">Enter a valid email address.</p>}
      {password && password.length < 8 && <p className="dim">At least 8 characters.</p>}
      {password && again && password !== again && <p className="bad">Passwords do not match.</p>}
      <div>
        <button className="save-primary" type="submit" disabled={!ready}>
          Update
        </button>
      </div>
      {trouble && <p className="bad">{trouble}</p>}
    </form>
  );
}
