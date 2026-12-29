import { adminSection } from "./routes";
import { lazy, Suspense, useEffect, useState } from "react";
import {
  Coins,
  KeyRound,
  LayoutDashboard,
  Blocks,
  Boxes,
  Users,
  ShieldCheck,
  Wallet,
  ChartColumn,
  ReceiptText,
  SlidersHorizontal,
  History,
  Menu,
  ChevronLeft,
  ArrowRight,
  UserCircle,
  LogOut,
  CheckCircle2,
  ExternalLink,
} from "lucide-react";
import { Brand, Dialog, useMedia } from "../ui";
import { ThemeToggle } from "../ThemeToggle";
import { api, refreshCsrf } from "../api";
import type { User } from "../types";
import { AdminContext, Loading, type LinkTo } from "./common";
import "../providers.css";
import "./admin.css";
const Exchange = lazy(() => import("./Exchange"));
const Keys = lazy(() => import("../gateway/Keys"));
const Reports = lazy(() => import("../gateway/Reports"));
const Providers = lazy(() => import("../Providers"));
const Models = lazy(() => import("./Models"));
const People = lazy(() => import("./People"));
const Overview = lazy(() => import("./Overview"));
const Usage = lazy(() =>
  import("../UsageReport").then((m) => ({ default: m.UsageReport })),
);
const sections = [
  ["", "پیشخوان", LayoutDashboard],
  ["providers", "سرویس‌ها", Blocks],
  ["models", "مدل‌ها", Boxes],
  ["users", "کاربران", Users],
  ["access", "گروه‌ها و دسترسی‌ها", ShieldCheck],
  ["api-keys", "مدیریت کلیدهای API", KeyRound],
  ["billing", "مدیریت اعتبار", Wallet],
  ["usage", "گزارش مصرف", ChartColumn],
  ["transactions", "تراکنش‌ها", ReceiptText],
  ["api-usage", "گزارش API", ChartColumn],
  ["exchange-rate", "مدیریت نرخ ارز", Coins],
  ["system", "تنظیمات سامانه", SlidersHorizontal],
  ["logs", "گزارش فعالیت", History],
] as const;
export default function AdminLayout({
  user,
  theme,
  toggle,
  navigate,
  route,
  logout,
}: {
  user: User;
  theme: "light" | "dark";
  toggle: () => void;
  navigate: LinkTo;
  route: string;
  logout: () => void;
}) {
  const key = adminSection(new URL(route).pathname);
  const section = sections.find(([id]) => id === key);
  const mobile = useMedia("(max-width: 1000px)");
  const [drawer, open] = useState(false),
    [account, menu] = useState(false),
    [message, notify] = useState(""),
    [error, fail] = useState("");
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => notify(""), 3200);
    return () => clearTimeout(t);
  }, [message]);
  useEffect(() => {
    open(false);
    menu(false);
    document.getElementById("adm-title")?.focus();
    const old = document.title;
    document.title = (section?.[1] || "تنظیمات") + " · LLM Portal";
    return () => {
      document.title = old;
    };
  }, [route, section, mobile]);
  function go(url: string) {
    open(false);
    menu(false);
    navigate(url);
  }
  async function exit() {
    try {
      await api("auth/logout/", "POST");
      logout();
      await refreshCsrf();
    } catch (e) {
      fail((e as Error).message);
    }
  }
  const side = (
    <aside className="adm-side">
      <a href="/" aria-label="صفحه اصلی">
        <Brand />
      </a>
      <nav aria-label="بخش‌های مدیریت">
        {sections.map(([id, label, Icon], i) => {
          const href = "/settings/" + (id ? id + "/" : "");
          return (
            <div key={id}>
              {[0, 3, 6, 10].includes(i) && (
                <small>
                  {
                    { 0: "مدیریت", 3: "حساب‌ها", 6: "امور مالی", 10: "سامانه" }[
                      i
                    ]
                  }
                </small>
              )}
              <a
                href={href}
                aria-current={key === id ? "page" : undefined}
                onClick={(e) => {
                  if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
                    e.preventDefault();
                    go(href);
                  }
                }}
              >
                <Icon />
                {label}
              </a>
            </div>
          );
        })}
      </nav>
      <a href="/admin/" target="_blank" rel="noreferrer">
        مدیریت پشتیبان Django <ExternalLink />
      </a>
    </aside>
  );
  const title = section?.[1] || "صفحه پیدا نشد";
  return (
    <AdminContext.Provider value={{ go, notify }}>
      <div className="admin-root">
        {mobile
          ? drawer && (
              <Dialog title="مدیریت سامانه" drawer onClose={() => open(false)}>
                {side}
              </Dialog>
            )
          : side}
        <div className="adm-main">
          <header className="adm-header">
            {mobile && (
              <button
                className="icon"
                aria-label="باز کردن منوی مدیریت"
                onClick={() => open(true)}
              >
                <Menu />
              </button>
            )}
            <nav aria-label="مسیر صفحه">
              <button onClick={() => go("/settings/")}>تنظیمات</button>
              <ChevronLeft />
              <h1 tabIndex={-1} id="adm-title">
                {title}
              </h1>
            </nav>
            <button
              className="adm-chat"
              title="بازگشت به گفتگو"
              aria-label="بازگشت به گفتگو"
              onClick={() => go("/chat")}
            >
              <ArrowRight />
              <span>بازگشت به گفتگو</span>
            </button>
            <ThemeToggle theme={theme} toggle={toggle} />
            <button
              className="adm-account"
              aria-label="منوی حساب کاربری"
              aria-haspopup="dialog"
              onClick={() => menu(true)}
            >
              <UserCircle />
              <bdi>{user.username}</bdi>
            </button>
          </header>
          <main
            key={route}
            className={
              "adm-body " + (key === "providers" ? "adm-provider" : "")
            }
          >
            <Suspense fallback={<Loading />}>
              {key === "api-keys" ? (
                <Keys />
              ) : key === "api-usage" ? (
                <Reports />
              ) : key === "exchange-rate" ? (
                <Exchange />
              ) : key === "providers" ? (
                <Providers />
              ) : key === "models" ? (
                <Models />
              ) : key === "users" || key === "access" || key === "billing" ? (
                <People mode={key} />
              ) : key === "usage" || key === "transactions" ? (
                <Usage user={user} section={key} />
              ) : section ? (
                <Overview section={section[0]} />
              ) : (
                <p>مسیر مدیریت معتبر نیست.</p>
              )}
            </Suspense>
          </main>
        </div>
        {account && (
          <Dialog title="حساب کاربری" onClose={() => menu(false)}>
            <div className="dialog-form">
              <bdi>{user.username}</bdi>
              <small>مدیر سامانه</small>
              <a href="/admin/password_change/">تغییر رمز عبور من</a>
              <button onClick={exit}>
                <LogOut />
                خروج از حساب
              </button>
              {error && <p role="alert">{error}</p>}
            </div>
          </Dialog>
        )}
        {message && (
          <div className="adm-toast" role="status">
            <CheckCircle2 />
            {message}
          </div>
        )}
      </div>
    </AdminContext.Provider>
  );
}
