import { Settings } from "lucide-react";
import { useEffect, useState } from "react";
import { Menu, UserRound } from "lucide-react";
import { Brand, Dialog, useMedia } from "../ui";
import { ThemeToggle } from "../ThemeToggle";
import type { User } from "../types";
import brand from "../../public/brand/settings.json";
import { CatalogPage } from "../catalog/CatalogPage";
import { DetailPage, MissingPage } from "../catalog/DetailPage";
import { models } from "../catalog/data";
import { HomePage } from "./HomePage";
import { SiteSearch } from "./SiteSearch";
import { navigation } from "./navigation";
import "./portal.css";

export function PublicPortal({
  path,
  user,
  loading,
  theme,
  toggle,
}: {
  path: string;
  user: User | null;
  loading: boolean;
  theme: "light" | "dark";
  toggle: () => void;
}) {
  const [notice, setNotice] = useState("");
  const [drawer, setDrawer] = useState(false);
  const compact = useMedia("(max-width: 900px)");
  const home = path === "/",
    catalog = path === "/medical-models";
  const model = models.find((m) => path === "/medical-models/" + m.slug);
  const pageTitle = home
    ? "مدل‌های هوش مصنوعی حوزه پزشکی"
    : catalog
      ? "مدل‌های زبانی پزشکی"
      : model?.name || "صفحه پیدا نشد";
  useEffect(() => {
    document.title = pageTitle + " | " + brand.organization;
  }, [pageTitle]);
  const sidebar = (
    <aside className="sidebar portal-sidebar">
      <div className="brand-row">
        <a className="brand-home" href="/" aria-label="صفحه اصلی پورتال">
          <Brand />
        </a>
      </div>
      <nav className="portal-nav" aria-label="بخش‌های پورتال">
        {navigation.map(({ title, icon: Icon, href }) => {
          const current =
            href === "/"
              ? home
              : href === "/medical-models" && (catalog || !!model);
          const label = (
            <>
              <Icon />
              {title}
            </>
          );
          return href ? (
            <a
              key={title}
              className={current ? "history-row current" : "history-row"}
              aria-current={current ? "page" : undefined}
              href={href}
            >
              {label}
            </a>
          ) : (
            <button
              key={title}
              className="history-row"
              onClick={() => {
                setDrawer(false);
                setNotice(title);
              }}
            >
              {label}
            </button>
          );
        })}
      </nav>
    </aside>
  );
  return (
    <div className="app medical-portal">
      <a className="portal-skip" href="#portal-content">
        رفتن به محتوای اصلی
      </a>
      {!compact && sidebar}
      {drawer && compact && (
        <Dialog drawer title="منوی پورتال" onClose={() => setDrawer(false)}>
          {sidebar}
        </Dialog>
      )}
      <div className="workspace">
        <header className="workspace-head portal-bar">
          {compact && (
            <button
              className="icon"
              aria-label="باز کردن منوی پورتال"
              onClick={() => setDrawer(true)}
            >
              <Menu />
            </button>
          )}
          <SiteSearch notice={setNotice} />
          <div className="header-actions">
            {user?.is_staff && (
              <a
                className="icon"
                href="/settings/"
                aria-label="تنظیمات"
                title="تنظیمات"
              >
                <Settings />
              </a>
            )}
            <ThemeToggle theme={theme} toggle={toggle} />
            <a className="button account-link" href="/chat">
              <UserRound />
              <bdi>
                {user?.username || (loading ? "حساب کاربری" : "ورود به حساب")}
              </bdi>
            </a>
          </div>
        </header>
        <main
          id="portal-content"
          tabIndex={-1}
          className={home ? "portal-content home-content" : "portal-content"}
        >
          {home ? (
            <HomePage notice={setNotice} />
          ) : catalog ? (
            <CatalogPage />
          ) : model ? (
            <DetailPage model={model} />
          ) : (
            <MissingPage />
          )}
        </main>
      </div>
      {notice && (
        <Dialog title={notice} onClose={() => setNotice("")}>
          <p className="coming-soon">به‌زودی</p>
        </Dialog>
      )}
    </div>
  );
}
