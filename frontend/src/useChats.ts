import { composeMessages, type LiveTurn } from "./composeMessages";
import { type DraftImage, visionAllowed } from "./attachmentRules";
import type { Credit, ChatImage } from "./types";
import { useCallback, useEffect, useRef, useState } from "react";
import { reconcileSelection } from "./preferences";
import { api, ModelAccessError, uploadImage } from "./api";
import { ready, selectionFor } from "./reasoning";
import { streamChat } from "./stream";
import type { ChatEvent } from "./stream";
import type {
  Conversation,
  Detail,
  Message,
  Model,
  ReasoningSettings,
} from "./types";

export type Revision = {
  onlyModel?: number;
  question: Message;
  content: string;
  replies: Message[];
  changeModels: boolean;
};
type Chat = {
  mode?: "chat" | "compare";
  single?: number[];
  prompt: string;
  uploads?: DraftImage[];
  selection?: number[];
  thinking?: Record<number, ReasoningSettings>;
  detail?: Detail;
  live?: LiveTurn;
  error?: string;
  readError?: string;
  removing?: boolean;
  switching?: boolean;
  loading?: boolean;
};
const empty: Chat = { prompt: "" };
type ActiveSend = {
  id: string;
  conversation: number;
  controller: AbortController;
  started: boolean;
  stopping: boolean;
};
const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : "ارتباط با سرور ممکن نشد.";

function requestId() {
  // getRandomValues also works on an HTTP LAN development origin.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

function applyEvent(live: LiveTurn, event: ChatEvent): LiveTurn {
  if (!event.model_id) return live;
  return {
    ...live,
    messages: live.messages.map((m) => {
      if (m.model_id !== event.model_id) return m;
      switch (event.type) {
        case "model_start":
          return {
            ...m,
            elapsed_ms: event.elapsed_ms ?? 0,
            started: true,
            limited_output_tokens: event.limited_output_tokens,
            elapsedSampleAt: performance.now(),
          };
        case "reasoning_delta":
          return {
            ...m,
            reasoning_content: (m.reasoning_content ?? "") + (event.text ?? ""),
          };
        case "delta":
          return { ...m, content: m.content + (event.text ?? "") };
        case "model_error":
          return {
            ...m,
            ...event.usage,
            ...event.billing,
            status: event.status === "cancelled" ? "cancelled" : "failed",
            elapsed_ms: event.elapsed_ms,
            error: event.detail,
          };
        case "model_done":
          return {
            ...m,
            ...event.usage,
            ...event.billing,
            elapsed_ms: event.elapsed_ms,
            status: event.status === "cancelled" ? "cancelled" : "completed",
          };
        default:
          return m;
      }
    }),
  };
}

export function useChats(
  onCreated: (c: Conversation) => void,
  onSettled: () => void,
  onCredit: (credit: Credit) => void,
  onAccepted: (ids: number[]) => void,
  onAccessDenied: () => void,
) {
  // Draft IDs are negative until POST /conversations/ allocates a database ID.
  const [activeId, setActiveId] = useState(-1);
  const nextDraft = useRef(-2);
  const [chats, setChats] = useState<Record<number, Chat>>({});
  const current = useRef(chats);
  const sends = useRef(new Map<number, ActiveSend>());
  const reads = useRef(new Map<number, AbortController>());
  const polls = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const chat of Object.values(current.current))
        for (const item of chat.uploads ?? []) item.controller?.abort();
      for (const run of sends.current.values()) run.controller.abort();
      for (const read of reads.current.values()) read.abort();
      for (const timer of polls.current.values()) clearTimeout(timer);
    };
  }, []);

  function replace(all: Record<number, Chat>) {
    if (!mounted.current) return;
    current.current = all;
    setChats(all);
  }
  const reconcileModels = useCallback((allowed: Set<number>) => {
    const next = { ...current.current };
    for (const [id, chat] of Object.entries(next)) {
      next[Number(id)] = {
        ...chat,
        single: reconcileSelection(chat.single, allowed),
        selection: reconcileSelection(chat.selection, allowed, 2),
        thinking: Object.fromEntries(
          Object.entries(chat.thinking ?? {}).filter(([id]) =>
            allowed.has(Number(id)),
          ),
        ),
      };
    }
    replace(next);
  }, []);
  // Synchronous ref also guards two clicks before React's next render.
  function edit(id: number, change: (chat: Chat) => Chat) {
    replace({ ...current.current, [id]: change(current.current[id] ?? empty) });
  }
  function forget(item: DraftImage) {
    item.controller?.abort();
    if (item.image && !item.saved)
      void api("images/" + item.image.id + "/", "DELETE").catch(() => {
        /* Also expires on server. */
      });
  }

  function removeImage(key: string) {
    if (sends.current.has(activeId)) return;
    const items = current.current[activeId]?.uploads ?? [];
    const item = items.find((i) => i.key === key);
    if (item) forget(item);
    edit(activeId, (c) => ({
      ...c,
      uploads: items.filter((i) => i.key !== key),
    }));
  }

  function addImages(files: File[], models: number[]) {
    const id = activeId;
    if (sends.current.has(id)) return;
    for (const file of files) {
      const key = requestId(),
        controller = new AbortController();
      const item: DraftImage = { key, file, controller, progress: 0 };
      edit(id, (c) => ({ ...c, uploads: [...(c.uploads ?? []), item] }));
      function update(values: Partial<DraftImage>) {
        if (
          !mounted.current ||
          !current.current[id]?.uploads?.some((i) => i.key === key)
        )
          return;
        edit(id, (c) => ({
          ...c,
          uploads: c.uploads?.map((i) =>
            i.key === key ? { ...i, ...values } : i,
          ),
        }));
      }
      void uploadImage(file, models, controller.signal, (progress) =>
        update({ progress }),
      )
        .then((image) => {
          if (controller.signal.aborted) {
            forget({ ...item, image });
            return;
          }
          update({
            image,
            progress: 100,
            file: undefined,
            controller: undefined,
          });
        })
        .catch((e) => {
          if (!controller.signal.aborted)
            update({ error: errorMessage(e), controller: undefined });
        });
    }
  }

  function restoreImages(images: ChatImage[]) {
    const items = current.current[activeId]?.uploads ?? [];
    for (const item of items) forget(item);
    edit(activeId, (c) => ({
      ...c,
      uploads: images.map((image) => ({
        image,
        progress: 100,
        key: image.id,
        saved: true,
      })),
    }));
  }

  function invalidateRead(id: number) {
    reads.current.get(id)?.abort();
    clearTimeout(polls.current.get(id));
    polls.current.delete(id);
  }
  async function load(id: number) {
    if (
      !mounted.current ||
      id < 0 ||
      sends.current.has(id) ||
      current.current[id]?.switching ||
      current.current[id]?.removing
    )
      return;
    invalidateRead(id);
    const controller = new AbortController();
    reads.current.set(id, controller);
    if (!current.current[id]?.detail)
      edit(id, (c) => ({ ...c, loading: true }));
    try {
      const detail = await api<Detail>(
        `conversations/${id}/`,
        "GET",
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted || !mounted.current) return;
      const sampledAt = performance.now();
      for (const message of detail.messages) {
        if (message.status === "running" && message.elapsed_ms != null)
          message.elapsedSampleAt = sampledAt;
      }
      edit(id, (c) => ({
        ...c,
        detail,
        readError: undefined,
        loading: false,
        live: detail.active_request_id === c.live?.id ? c.live : undefined,
      }));
      if (detail.active_request_id) {
        polls.current.set(
          id,
          setTimeout(() => void load(id), 750),
        );
      } else {
        onSettled();
      }
    } catch (e) {
      if (!controller.signal.aborted)
        edit(id, (c) => ({ ...c, loading: false, readError: errorMessage(e) }));
    } finally {
      if (reads.current.get(id) === controller) reads.current.delete(id);
    }
  }

  function discardUnsentDraft() {
    if (activeId < 0 && !sends.current.has(activeId)) {
      for (const item of current.current[activeId]?.uploads ?? []) forget(item);
      const next = { ...current.current };
      delete next[activeId];
      replace(next);
    }
  }
  function newChat(modelId?: number) {
    discardUnsentDraft();
    const id = nextDraft.current--;
    if (modelId != null)
      edit(id, (c) => ({ ...c, mode: "chat", single: [modelId] }));
    setActiveId(id);
  }
  function open(id: number) {
    discardUnsentDraft();
    setActiveId(id);
    void load(id);
  }
  async function switchVersion(anchor: number, target: number) {
    const id = activeId;
    if (
      !current.current[id]?.detail ||
      current.current[id]?.switching ||
      busy(id) ||
      current.current[id]?.removing
    )
      return;
    invalidateRead(id);
    edit(id, (c) => ({ ...c, switching: true, error: undefined }));
    try {
      const detail = await api<Detail>(
        `conversations/${id}/messages/${anchor}/versions/`,
        "POST",
        {
          version_id: target,
          expected_leaf: current.current[id]?.detail?.active_leaf,
        },
      );
      edit(id, (c) => ({
        ...c,
        detail,
        live: undefined,
        switching: false,
        readError: undefined,
        loading: false,
      }));
    } catch (e) {
      edit(id, (c) => ({ ...c, switching: false, error: errorMessage(e) }));
      await load(id);
    }
  }
  async function send(selected: Model[], revision?: Revision) {
    const source = activeId;
    const state = current.current[source] ?? empty;
    const content = (revision?.content ?? state.prompt).trim();
    const inherit = revision && !revision.changeModels;
    const uploads = state.uploads ?? [];
    const images = revision
      ? (revision.question.images ?? [])
      : uploads.flatMap((item) => (item.image ? [item.image] : []));
    if (
      (!content && !images.length) ||
      (!revision && uploads.length !== images.length) ||
      (!inherit &&
        images.length > 0 &&
        !visionAllowed(
          selected.map((m) => m.id),
          selected,
        )) ||
      (!inherit &&
        (!selected.length ||
          selected.some(
            (m) => !ready(m.reasoning_profile, state.thinking?.[m.id]),
          ))) ||
      state.live ||
      state.switching ||
      state.removing ||
      state.loading ||
      state.detail?.active_request_id ||
      sends.current.has(source)
    )
      return;
    const run: ActiveSend = {
      id: requestId(),
      conversation: source,
      controller: new AbortController(),
      started: false,
      stopping: false,
    };
    sends.current.set(source, run);
    invalidateRead(source);
    const common = {
      request_id: run.id,
      input_tokens: 0,
      output_tokens: 0,
      usage_source: "none" as const,
    };
    const reasoning: Record<number, ReasoningSettings> = {};
    for (const m of selected) {
      reasoning[m.id] = selectionFor(
        m.reasoning_profile,
        state.thinking?.[m.id],
      );
    }
    const targets = inherit
      ? revision.replies.map((m) => ({
          id: m.model_id!,
          name: m.model_name,
          reasoning_settings: m.reasoning_settings,
          thinking_level: m.thinking_level,
        }))
      : selected.map((m) => ({
          id: m.id,
          name: m.name,
          reasoning_settings: reasoning[m.id],
          thinking_level: undefined,
        }));
    const sentAt = performance.now();
    const messages: Message[] = [
      { ...common, id: -1, role: "user", content, images, model_name: null },
      ...targets.map((m) => ({
        ...common,
        id: -1 - m.id,
        role: "assistant" as const,
        content: "",
        model_name: m.name,
        reasoning_settings: m.reasoning_settings,
        thinking_level: m.thinking_level,
        model_id: m.id,
        status: "running" as const,
        elapsed_ms: 0,
        elapsedSampleAt: sentAt,
      })),
    ];
    edit(source, (c) => ({
      ...c,
      prompt: revision ? c.prompt : "",
      uploads: revision ? c.uploads : [],
      error: undefined,
      live: {
        id: run.id,
        messages,
        stopping: false,
        editOf: revision?.question.id,
      },
    }));
    try {
      if (source < 0) {
        const conversation = await api<Conversation>(
          "conversations/",
          "POST",
          { title: content.slice(0, 80) || "گفتگوی تصویری" },
          run.controller.signal,
        );
        if (!mounted.current) return;
        run.conversation = conversation.id;
        sends.current.delete(source);
        sends.current.set(conversation.id, run);
        const all = { ...current.current };
        all[conversation.id] = {
          ...all[source],
          detail: { ...conversation, messages: [], errors: [] },
        };
        delete all[source];
        replace(all);
        setActiveId((id) => (id === source ? conversation.id : id));
        onCreated(conversation);
      }
      if (run.stopping) return;
      await streamChat(
        run.conversation,
        {
          content,
          model_ids: inherit
            ? revision.onlyModel
              ? [revision.onlyModel]
              : undefined
            : selected.map((m) => m.id),
          reasoning: inherit ? undefined : reasoning,
          edit_of: revision?.question.id,
          image_ids: images.length ? images.map((i) => i.id) : undefined,
          expected_leaf: state.detail?.active_leaf ?? null,
          request_id: run.id,
        },
        run.controller.signal,
        (event) => {
          if (mounted.current && event.credit) onCredit(event.credit);
          if (event.type === "start") {
            run.started = true;
            onAccepted(targets.map((m) => m.id));
            if (revision)
              edit(run.conversation, (c) =>
                c.live?.id === run.id
                  ? { ...c, live: { ...c.live, confirmed: true } }
                  : c,
              );
          }
          if (event.model_id && sends.current.get(run.conversation) === run) {
            edit(run.conversation, (c) =>
              c.live?.id === run.id
                ? { ...c, live: applyEvent(c.live, event) }
                : c,
            );
          }
        },
      );
    } catch (e) {
      if (e instanceof ModelAccessError) onAccessDenied();
      if (!run.stopping)
        edit(run.conversation, (c) => ({ ...c, error: errorMessage(e) }));
    } finally {
      const id = run.conversation;
      if (sends.current.get(id) === run) sends.current.delete(id);
      if (mounted.current) {
        if (!run.started)
          edit(id, (c) => ({
            ...c,
            live: undefined,
            prompt: revision ? c.prompt : c.prompt || content,
            uploads: revision ? c.uploads : uploads,
          }));
        await load(id);
      }
    }
  }

  async function cancelRun(run: ActiveSend) {
    // Abort immediately even if the Stop POST stalls. The ASGI disconnect
    // handler also closes the upstream connection when the SSE stream exists.
    run.controller.abort();
    if (!run.started) return;
    try {
      await api(
        `conversations/${run.conversation}/requests/${run.id}/cancel/`,
        "POST",
        {},
      );
    } catch (e) {
      edit(run.conversation, (c) => ({ ...c, error: errorMessage(e) }));
    }
  }
  async function stop() {
    const id = activeId;
    const run = sends.current.get(id);
    if (run) {
      if (run.stopping) return;
      run.stopping = true;
      edit(id, (c) =>
        c.live ? { ...c, live: { ...c.live, stopping: true } } : c,
      );
      await cancelRun(run);
    } else {
      const request = current.current[id]?.detail?.active_request_id;
      if (!request) return;
      try {
        await api(
          `conversations/${id}/requests/${request}/cancel/`,
          "POST",
          {},
        );
      } catch (e) {
        edit(id, (c) => ({ ...c, error: errorMessage(e) }));
      }
      await load(id);
    }
  }

  async function remove(id: number) {
    const chat = current.current[id];
    if (
      id < 0 ||
      sends.current.has(id) ||
      chat?.detail?.active_request_id ||
      chat?.switching ||
      chat?.removing
    )
      throw new Error("پس از پایان پردازش گفتگو دوباره تلاش کنید.");
    invalidateRead(id);
    edit(id, (c) => ({ ...c, removing: true }));
    try {
      await api(`conversations/${id}/`, "DELETE");
      const all = { ...current.current };
      for (const item of all[id]?.uploads ?? []) forget(item);
      delete all[id];
      replace(all);
      const fresh = nextDraft.current--;
      setActiveId((old) => (old === id ? fresh : old));
      return id;
    } catch (e) {
      edit(id, (c) => ({ ...c, removing: false }));
      throw e;
    }
  }

  const chat = chats[activeId] ?? empty;
  const busy = (id: number, listed = false) =>
    sends.current.has(id) ||
    (chats[id]?.detail ? !!chats[id]?.detail?.active_request_id : listed);
  const messages = composeMessages({
    stored: chat.detail?.messages ?? [],
    live: chat.live,
    streaming: sends.current.has(activeId),
    readError: chat.readError,
  });
  return {
    activeId,
    addImages,
    removeImage,
    restoreImages,
    reconcileModels,
    chat,
    messages,
    busy,
    newChat,
    open,
    send,
    stop,
    remove,
    switchVersion,
    renamed: (id: number, title: string) => {
      if (!current.current[id]) return;
      invalidateRead(id);
      edit(id, (c) => ({
        ...c,
        detail: c.detail ? { ...c.detail, title } : undefined,
      }));
      void load(id);
    },
    setPrompt: (prompt: string) => edit(activeId, (c) => ({ ...c, prompt })),
    setThinking: (id: number, level: ReasoningSettings) =>
      edit(activeId, (c) => ({
        ...c,
        thinking: { ...c.thinking, [id]: level },
      })),
    setMode: (mode: "chat" | "compare", selection: number[]) =>
      edit(activeId, (c) => ({
        ...c,
        mode,
        ...(mode === "chat" ? { single: selection } : { selection }),
      })),
    setFeedback: (
      chatId: number,
      messageId: number,
      feedback: Message["feedback"],
    ) =>
      edit(chatId, (c) =>
        !c.detail
          ? c
          : {
              ...c,
              detail: {
                ...c.detail,
                messages: c.detail.messages.map((m) =>
                  m.id === messageId ? { ...m, feedback } : m,
                ),
              },
            },
      ),
  };
}
