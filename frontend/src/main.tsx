import { adminSection } from "./admin/routes";
import { StrictMode, lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, refreshCsrf } from "./api";
import "./style.css";
import { PublicPortal } from "./landing/PublicPortal";

import type { User } from "./types";
import { Brand } from "./ui";
import { Eye, EyeOff } from "lucide-react";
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
  function go(to: string) {
    history.pushState(null, "", to);
    setRoute(location.href);
  }
  const legacyReport =
    path === "/" && new URLSearchParams(location.search).has("billing");
  if (!admin && path !== "/chat" && !legacyReport)
    return (
      <PublicPortal
        path={path}
        user={user}
        loading={loading}
        theme={theme}
        toggle={toggle}
      />
    );
  if (loading)
    return (
      <main className="login">
        <p role="status">در حال اتصال به پورتال…</p>
      </main>
    );
  if (!user)
    return (
      <main className="login">
        <div className="login-shell">
          <section className="login-card">
            <div className="login-toolbar">
              <a href="/">صفحه اصلی</a>
              <ThemeSettings choice={choice} select={select} />
            </div>
            <Brand variant="login" />
            <h1>ورود به پورتال</h1>
            <p>برای دسترسی به فضای کار، وارد حساب خود شوید.</p>
            <form onSubmit={login}>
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
                    aria-label="نمایش رمز عبور"
                    aria-pressed={visible}
                    onClick={() => setVisible(!visible)}
                  >
                    {visible ? <EyeOff /> : <Eye />}
                  </button>
                </span>
              </label>
              <button className="primary" disabled={busy}>
                {busy ? "در حال ورود…" : "ورود به پورتال ←"}
              </button>
            </form>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <small>حساب کاربری توسط مدیر سامانه ایجاد می‌شود.</small>
          </section>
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
              theme={theme}
              toggle={toggle}
              themeChoice={choice}
              selectTheme={select}
              initialUser={user}
              visible={!admin}
              onSettings={() => go("/settings/")}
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
