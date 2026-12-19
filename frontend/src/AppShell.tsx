import {
  lazy,
  Suspense,
  useEffect,
  useState,
  type ReactNode,
  type MouseEvent,
} from "react";
import {
  Activity,
  ChartColumn,
  ChevronLeft,
  CircleUserRound,
  Menu,
  LogIn,
  Search,
} from "lucide-react";
import { Brand, Dialog, useMedia } from "./ui";
import { ThemeToggle } from "./ThemeToggle";
import { AccountMenu, type Session } from "./Sidebar";
import { brand } from "./Brand";
import { GlobalSidebar } from "./GlobalSidebar";
import { stored, persist } from "./shellPreferences";
import { SiteSearch } from "./landing/SiteSearch";

import { models } from "./catalog/data";

import "./shell.css";

const PublicPortal = lazy(() =>
  import("./landing/PublicPortal").then((m) => ({ default: m.PublicPortal })),
);
function pageTitle(path: string) {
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
  theme: "dark" | "light";
  toggle: () => void;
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
              پس از ورود، «گفتگوی تازه» را بزنید، مدل را انتخاب و پیام خود را
              ارسال کنید. گفتگوهای اخیر در تاریخچه در دسترس‌اند.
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
  theme,
  toggle,
  session,
  title,
  processing,
  collapsed,
  onCollapse,
  children,
}: Props) {
  const [guestRail, rail] = useState(() => stored("portal-rail"));
  const [drawer, open] = useState(false),
    [account, menu] = useState(false),
    [notice, info] = useState(""),
    [search, showSearch] = useState(false);

  const mobile = useMedia("(max-width: 900px)");

  const compact = !mobile && (collapsed ?? guestRail);
  const chat = path === "/chat";
  const page = chat ? "گفتگو" : pageTitle(path);
  const heading = chat ? title : page;
  useEffect(() => {
    document.title = page + " | " + brand.organization;
    open(false);
    info("");
    menu(false);
    showSearch(false);
  }, [path, page]);
  useEffect(() => {
    if (!mobile) open(false);
  }, [mobile]);
  function navigate(href: string) {
    open(false);
    showSearch(false);
    info("");
    menu(false);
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
    showSearch(false);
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
      closeDrawer={() => open(false)}
      showAccount={() => menu(true)}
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
              title={chat ? "گفتگوهای من" : "منوی پورتال"}
              onClose={() => open(false)}
            >
              {sidebar}
            </Dialog>
          )
        : sidebar}
      <div className="workspace">
        <GlobalHeader
          path={path}
          theme={theme}
          toggle={toggle}
          go={navigate}
          session={session}
          title={heading}
          processing={processing}
          mobile={mobile}
          showAccount={() => menu(true)}
          showDrawer={() => open(true)}
          showSearch={() => showSearch(true)}
          show={show}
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
            <PublicPortal key={path} path={path} notice={info} />
          </Suspense>
        )}
        {children}
      </div>
      {notice && <InfoDialog title={notice} close={() => info("")} />}
      {search && (
        <Dialog title="جستجو در سایت" onClose={() => showSearch(false)}>
          <div className="search-dialog">
            <SiteSearch go={navigate} notice={show} />
          </div>
        </Dialog>
      )}
      {account && session && (
        <AccountMenu
          {...session}
          close={() => menu(false)}
          onSettings={() => navigate("/settings/")}
          onReport={() => {
            session.onReport();
            navigate("/chat");
          }}
        />
      )}
    </div>
  );
}

function GlobalHeader({
  path,
  theme,
  toggle,
  go: navigate,
  session,
  title: heading,
  processing,
  mobile,
  showAccount,
  showDrawer,
  showSearch,
  show,
}: ShellProps &
  Pick<Props, "session" | "title" | "processing"> & {
    mobile: boolean;
    showAccount: () => void;
    showDrawer: () => void;
    showSearch: () => void;
    show: (title: string) => void;
  }) {
  const small = useMedia("(max-width: 650px)");
  const chat = path === "/chat";
  function accountButton() {
    return session ? (
      <button
        className="icon shell-avatar"
        aria-haspopup="dialog"
        aria-label="منوی حساب کاربری"
        title={session.user.username}
        onClick={showAccount}
      >
        <CircleUserRound />
      </button>
    ) : (
      <a className="button account-link" aria-label="ورود به حساب" href="/chat">
        <LogIn />
        <bdi>ورود به حساب</bdi>
      </a>
    );
  }
  return (
    <header className="workspace-head portal-bar">
      {mobile && (
        <button
          className="icon"
          aria-label={chat ? "باز کردن گفتگوها" : "باز کردن منوی پورتال"}
          onClick={showDrawer}
        >
          <Menu />
        </button>
      )}
      <div className="crumb">
        {!small && (
          <>
            <span>{chat ? "فضای کار" : brand.product}</span>
            <ChevronLeft />
          </>
        )}
        {chat ? (
          <h1 dir="auto">{heading}</h1>
        ) : (
          <strong dir="auto">{heading}</strong>
        )}
      </div>
      {!small && !chat && <SiteSearch key={path} notice={show} go={navigate} />}
      <div className="header-actions">
        {processing && (
          <span className="live-state">
            <Activity />
            در حال پاسخ
          </span>
        )}
        {(chat || small) && (
          <button
            className="icon"
            aria-label="جستجو در سایت"
            onClick={showSearch}
          >
            <Search />
          </button>
        )}
        {chat && (
          <button
            className="icon"
            onClick={session?.onReport}
            aria-label="گزارش مصرف"
            title="گزارش مصرف"
          >
            <ChartColumn />
          </button>
        )}
        <ThemeToggle theme={theme} toggle={toggle} />
        {!chat && session && !small && (
          <a className="resume" href="/chat">
            <bdi>{session.user.username}</bdi>
          </a>
        )}
        {accountButton()}
      </div>
    </header>
  );
}
