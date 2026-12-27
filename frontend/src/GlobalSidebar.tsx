import { ChevronsRight, PanelRightOpen, Plus, UserRound } from "lucide-react";
import { Brand } from "./Brand";
import type { Session } from "./Sidebar";
import { primaryLinks } from "./landing/navigation";
type Props = {
  session?: Session;
  path: string;
  mobile: boolean;
  compact: boolean;
  toggleRail: () => void;
  show: (title: string) => void;
  navigate: (path: string) => void;
};
export function GlobalSidebar({
  session,
  path,
  mobile,
  compact,
  toggleRail,
  show,
  navigate,
}: Props) {
  function nav() {
    return primaryLinks.map(({ title: name, href, icon: Icon, future }) => {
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
              compact ? "باز کردن نوار پورتال" : "جمع کردن نوار پورتال"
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
      <nav className="side-scroll" aria-label="بخش‌های پورتال">
        {nav()}
      </nav>
      {!session && (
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
