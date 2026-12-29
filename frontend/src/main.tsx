import { adminSection } from "./admin/routes";
import { StrictMode, lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, refreshCsrf } from "./api";
import "./style.css";
import { AppShell } from "./AppShell";
import "./design.css";

import type { User } from "./types";
import { Brand, brand } from "./Brand";
import {
  Eye,
  EyeOff,
  ArrowLeft,
  ShieldCheck,
  LoaderCircle,
} from "lucide-react";
import { ThemeSettings, useTheme } from "./ThemeToggle";

const Settings = lazy(() => import("./admin/AdminLayout"));
const Workspace = lazy(() =>
  import("./Workspace").then((module) => ({ default: module.Workspace })),
);

function App() {
  const { theme, toggle, choice, select } = useTheme();
  const [visible, setVisible] = useState(false);
  const [user, setUser] = useState<User | null>(null),
    [loading, setLoading] = useState(true);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [username, setUsername] = useState(""),
    [password, setPassword] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api<User>("auth/me/", "GET", undefined, controller.signal)
      .then(setUser)
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);
  async function login(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("auth/login/", "POST", { username, password });
      setPassword("");
      await refreshCsrf();
      setUser(await api<User>("auth/me/"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const [route, setRoute] = useState(location.href);
  const path = new URL(route).pathname.replace(/\/+$/, "") || "/";
  const admin = adminSection(path) !== null;
  const [worked, setWorked] = useState(false);
  useEffect(() => {
    function navigate() {
      setRoute(location.href);
    }
    window.addEventListener("popstate", navigate);
    return () => window.removeEventListener("popstate", navigate);
  }, []);
  useEffect(() => {
    if (!user) setWorked(false);
    else if (!admin) setWorked(true);
  }, [admin, user]);
  // Notify catalog filters even when only the query string changes.
  function go(to: string, replace = false) {
    if (location.href !== new URL(to, location.href).href) {
      if (replace) history.replaceState(null, "", to);
      else history.pushState(null, "", to);
    }
    window.dispatchEvent(new PopStateEvent("popstate"));
  }
  const legacyReport =
    path === "/" && new URLSearchParams(location.search).has("billing");
  const comparisonRoute = path === "/chat/compare";
  const screen = legacyReport || comparisonRoute ? "/chat" : path;
  const requiresLogin = admin || screen === "/chat" || screen === "/api-keys";
  useEffect(() => {
    if (requiresLogin && !user) {
      document.title = "ورود به پورتال | " + brand.organization;
    } else {
      setVisible(false);
      setPassword("");
      setError("");
    }
  }, [requiresLogin, user]);
  if (!requiresLogin && !user)
    return <AppShell path={screen} go={go} />;
  if (loading)
    return (
      <main className="login">
        <p role="status">در حال اتصال به پورتال…</p>
      </main>
    );
  if (!user)
    return (
      <main className="login">
        <div className="login-shell split-login">
          <section className="login-card">
            <div className="login-toolbar">
              <a
                href="/"
                onClick={(e) => {
                  if (!e.metaKey && !e.ctrlKey) {
                    e.preventDefault();
                    setError("");
                    setPassword("");
                    go("/");
                  }
                }}
              >
                صفحه اصلی
              </a>
              <ThemeSettings choice={choice} select={select} />
            </div>
            <Brand variant="login" />
            <h1>ورود به پورتال</h1>
            <p>برای دسترسی به فضای کار، وارد حساب خود شوید.</p>
            <form onSubmit={login} aria-busy={busy}>
              <label>
                نام کاربری
                <input
                  autoComplete="username"
                  dir="ltr"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </label>
              <label>
                رمز عبور
                <span className="password-field">
                  <input
                    aria-label="رمز عبور"
                    type={visible ? "text" : "password"}
                    autoComplete="current-password"
                    dir="ltr"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="icon"
                    aria-label={
                      visible ? "پنهان کردن رمز عبور" : "نمایش رمز عبور"
                    }
                    aria-pressed={visible}
                    onClick={() => setVisible(!visible)}
                  >
                    {visible ? <EyeOff /> : <Eye />}
                  </button>
                </span>
              </label>
              <button className="primary" disabled={busy}>
                {busy ? (
                  <>
                    <LoaderCircle className="spinning" />
                    در حال ورود…
                  </>
                ) : (
                  <>
                    ورود به پورتال <ArrowLeft />
                  </>
                )}
              </button>
            </form>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <small>
              <ShieldCheck /> حساب کاربری توسط مدیر سامانه ایجاد می‌شود.
            </small>
          </section>
          <div className="login-art" aria-hidden="true">
            <img
              src="/medical/art/assistant.webp"
              width="950"
              height="1187"
              alt=""
              fetchPriority="high"
            />
            <i />
            <i />
          </div>
        </div>
      </main>
    );
  return (
    <>
      {admin &&
        (user.is_staff ? (
          <Suspense fallback={<p role="status">دریافت تنظیمات…</p>}>
            <Settings
              route={route}
              user={user}
              theme={theme}
              toggle={toggle}
              navigate={go}
              logout={() => setUser(null)}
            />
          </Suspense>
        ) : (
          <main className="login">
            <section className="login-card">
              <h1>دسترسی محدود</h1>
              <p role="alert">
                دسترسی به تنظیمات مدیریت برای این حساب مجاز نیست.
              </p>
              <a href="/chat">بازگشت به گفتگو</a>
            </section>
          </main>
        ))}
      {(!admin || worked) && (
        <div hidden={admin}>
          <Suspense
            fallback={
              <main className="login">
                <p role="status">در حال آماده‌سازی فضای گفتگو…</p>
              </main>
            }
          >
            <Workspace
              comparisonRoute={comparisonRoute}
              themeChoice={choice}
              selectTheme={select}
              initialUser={user}
              visible={!admin}
              path={screen}
              go={go}
              onLogout={() => setUser(null)}
            />
          </Suspense>
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
