import { money } from "./credit";
import { ThemeSettings } from "./ThemeToggle";
import { historyGroups } from "./preferences";
import { useEffect, useId, useRef, useState } from "react";
import {
  Activity,
  CircleUserRound,
  ChevronDown,
  History,
  Settings,
  Ellipsis,
  Pin,
  Download,
  ChartColumn,
  LogOut,
  MessageSquare,
  Search,
  Wallet,
  KeyRound,
} from "lucide-react";
import type { Conversation, User } from "./types";
import type { useHistory } from "./useHistory";
import { Dialog } from "./ui";

function Quota({ user }: { user: User }) {
  return (
    <section
      className="quota"
      aria-label="اعتبار حساب"
      data-warning={user.credit_available_rial <= 0}
    >
      <div className="line">
        <strong>
          <Wallet /> اعتبار قابل استفاده
        </strong>
        <b>{money(user.credit_available_rial)}</b>
      </div>
      {user.credit_reserved_rial > 0 && (
        <small>در حال پردازش {money(user.credit_reserved_rial)}</small>
      )}
    </section>
  );
}

export type Session = {
  themeChoice: "light" | "dark" | "system";
  selectTheme: (v: "light" | "dark" | "system") => void;
  onReport: () => void;
  user: User;
  history: ReturnType<typeof useHistory>;
  activeId: number;
  busy: (id: number, listed?: boolean) => boolean;
  onNew: () => void;
  onOpen: (id: number) => void;
  onManage: (c: Conversation) => void;
  onLogout: () => void;
  loggingOut: boolean;
};

function ConversationHistory({
  history,
  activeId,
  busy,
  onOpen,
  onManage,
}: Session) {
  return (
    <>
      <label className="search">
        <Search />
        <input
          aria-label="جست‌وجوی گفتگوها"
          type="search"
          maxLength={100}
          value={history.query}
          placeholder="جست‌وجوی گفتگوها…"
          onChange={(e) => history.setQuery(e.target.value)}
        />
      </label>
      <nav className="history" aria-label="تاریخچه گفتگو">
        {history.loading ? (
          <div
            className="skeleton"
            role="status"
            aria-label="در حال دریافت تاریخچه"
          >
            <i />
            <i />
            <i />
          </div>
        ) : (
          historyGroups(history.items).map(([group, rows]) => (
            <section key={group}>
              <h2 className="section-label">
                {group === "سنجاق‌شده" && <Pin />}
                {group}
              </h2>
              {rows.map((c) => (
                <div
                  className={
                    "history-row" + (c.id === activeId ? " current" : "")
                  }
                  key={c.id}
                >
                  <button
                    title={c.title}
                    aria-label={c.title}
                    aria-description={
                      busy(c.id, c.is_processing) ? "در حال پردازش" : undefined
                    }
                    className="history-link"
                    aria-current={c.id === activeId ? "page" : undefined}
                    onClick={() => onOpen(c.id)}
                  >
                    {busy(c.id, c.is_processing) ? (
                      <Activity className="pulse" aria-label="در حال پردازش" />
                    ) : (
                      <MessageSquare />
                    )}
                    <bdi>{c.title}</bdi>
                  </button>
                  <button
                    className="icon"
                    aria-label={"مدیریت گفتگو " + c.title}
                    title="عملیات گفتگو"
                    onClick={() => onManage(c)}
                  >
                    <Ellipsis />
                  </button>
                </div>
              ))}
            </section>
          ))
        )}
        {!history.loading && !history.error && !history.items.length && (
          <p className="muted">
            {history.query
              ? "گفتگویی با این عنوان پیدا نشد."
              : "پس از اولین ارسال، گفتگو اینجا ذخیره می‌شود."}
          </p>
        )}
        {history.error && (
          <p role="alert">
            {history.error}{" "}
            <button onClick={history.refresh}>تلاش دوباره</button>
          </p>
        )}
        {history.next && (
          <button disabled={history.paging} onClick={history.more}>
            گفتگوهای بیشتر
          </button>
        )}
      </nav>
    </>
  );
}
export function AccountMenu({
  session,
  navigate,
}: {
  session: Session;
  navigate: (path: string) => void;
}) {
  const { user, themeChoice, selectTheme } = session;
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<"history" | "settings" | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <div
      className="account-menu"
      ref={root}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          close();
        }
      }}
    >
      <button
        className="account-trigger"
        ref={trigger}
        aria-label={"منوی حساب کاربری " + user.username}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title={user.username}
        onClick={() => {
          setSection(null);
          setOpen(!open);
        }}
      >
        <CircleUserRound />
        <bdi>{user.username}</bdi>
        <ChevronDown className="account-chevron" />
      </button>
      {open && (
        <dialog
          open
          id={id}
          className="account-panel"
          aria-label="حساب و تنظیمات"
        >
          <strong className="account-name">
            <bdi>{user.username}</bdi>
          </strong>
          <Quota user={user} />
          <button
            autoFocus
            aria-expanded={section === "history"}
            onClick={() => setSection(section === "history" ? null : "history")}
          >
            <History />
            تاریخچه گفتگوها
            <ChevronDown className="account-chevron" />
          </button>
          {section === "history" && (
            <div className="history-section">
              <ConversationHistory
                {...session}
                onOpen={(id) => {
                  close();
                  session.onOpen(id);
                  navigate("/chat");
                }}
                onManage={(item) => {
                  close();
                  session.onManage(item);
                }}
              />
            </div>
          )}
          <button
            onClick={() => {
              close();
              session.onReport();
              navigate("/chat");
            }}
          >
            <ChartColumn />
            گزارش مصرف حساب
          </button>
          <button
            onClick={() => {
              close();
              navigate("/api-keys/");
            }}
          >
            <KeyRound />
            کلیدهای API من
          </button>
          {user.is_staff ? (
            <button
              onClick={() => {
                close();
                navigate("/settings/");
              }}
            >
              <Settings />
              تنظیمات
            </button>
          ) : (
            <button
              aria-expanded={section === "settings"}
              onClick={() =>
                setSection(section === "settings" ? null : "settings")
              }
            >
              <Settings />
              تنظیمات
              <ChevronDown className="account-chevron" />
            </button>
          )}
          {(user.is_staff || section === "settings") && (
            <ThemeSettings choice={themeChoice} select={selectTheme} />
          )}
          <button
            className="danger-text"
            disabled={session.loggingOut}
            onClick={session.onLogout}
          >
            <LogOut />
            خروج از حساب
          </button>
        </dialog>
      )}
    </div>
  );
}

export function ManageConversation({
  item,
  busy,
  onRename,
  onPin,
  onExport,
  onRemove,
  close,
}: {
  item: Conversation;
  busy: boolean;
  onPin: () => Promise<void>;
  onExport: () => Promise<void>;
  onRename: (title: string) => Promise<void>;
  onRemove: () => Promise<void>;
  close: () => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function action(run: () => Promise<void>) {
    if (saving) return;
    setSaving(true);
    try {
      await run();
      close();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      if (deleting) await onRemove();
      else await onRename(title.trim());
      close();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  return (
    <Dialog
      title={deleting ? "حذف گفتگو" : "مدیریت گفتگو"}
      onClose={() => {
        if (!saving) close();
      }}
    >
      <form onSubmit={submit} className="dialog-form">
        {!deleting && (
          <div className="conversation-actions">
            <button
              type="button"
              disabled={saving}
              onClick={() => action(onPin)}
            >
              <Pin />
              {item.pinned ? "برداشتن سنجاق" : "سنجاق گفتگو"}
            </button>
            <button
              type="button"
              disabled={saving || busy}
              onClick={() => action(onExport)}
            >
              <Download />
              دریافت متن گفتگو
            </button>
          </div>
        )}
        {deleting ? (
          <p>
            گفتگوی «{item.title}» و پیام‌های آن حذف شوند؟ امکان بازگرداندن آن‌ها
            وجود ندارد.
          </p>
        ) : (
          <label>
            عنوان گفتگو
            <input
              maxLength={100}
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="line">
          <button
            type="button"
            className={deleting ? "" : "danger-text"}
            disabled={saving || (!deleting && busy)}
            onClick={() => setDeleting(!deleting)}
          >
            {deleting ? "بازگشت" : "حذف گفتگو"}
          </button>
          <button
            className={deleting ? "danger" : "primary"}
            disabled={saving || (deleting ? busy : !title.trim())}
          >
            {deleting ? "تأیید حذف" : "ذخیرهٔ عنوان"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
