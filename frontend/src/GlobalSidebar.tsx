import { useState } from "react";
import { stored, persist } from "./shellPreferences";
import {
  ChevronDown,
  ChevronsRight,
  History,
  PanelRightOpen,
  Plus,
  Settings,
  UserRound,
  CircleUserRound,
} from "lucide-react";
import { Brand } from "./Brand";
import { ConversationHistory, Quota, type Session } from "./Sidebar";
import {
  primaryLinks,
  informationLinks,
  type NavItem,
} from "./landing/navigation";
type Props = {
  session?: Session;
  path: string;
  mobile: boolean;
  compact: boolean;
  toggleRail: () => void;
  closeDrawer: () => void;
  showAccount: () => void;
  show: (title: string) => void;
  navigate: (path: string) => void;
};
export function GlobalSidebar({
  session,
  path,
  mobile,
  compact,
  toggleRail,
  closeDrawer,
  showAccount,
  show,
  navigate,
}: Props) {
  const historyKey = "portal-fold-history:" + session?.user.username;
  const [folded, fold] = useState(() => stored(historyKey));
  function nav(links: NavItem[]) {
    return links.map(({ title: name, href, icon: Icon, future }) => {
      const current =
        href === path ||
        (href === "/medical-models" && path.startsWith(href + "/"));
      const body = (
        <>
          <Icon />
          {!compact && (
            <>
              <span>{name}</span>
              {future && <small>به‌زودی</small>}
            </>
          )}
        </>
      );
      const props = {
        className: "nav-item" + (current ? " current" : ""),
        title: compact ? name : undefined,
        "aria-label": name,
      };
      return href ? (
        <a
          key={name}
          {...props}
          href={href}
          aria-current={current ? "page" : undefined}
        >
          {body}
        </a>
      ) : (
        <button key={name} {...props} onClick={() => show(name)}>
          {body}
        </button>
      );
    });
  }
  return (
    <aside
      className={"sidebar portal-sidebar" + (compact ? " compact" : "")}
      aria-label="نوار پورتال"
    >
      <div className="brand-row">
        <a href="/" className="brand-home" aria-label="صفحه اصلی پورتال">
          <Brand variant={compact ? "icon" : "sidebar"} />
        </a>
        {!mobile && (
          <button
            className="icon"
            aria-label={
              compact ? "باز کردن نوار گفتگوها" : "جمع کردن نوار گفتگوها"
            }
            title={compact ? "باز کردن نوار" : "جمع کردن نوار"}
            onClick={toggleRail}
          >
            {compact ? <PanelRightOpen /> : <ChevronsRight />}
          </button>
        )}
      </div>
      <button
        className="primary new"
        aria-label="گفتگوی تازه"
        title="گفتگوی تازه"
        onClick={() => {
          session?.onNew();
          navigate("/chat");
        }}
      >
        <Plus />
        {!compact && "گفتگوی تازه"}
      </button>
      <div className="side-scroll">
        <nav aria-label="بخش‌های پورتال">{nav(primaryLinks)}</nav>
        {session && (
          <section className="history-section">
            <button
              className="nav-item"
              title="تاریخچه گفتگوها"
              aria-label="تاریخچه گفتگوها"
              aria-expanded={!folded && !compact}
              onClick={() => {
                const next = compact ? false : !folded;
                fold(next);
                persist(historyKey, next);
                if (compact) toggleRail();
              }}
            >
              <History />
              {!compact && (
                <>
                  <span>تاریخچه گفتگوها</span>
                  <ChevronDown className="history-chevron" />
                </>
              )}
            </button>
            {!folded && !compact && (
              <ConversationHistory
                {...session}
                onManage={(c) => {
                  closeDrawer();
                  session.onManage(c);
                }}
                onOpen={(id) => {
                  session.onOpen(id);
                  navigate("/chat");
                }}
              />
            )}
          </section>
        )}
        <nav aria-label="اطلاعات پورتال">
          {nav(informationLinks)}
          {session?.user.is_staff && (
            <button
              className="nav-item"
              aria-label="تنظیمات"
              title="تنظیمات"
              onClick={() => navigate("/settings/")}
            >
              <Settings />
              {!compact && "تنظیمات"}
            </button>
          )}
        </nav>
      </div>
      {session ? (
        <>
          {!compact && <Quota user={session.user} />}
          <button
            className="account"
            title="حساب و تنظیمات"
            aria-label="حساب و تنظیمات"
            aria-haspopup="dialog"
            onClick={() => {
              closeDrawer();
              showAccount();
            }}
          >
            <CircleUserRound />
            {!compact && (
              <span>
                <strong dir="auto">{session.user.username}</strong>
                <small>
                  {session.user.is_staff ? "مدیر سامانه" : "حساب کاربری"}
                </small>
              </span>
            )}
          </button>
        </>
      ) : (
        <a
          className="nav-item side-login"
          aria-label="حساب کاربری"
          title="حساب کاربری"
          href="/chat"
        >
          <UserRound />
          {!compact && "حساب کاربری"}
        </a>
      )}
    </aside>
  );
}
