import { useEffect, useState } from "react";
import { Menu, UserRound } from "lucide-react";
import { Dialog, useMedia } from "../ui";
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
  const compact = useMedia("(max-width: 860px)");
  const home = path === "/",
    catalog = path === "/medical-models";
  const model = models.find((m) => path === "/medical-models/" + m.slug);
  const pageTitle = home
    ? "مدل‌های هوش مصنوعی حوزه پزشکی"
    : catalog
      ? "مدل‌های زبانی پزشکی"
      : model?.name || "صفحه پیدا نشد";
  useEffect(() => {
    document.title = pageTitle + " | احیا درمان هوشمند";
  }, [pageTitle]);
  const nav = (
    <div className="portal-rail">
      <a className="portal-brand" href="/">
        <img src={"/brand/" + brand.symbol} alt="" />
        احیا درمان هوشمند
      </a>
      <nav aria-label="بخش‌های پورتال">
        {navigation.map(({ title, icon: Icon, href }) => {
          const current =
            href === "/"
              ? home
              : href === "/medical-models" && (catalog || !!model);
          return href ? (
            <a
              key={title}
              aria-current={current ? "page" : undefined}
              href={href}
            >
              <Icon />
              {title}
            </a>
          ) : (
            <button
              key={title}
              onClick={() => {
                setDrawer(false);
                setNotice(title);
              }}
            >
              <Icon />
              {title}
            </button>
          );
        })}
      </nav>
      <div className="rail-art" aria-hidden="true" />
    </div>
  );
  return (
    <div className="medical-portal">
      <a className="portal-skip" href="#portal-content">
        رفتن به محتوای اصلی
      </a>
      {!compact && <aside className="portal-sidebar">{nav}</aside>}
      {drawer && compact && (
        <Dialog drawer title="منوی پورتال" onClose={() => setDrawer(false)}>
          {nav}
        </Dialog>
      )}
      <div className="portal-main">
        <header className="portal-bar">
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
          <div className="portal-account">
            <ThemeToggle theme={theme} toggle={toggle} />
            <a className="account-link" href="/chat">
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
