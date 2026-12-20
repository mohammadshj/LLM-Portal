import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { MessagesSquare, Columns2, CircleAlert } from "lucide-react";
import { api, refreshCsrf } from "./api";
import { ChatComposer } from "./ChatComposer";
import { MessageList } from "./MessageList";
import { ManageConversation } from "./Sidebar";
import { AppShell } from "./AppShell";
import { ChatAccess } from "./catalog/ChatLink";

import { Thread, Welcome, Suggestions } from "./Thread";
import { applyCredit } from "./credit";
import {
  available,
  reconcileSelection,
  readPreferences,
  remember,
  type Mode,
} from "./preferences";

import { downloadChat } from "./exportChat";
import type { User, Model, Conversation, Detail, ChatImage } from "./types";

import { ready } from "./reasoning";
import { useChats } from "./useChats";
import { useHistory } from "./useHistory";

const UsageReport = lazy(() =>
  import("./UsageReport").then((module) => ({ default: module.UsageReport })),
);

export function Workspace({
  theme,
  themeChoice,
  selectTheme,
  toggle,
  initialUser,
  visible,
  path,
  go,
  onLogout,
}: {
  theme: "light" | "dark";
  themeChoice: "light" | "dark" | "system";
  selectTheme: (v: "light" | "dark" | "system") => void;
  toggle: () => void;
  initialUser: User;
  visible: boolean;
  path: string;
  go: (path: string) => void;
  onLogout: () => void;
}) {
  const [user, setUser] = useState(initialUser);
  const comparisonEnabled = user.enable_model_comparison === true;
  const [models, setModels] = useState<Model[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelError, setModelError] = useState("");
  const [retryModels, setRetryModels] = useState(0);
  const [error, setError] = useState("");
  const [quotaStale, setQuotaStale] = useState(false);
  const [report, setReport] = useState(
    new URLSearchParams(location.search).has("billing"),
  );
  const [loggingOut, setLoggingOut] = useState(false);
  const [prefs, setPrefs] = useState(() =>
    readPreferences(initialUser.username),
  );
  const collapsed = prefs.collapsed;
  function setCollapsed(value: boolean) {
    setPrefs((p) => ({ ...p, collapsed: value }));
  }
  useEffect(
    () => remember(initialUser.username, prefs),
    [initialUser.username, prefs],
  );

  const [manage, setManage] = useState<Conversation | null>(null);
  const [notice, setNotice] = useState("");

  const history = useHistory();
  const positions = useRef(new Map<number, { top: number; follow: boolean }>());
  const usageVersion = useRef(0);
  const returning = useRef(false);

  const life = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    life.current = controller;
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(timer);
  }, [notice]);
  const refreshUsage = useCallback(async () => {
    const version = ++usageVersion.current;
    try {
      const data = await api<User>(
        "auth/me/",
        "GET",
        undefined,
        life.current?.signal,
      );
      if (version === usageVersion.current) {
        setUser((old) => ({
          ...applyCredit(old, data),
          is_staff: data.is_staff,
          enable_model_comparison: data.enable_model_comparison,
        }));
        setQuotaStale(false);
      }
    } catch {
      if (version === usageVersion.current && !life.current?.signal.aborted)
        setQuotaStale(true);
    }
  }, []);
  useEffect(() => {
    if (!visible) {
      returning.current = true;
      return;
    }
    if (returning.current) {
      returning.current = false;
      void refreshUsage();
      setRetryModels((v) => v + 1);
    }
    const refresh = () => {
      if (!document.hidden) {
        void refreshUsage();
        setRetryModels((v) => v + 1);
      }
    };
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, [refreshUsage, visible]);
  const chats = useChats(
    history.refresh,
    refreshUsage,
    (snapshot) => setUser((old) => applyCredit(old, snapshot)),
    (ids) =>
      setPrefs((p) => ({
        ...p,
        recent: [...new Set([...ids, ...p.recent])].slice(0, 6),
      })),
    () => setRetryModels((v) => v + 1),
  );
  const { activeId, chat, messages, reconcileModels } = chats;
  useEffect(() => {
    const controller = new AbortController();
    setModelError("");
    api<Model[]>("models/?catalog=1", "GET", undefined, controller.signal)
      .then((catalog) => {
        if (controller.signal.aborted) return;
        const allowed = new Set(
          catalog
            .filter((m) => available(m) || m.pricing_blocked)
            .map((m) => m.id),
        );
        reconcileModels(allowed);
        setPrefs((p) => ({
          ...p,
          chat: reconcileSelection(p.chat, allowed) ?? [],
          compare: reconcileSelection(p.compare, allowed, 2) ?? [],
          recent: reconcileSelection(p.recent, allowed) ?? [],
        }));
        setModels(catalog);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setModelError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setModelsLoading(false);
      });
    return () => controller.abort();
  }, [retryModels, reconcileModels]);

  const chatError = chat.readError || chat.error;
  const active = chat.detail ?? history.items.find((c) => c.id === activeId);
  const processing = chats.busy(activeId);
  const previousModels = useMemo(() => {
    const rows = chat.detail?.messages ?? [];
    const ids: number[] = [];
    for (let i = rows.length - 1; i >= 0 && rows[i].role === "assistant"; i--) {
      if (rows[i].model_id != null) ids.unshift(rows[i].model_id!);
    }
    return ids;
  }, [chat.detail?.messages]);
  const usable = models.filter(available);
  const canCompare = comparisonEnabled && usable.length >= 2;
  const mode = canCompare
    ? (chat.mode ?? (previousModels.length > 1 ? "compare" : "chat"))
    : "chat";
  function choices(target: Mode) {
    const local = target === "chat" ? chat.single : chat.selection;
    if (local)
      return local
        .filter((id) => usable.some((m) => m.id === id))
        .slice(0, target === "chat" ? 1 : 3);
    // Never redirect a draft to another provider when a rate expires.
    const blocked = (ids: number[]) =>
      ids.some((id) => models.some((m) => m.id === id && m.pricing_blocked));
    if (blocked(previousModels)) return [];
    const prior = previousModels.filter((id) =>
      usable.some((m) => m.id === id),
    );
    if (!comparisonEnabled && prior.length) return prior.slice(0, 1);
    if (
      (target === "chat" && prior.length === 1) ||
      (target === "compare" && prior.length >= 2)
    )
      return prior;
    if (blocked(prefs[target])) return [];
    const saved = prefs[target].filter((id) => usable.some((m) => m.id === id));
    return saved.length
      ? saved
      : usable.slice(0, target === "chat" ? 1 : 2).map((m) => m.id);
  }
  const selected = choices(mode);
  function choose(ids: number[], target = mode) {
    chats.setMode(target, ids);
    setPrefs((p) => ({ ...p, [target]: ids }));
  }
  const emptyStage = !chat.loading && !messages.length;
  const selectedModels = selected
    .map((id) => models.find((m) => m.id === id))
    .filter((m): m is Model => !!m);
  function keepScroll() {
    const current = positions.current.get(activeId);
    positions.current.set(activeId, { top: current?.top ?? 0, follow: false });
  }
  function change(action: () => void) {
    setReport(false);
    setError("");
    action();
  }
  function openReport() {
    setReport(true);
  }
  async function logout() {
    setLoggingOut(true);
    try {
      await api("auth/logout/", "POST");
      onLogout();
      await refreshCsrf();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoggingOut(false);
    }
  }
  function prepare(
    text: string,
    modelId?: number | null,
    images?: ChatImage[],
  ) {
    if (images) chats.restoreImages(images);
    chats.setPrompt(text);
    if (modelId && models.some((m) => m.id === modelId))
      choose([modelId], "chat");
    document.getElementById("prompt")?.focus();
  }
  const start = (id: number) => {
    if (!usable.some((m) => m.id === id)) return;
    change(() => {
      if (processing || chat.loading || chat.live || messages.length) {
        chats.newChat(id);
        setPrefs((p) => ({ ...p, chat: [id] }));
      } else choose([id], "chat");
    });
    go("/chat");
  };
  // Keep the catalog context stable while a stream updates in the background.
  const launch = useRef(start);
  useLayoutEffect(() => {
    launch.current = start;
  });
  const access = useMemo(
    () => ({
      models: modelError ? [] : models,
      start: (id: number) => launch.current(id),
    }),
    [models, modelError],
  );
  if (!visible) return null;
  const chatScreen = path === "/chat";
  return (
    <ChatAccess.Provider value={access}>
      <AppShell
        path={path}
        go={go}
        theme={theme}
        toggle={toggle}
        collapsed={collapsed}
        onCollapse={setCollapsed}
        title={report ? "گزارش مصرف" : active?.title || "گفتگوی تازه"}
        processing={processing && !report}
        session={{
          user,
          themeChoice,
          selectTheme,
          onReport: openReport,
          history,
          activeId,
          busy: chats.busy,
          onNew: () => change(() => chats.newChat()),
          onOpen: (id) => change(() => chats.open(id)),
          onManage: setManage,
          onLogout: logout,
          loggingOut,
        }}
      >
        {!chatScreen && error && (
          <div className="toast error" role="alert">
            {error}
          </div>
        )}
        {chatScreen && (
          <main
            className="workspace chat-content"
            id="portal-content"
            tabIndex={-1}
            data-empty={emptyStage && !report}
          >
            {(modelError || error || (!report && chatError)) && (
              <div className="error banner" role="alert">
                <CircleAlert />
                {modelError || error || chatError}
                {modelError ? (
                  <button onClick={() => setRetryModels((v) => v + 1)}>
                    دریافت مدل‌ها
                  </button>
                ) : (
                  activeId > 0 &&
                  !report && (
                    <button onClick={() => chats.open(activeId)}>
                      بازخوانی گفتگو
                    </button>
                  )
                )}
              </div>
            )}
            {quotaStale && (
              <div className="banner">
                آخرین اعتبارٔ تأییدشده نمایش داده می‌شود.{" "}
                <button onClick={refreshUsage}>به‌روزرسانی</button>
              </div>
            )}
            {report ? (
              <div className="report-wrap">
                <button onClick={() => change(() => {})}>
                  بازگشت به گفتگو
                </button>
                <Suspense fallback={<p role="status">در حال دریافت گزارش…</p>}>
                  <UsageReport user={user} />
                </Suspense>
              </div>
            ) : (
              <>
                <div className="chat-stage">
                  {emptyStage && <Welcome comparisonEnabled={canCompare} />}
                  {canCompare && (
                    <div
                      className="mode-switch"
                      role="group"
                      aria-label="حالت گفتگو"
                    >
                      {(["chat", "compare"] as const).map((v) => (
                        <button
                          key={v}
                          disabled={processing}
                          aria-pressed={mode === v}
                          onClick={() => choose(choices(v), v)}
                        >
                          {v === "chat" ? <MessagesSquare /> : <Columns2 />}
                          {v === "chat" ? "گفتگو" : "مقایسه مدل‌ها"}
                        </button>
                      ))}
                    </div>
                  )}
                  {!emptyStage && (
                    <Thread
                      key={"thread-" + activeId}
                      id={activeId}
                      positions={positions.current}
                    >
                      {chat.loading && !messages.length ? (
                        <div
                          className="skeleton"
                          role="status"
                          aria-label="در حال دریافت گفتگو"
                        >
                          <i />
                          <i />
                          <i />
                        </div>
                      ) : (
                        <MessageList
                          actions={{
                            comparisonEnabled,
                            canUseImages:
                              selectedModels.length > 0 &&
                              selectedModels.every((m) => m.accepts_images),
                            canUseModel: (id) =>
                              usable.some((m) => m.id === id),
                            stopModel: async (request, model) => {
                              await api(
                                `conversations/${activeId}/requests/${request}/models/${model}/cancel/`,
                                "POST",
                                {},
                              );
                            },
                            feedback: async (id, value) => {
                              await api(
                                `conversations/${activeId}/messages/${id}/feedback/`,
                                "PUT",
                                { feedback: value },
                              );
                              chats.setFeedback(activeId, id, value);
                            },
                            versions: chat.detail?.versions ?? {},
                            locked: !!(
                              processing ||
                              chat.switching ||
                              chat.loading ||
                              chat.removing ||
                              chat.live
                            ),
                            canUseSelection:
                              selectedModels.length > 0 &&
                              selectedModels.every((m) =>
                                ready(
                                  m.reasoning_profile,
                                  chat.thinking?.[m.id],
                                ),
                              ),
                            selectedNames: selectedModels
                              .map((m) => m.name)
                              .join("، "),
                            save: (revision) => {
                              keepScroll();
                              void chats.send(selectedModels, revision);
                            },
                            select: (anchor, target) => {
                              keepScroll();
                              void chats.switchVersion(anchor, target);
                            },
                          }}
                          messages={messages}
                          retry={processing ? undefined : prepare}
                        />
                      )}
                    </Thread>
                  )}
                  <ChatComposer
                    uploads={chat.uploads ?? []}
                    addImages={(files) => chats.addImages(files, selected)}
                    removeImage={chats.removeImage}
                    limits={user.image_limits}
                    key={"composer-" + activeId}
                    models={models}
                    selected={selected}
                    thinking={chat.thinking}
                    mode={mode}
                    recent={prefs.recent}
                    choose={choose}
                    setThinking={chats.setThinking}
                    prompt={chat.prompt}
                    setPrompt={chats.setPrompt}
                    processing={processing}
                    stopping={!!chat.live?.stopping}
                    locked={
                      !!(
                        chat.loading ||
                        chat.removing ||
                        chat.switching ||
                        (chat.live && !processing)
                      )
                    }
                    modelsLoading={modelsLoading}
                    exhausted={
                      !quotaStale &&
                      user.credit_available_rial === 0 &&
                      selectedModels.some(
                        (m) =>
                          m.input_price_per_million_rial ||
                          m.output_price_per_million_rial,
                      )
                    }
                    send={() => {
                      chats.setMode(mode, selected);
                      void chats.send(selectedModels);
                    }}
                    stop={chats.stop}
                  />
                  {emptyStage && <Suggestions prepare={prepare} />}
                </div>
              </>
            )}
          </main>
        )}
        {manage && (
          <ManageConversation
            key={manage.id}
            item={manage}
            busy={chats.busy(manage.id, manage.is_processing)}
            close={() => setManage(null)}
            onPin={async () => {
              await api(`conversations/${manage.id}/`, "PATCH", {
                pinned: !manage.pinned,
              });
              history.refresh();
              setNotice(
                manage.pinned ? "سنجاق برداشته شد." : "گفتگو سنجاق شد.",
              );
            }}
            onExport={async () =>
              downloadChat(await api<Detail>(`conversations/${manage.id}/`))
            }
            onRename={async (title) => {
              const saved = await api<Conversation>(
                `conversations/${manage.id}/`,
                "PATCH",
                { title },
              );
              chats.renamed(saved.id, saved.title);
              history.refresh();
              setNotice("عنوان گفتگو ذخیره شد.");
            }}
            onRemove={async () => {
              await chats.remove(manage.id);
              positions.current.delete(manage.id);
              history.refresh();
              setNotice("گفتگو حذف شد.");
            }}
          />
        )}
        {notice && (
          <div role="status" className="toast">
            {notice}
          </div>
        )}
      </AppShell>
    </ChatAccess.Provider>
  );
}
