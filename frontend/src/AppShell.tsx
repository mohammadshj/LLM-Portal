import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type ReactNode,
  type MouseEvent,
} from "react";
import { Activity, ChevronLeft, Menu, LogIn } from "lucide-react";
import { Brand, Dialog, useMedia } from "./ui";
import { AccountMenu, type Session } from "./Sidebar";
import { brand } from "./Brand";
import { GlobalSidebar } from "./GlobalSidebar";
import { GlobalFooter } from "./landing/GlobalFooter";
import { stored, persist } from "./shellPreferences";

import { models } from "./catalog/data";

import "./shell.css";

const MyKeys = lazy(() => import("./gateway/MyKeys"));
const PublicPortal = lazy(() =>
  import("./landing/PublicPortal").then((m) => ({ default: m.PublicPortal })),
);
function pageTitle(path: string) {
  if (path === "/api-keys") return "کلیدهای API من";
  return path === "/"
    ? "صفحه اصلی"
    : path === "/medical-models"
      ? "مدل‌های زبانی پزشکی"
      : models.find((m) => path === "/medical-models/" + m.slug)?.name ||
        "صفحه پیدا نشد";
}

export type ShellProps = {
  path: string;
  go: (to: string) => void;
};
type Props = ShellProps & {
  session?: Session;
  title?: string;
  processing?: boolean;
  collapsed?: boolean;
  onCollapse?: (state: boolean) => void;
  children?: ReactNode;
};

function InfoDialog({ title, close }: { title: string; close: () => void }) {
  return (
    <Dialog title={title} onClose={close}>
      <div className="dialog-form help-copy">
        {title === "درباره ما" ? (
          <>
            <Brand />
            <p>
              {brand.product} محصول {brand.organization} است. در این پورتال
              می‌توانید منابع و مشخصات مدل‌های پزشکی را بخوانید و با مدل‌های
              مجاز حساب خود گفتگو کنید.
            </p>
          </>
        ) : title === "راهنما" ? (
          <>
            <h3>چطور شروع کنم؟</h3>
            <p>
              برای مشاهدهٔ شناسنامه و مقاله‌ها، «مدل‌های زبانی پزشکی» را باز
              کنید. دکمهٔ گفتگو فقط زمانی ظاهر می‌شود که همان نسخهٔ مدل برای حساب
              شما در دسترس باشد.
            </p>
            <h3>چطور گفتگو کنم؟</h3>
            <p>
              پس از ورود، «گفتگوی تازه» را بزنید و روی کارت مدل دلخواه کلیک کنید.
              همهٔ پیام‌های این گفتگو به همان مدل ارسال می‌شوند. برای استفاده از
              مدل دیگر، گفتگوی تازه‌ای شروع کنید.
            </p>
            <p>
              اطلاعات هویتی بیمار را وارد نکنید. پاسخ مدل جایگزین نظر پزشک نیست.
            </p>
          </>
        ) : title === "تماس با ما" ? (
          <>
            <p>
              برای دریافت حساب یا پیگیری دسترسی با مدیر سامانه در سازمان خود
              تماس بگیرید.
            </p>
            <small>
              اطلاعات تماس عمومی {brand.organization} در پورتال ثبت نشده است.
            </small>
          </>
        ) : (
          <p>به‌زودی</p>
        )}
      </div>
    </Dialog>
  );
}
export function AppShell({
  path,
  go,
  session,
  title,
  processing,
  collapsed,
  onCollapse,
  children,
}: Props) {
  const [guestRail, rail] = useState(() => stored("portal-rail"));
  const [drawer, open] = useState(false),
    [notice, info] = useState("");

  const mobile = useMedia("(max-width: 900px)");

  const compact = !mobile && (collapsed ?? guestRail);
  const chat = path === "/chat";
  const page = chat ? "گفتگو" : pageTitle(path);
  const heading = chat ? title : page;
  useEffect(() => {
    document.title = page + " | " + brand.organization;
    open(false);
    info("");
  }, [path, page]);
  useEffect(() => {
    if (!mobile) open(false);
  }, [mobile]);
  function navigate(href: string) {
    open(false);
    info("");
    go(href);
  }
  function intercept(event: MouseEvent) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    const a = (event.target as Element).closest("a");
    if (
      !(a instanceof HTMLAnchorElement) ||
      a.closest(".markdown") ||
      a.target ||
      a.hasAttribute("download") ||
      a.origin !== location.origin ||
      a.hash ||
      !/^\/(?:chat|medical-models(?:\/[^/]+)?)?\/?$/.test(a.pathname)
    )
      return;
    event.preventDefault();
    navigate(a.pathname + a.search);
  }
  function toggleRail() {
    if (onCollapse) onCollapse(!compact);
    else {
      rail(!compact);
      persist("portal-rail", !compact);
    }
  }
  function show(title: string) {
    open(false);
    info(title);
  }
  const sidebar = (
    <GlobalSidebar
      path={path}
      mobile={mobile}
      compact={compact}
      session={session}
      toggleRail={toggleRail}
      navigate={navigate}
      show={show}
    />
  );
  return (
    <div
      className={"app portal-shell" + (!chat ? " medical-portal" : "")}
      onClick={intercept}
      data-collapsed={compact}
    >
      <a className="portal-skip" href="#portal-content">
        رفتن به محتوای اصلی
      </a>
      {mobile
        ? drawer && (
            <Dialog
              drawer
              title="منوی پورتال"
              onClose={() => open(false)}
            >
              {sidebar}
            </Dialog>
          )
        : sidebar}
      <div className="workspace">
        <GlobalHeader
          path={path}
          go={navigate}
          session={session}
          title={heading}
          processing={processing}
          mobile={mobile}
          showDrawer={() => open(true)}
        />
        {!chat && (
          <Suspense
            fallback={
              <main className="portal-content" id="portal-content">
                <div
                  className="skeleton"
                  role="status"
                  aria-label="در حال دریافت صفحه"
                >
                  <i />
                  <i />
                  <i />
                </div>
              </main>
            }
          >
            {path === "/api-keys" && session ? (
              <MyKeys />
            ) : (
              <PublicPortal key={path} path={path} notice={info} />
            )}
          </Suspense>
        )}
        {children}
        {chat && <GlobalFooter compact notice={info} />}
      </div>
      {notice && <InfoDialog title={notice} close={() => info("")} />}
    </div>
  );
}

function GlobalHeader({
  path,
  go,
  session,
  title: heading,
  processing,
  mobile,
  showDrawer,
}: ShellProps &
  Pick<Props, "session" | "title" | "processing"> & {
    mobile: boolean;
    showDrawer: () => void;
  }) {
  const chat = path === "/chat";
  const detail = path.startsWith("/medical-models/");
  return (
    <header className="workspace-head portal-bar">
      {mobile && (
        <button
          className="icon"
          aria-label="باز کردن منوی پورتال"
          onClick={showDrawer}
        >
          <Menu />
        </button>
      )}
      <nav className="crumb" aria-label="مسیر صفحه">
        <a href="/" aria-current={path === "/" ? "page" : undefined}>
          {pageTitle("/")}
        </a>
        {(detail || path === "/medical-models") && (
          <>
            <ChevronLeft aria-hidden="true" />
            <a
              href={"/medical-models" + (detail ? location.search : "")}
              aria-current={detail ? undefined : "page"}
            >
              {pageTitle("/medical-models")}
            </a>
          </>
        )}
        {path !== "/" && path !== "/medical-models" && (
          <>
            <ChevronLeft aria-hidden="true" />
            {chat ? (
              <h1 dir="auto" aria-current="page">
                {heading}
              </h1>
            ) : (
              <strong dir="auto" aria-current="page">
                {heading}
              </strong>
            )}
          </>
        )}
      </nav>
      <div className="header-actions">
        {processing && (
          <span className="live-state">
            <Activity />
            در حال پاسخ
          </span>
        )}
        {session ? (
          <AccountMenu key={path} session={session} navigate={go} />
        ) : (
          <a className="button account-link" aria-label="ورود به حساب" href="/chat">
            <LogIn />
            <bdi>ورود به حساب</bdi>
          </a>
        )}
      </div>
    </header>
  );
}
