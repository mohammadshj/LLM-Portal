import { models as profiles } from "./catalog/data";
import { matchesCheckpoint } from "./catalog/mapping";
import { UploadStrip } from "./Vision";
import { checkFiles, visionAllowed, type DraftImage } from "./attachmentRules";
import type { ImageLimits } from "./types";
import { BookOpen, ImagePlus, ImageOff, ShieldCheck } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Cpu,
  Server,
  Clock3,
  Info,
  Check,
  ChevronDown,
  Search,
  SlidersHorizontal,
  Square,
  X,
} from "lucide-react";
import {
  ModelIcon,
  ModelDetails,
  CapabilityIcons,
  CapabilityFilters,
  matches,
} from "./ModelCatalog";
import { available, type Mode } from "./preferences";
import { money, priced } from "./credit";
import { ReasoningControls } from "./ReasoningControls";
import { ready } from "./reasoning";
import type { Model, ReasoningSettings } from "./types";
import { Dialog, number, useMedia } from "./ui";

type SelectorProps = {
  mode: Mode;
  recent: number[];
  models: Model[];
  selected: number[];
  thinking?: Record<number, ReasoningSettings>;
  choose: (ids: number[]) => void;
  setThinking: (id: number, values: ReasoningSettings) => void;
};
function ModelSelector({
  models,
  mode,
  recent,
  selected,
  thinking,
  choose,
  setThinking,
  close,
}: SelectorProps & { close: () => void }) {
  const [query, setQuery] = useState("");
  const [flag, setFlag] = useState("");
  const [limit, setLimit] = useState(60);
  const matching = models.filter(
    (m) => available(m) && matches(m, query, flag),
  );
  const groups = new Map<string, Model[]>();
  for (const m of matching.slice(0, limit)) {
    const key = recent.includes(m.id)
      ? "اخیراً استفاده‌شده"
      : m.provider_group || m.provider;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m);
  }
  const recentGroup = "اخیراً استفاده‌شده";
  const ordered = [...groups].sort(
    ([a], [b]) => Number(b === recentGroup) - Number(a === recentGroup),
  );
  const advanced = models.filter(
    (m) =>
      selected.includes(m.id) &&
      (m.reasoning_profile.controls.length || m.reasoning_profile.mandatory),
  );
  return (
    <Dialog
      title={mode === "chat" ? "انتخاب مدل" : "انتخاب مدل‌ها"}
      onClose={close}
    >
      <div className="dialog-form">
        <p className="muted">
          {mode === "chat"
            ? "برای این گفتگو یک مدل انتخاب کنید."
            : "برای مقایسه دو یا سه مدل انتخاب کنید."}
        </p>
        <label className="search">
          <Search />
          <input
            autoFocus
            placeholder="نام مدل را جست‌وجو کنید…"
            aria-label="جست‌وجوی مدل"
            value={query}
            onChange={(e) => {
              setLimit(60);
              setQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                e.currentTarget
                  .closest("dialog")
                  ?.querySelector<HTMLInputElement>(
                    ".model-option input:not(:disabled)",
                  )
                  ?.focus();
              }
            }}
          />
        </label>
        <CapabilityFilters models={models} flag={flag} setFlag={setFlag} />
        <div className="model-list">
          {ordered.map(([group, rows]) => (
            <section key={group}>
              <h3 className="section-label">
                {group === recentGroup ? <Clock3 /> : <Server />}
                {group}
              </h3>
              {rows.map((m) => {
                const checked = selected.includes(m.id);
                const rate = priced(m)
                  ? "تعرفهٔ یک میلیون توکن · ورودی " +
                    money(m.input_price_per_million_rial!) +
                    "، خروجی " +
                    money(m.output_price_per_million_rial!)
                  : "تعرفه تعیین نشده";
                return (
                  <div
                    className="model-option"
                    data-selected={checked}
                    key={m.id}
                  >
                    <label>
                      <input
                        type={mode === "chat" ? "radio" : "checkbox"}
                        name={mode === "chat" ? "chat-model" : undefined}
                        aria-label={m.name}
                        checked={checked}
                        disabled={
                          !available(m) ||
                          (!checked &&
                            mode === "compare" &&
                            selected.length >= 3)
                        }
                        onChange={() =>
                          choose(
                            checked
                              ? selected.filter((id) => id !== m.id)
                              : mode === "chat"
                                ? [m.id]
                                : [...selected, m.id],
                          )
                        }
                      />
                      <ModelIcon name={m.name} logo={m.logo_key} />
                      <span className="model-title">
                        <bdi>{m.name}</bdi>
                        <small>
                          <bdi>{m.provider_name}</bdi>
                        </small>
                      </span>
                    </label>
                    <CapabilityIcons model={m} />
                    <details className="model-info">
                      <summary
                        aria-label={"مشخصات " + m.name}
                        title="مشخصات و تعرفه"
                      >
                        <Info />
                      </summary>
                      <ModelDetails model={m} />
                      <small>
                        {m.provider_group} · {rate}
                      </small>
                    </details>
                  </div>
                );
              })}
            </section>
          ))}
          {matching.length > limit && (
            <button type="button" onClick={() => setLimit(limit + 60)}>
              نمایش بیشتر
            </button>
          )}
          {!matching.length && <p>مدلی پیدا نشد.</p>}
        </div>
        {!!advanced.length && (
          <details className="advanced">
            <summary>
              <SlidersHorizontal /> تنظیمات استدلال
            </summary>
            <p className="muted">
              سطح بالاتر می‌تواند زمان پاسخ و هزینه را افزایش دهد.
            </p>
            {advanced.map((m) => (
              <ReasoningControls
                key={m.id}
                model={m}
                saved={thinking?.[m.id]}
                change={(v) => setThinking(m.id, v)}
              />
            ))}
          </details>
        )}
        <div className="line">
          <small>
            {mode === "compare"
              ? number(selected.length) + " از ۳ مدل"
              : "گفتگوی تک‌مدلی"}
          </small>
          <button className="primary" onClick={close}>
            <Check /> انجام شد
          </button>
        </div>
      </div>
    </Dialog>
  );
}

export function ChatComposer(
  props: SelectorProps & {
    uploads: DraftImage[];
    addImages: (files: File[]) => void;
    removeImage: (key: string) => void;
    limits: ImageLimits;
    prompt: string;
    setPrompt: (v: string) => void;
    processing: boolean;
    stopping: boolean;
    locked: boolean;
    send: () => void;
    stop: () => void;
    modelsLoading: boolean;
    exhausted: boolean;
  },
) {
  const { models, selected, processing, stopping, locked, prompt, setPrompt } =
    props;
  const [picker, setPicker] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [imageError, setImageError] = useState("");
  const vision = visionAllowed(selected, models);
  const compatible = vision || !props.uploads.length;
  const reason = !selected.length
    ? "برای پیوست تصویر، مدلی با قابلیت بینایی انتخاب کنید."
    : selected.length === 1
      ? "مدل انتخابی ورودی تصویر ندارد یا پشتیبانی آن تأیید نشده است."
      : "برای مقایسهٔ تصویری، همهٔ مدل‌ها باید ورودی تصویر بپذیرند.";
  const canAttach =
    vision &&
    !processing &&
    !locked &&
    !props.modelsLoading &&
    props.uploads.length < props.limits.count;
  function attach(files: File[]) {
    if (!files.length || processing || locked || props.modelsLoading) return;
    if (!vision) return;
    const message = checkFiles(files, props.uploads.length, props.limits);
    setImageError(message);
    if (!message) props.addImages(files);
  }
  const text = useRef<HTMLTextAreaElement>(null);
  const touch = useMedia("(pointer: coarse)");
  useLayoutEffect(() => {
    if (!text.current) return;
    text.current.style.height = "auto";
    text.current.style.height = Math.min(text.current.scrollHeight, 152) + "px";
  }, [prompt]);
  const reasoningReady = models
    .filter((m) => selected.includes(m.id))
    .every((m) => ready(m.reasoning_profile, props.thinking?.[m.id]));
  const canSend =
    !processing &&
    !locked &&
    compatible &&
    props.uploads.every((item) => !!item.image) &&
    (!!prompt.trim() || !!props.uploads.length) &&
    selected.length >= (props.mode === "compare" ? 2 : 1) &&
    !props.exhausted &&
    reasoningReady;
  return (
    <section className="composer-area">
      <form
        className="composer"
        data-dragging={dragging}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            e.dataTransfer.dropEffect = canAttach ? "copy" : "none";
            setDragging(canAttach);
          }
        }}
        onDragLeave={(e) => {
          if (!(
            e.relatedTarget instanceof Node &&
            e.currentTarget.contains(e.relatedTarget)
          ))
            setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          attach(Array.from(e.dataTransfer.files));
        }}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files);
          if (files.length) {
            e.preventDefault();
            attach(files);
          }
        }}
        onSubmit={(e) => {
          e.preventDefault();
          if (canSend) props.send();
        }}
      >
        <input
          hidden
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          disabled={!canAttach}
          aria-label="انتخاب تصاویر"
          onChange={(e) => {
            attach(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
        <UploadStrip
          items={props.uploads}
          remove={(key) => {
            setImageError("");
            props.removeImage(key);
          }}
        />
        {imageError && vision && (
          <small role="alert" className="image-warning">
            {imageError}
          </small>
        )}
        <label className="sr-only" htmlFor="prompt">
          پیام شما
        </label>
        <textarea
          ref={text}
          rows={1}
          id="prompt"
          dir="auto"
          placeholder="پیام خود را بنویسید…"
          maxLength={12000}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (
              touch ||
              e.key !== "Enter" ||
              e.shiftKey ||
              e.ctrlKey ||
              e.altKey ||
              e.metaKey ||
              e.nativeEvent.isComposing ||
              e.nativeEvent.keyCode === 229
            )
              return;
            e.preventDefault();
            if (canSend && !e.repeat) e.currentTarget.form?.requestSubmit();
          }}
        />
        <div className="composer-tools">
          <button
            type="button"
            aria-label="پیوست تصویر"
            aria-describedby="image-hint"
            className="icon attach-image"
            disabled={!canAttach}
            onClick={() => input.current?.click()}
            title={!vision ? reason : "پیوست تصویر"}
          >
            <ImagePlus />
          </button>
          <button
            className="picker-button"
            type="button"
            aria-haspopup="dialog"
            disabled={processing || props.modelsLoading}
            onClick={() => {
              setImageError("");
              setPicker(true);
            }}
          >
            <Cpu /> انتخاب مدل <ChevronDown />
          </button>
          <div className="chips">
            {selected.map((id) => {
              const m = models.find((m) => m.id === id);
              return (
                m && (
                  <button
                    key={id}
                    className="chip"
                    type="button"
                    disabled={processing}
                    title={"حذف از انتخاب · " + m.name}
                    aria-label={"حذف از انتخاب " + m.name}
                    onClick={() =>
                      props.choose(selected.filter((i) => i !== id))
                    }
                  >
                    <ModelIcon name={m.name} logo={m.logo_key} />
                    <bdi>{m.name}</bdi>
                    <X />
                  </button>
                )
              );
            })}
          </div>
          {processing ? (
            <button
              className="stop"
              type="button"
              disabled={stopping}
              aria-label="توقف پاسخ‌های این گفتگو"
              onClick={props.stop}
            >
              <Square />
              {stopping ? "در حال توقف…" : "توقف"}
            </button>
          ) : (
            <button
              className="primary send"
              type="submit"
              disabled={!canSend}
              title="ارسال پیام"
              aria-label={selected.length > 1 ? "مقایسهٔ پاسخ‌ها" : "ارسال پیام"}
            >
              <ArrowUp />
              <span>ارسال</span>
            </button>
          )}
        </div>
      </form>
      <small
        id="image-hint"
        className={compatible ? "image-hint" : "image-warning"}
        role={!compatible ? "alert" : undefined}
      >
        {!vision ? (
          <>
            <ImageOff />
            {reason} {!compatible && "مدل را تغییر دهید یا تصاویر را حذف کنید."}
          </>
        ) : props.uploads.length ? (
          <>
            <ShieldCheck />
            با ارسال پیام، تصاویر برای سرویس مدل‌های انتخابی فرستاده می‌شوند.
          </>
        ) : (
          <>
            پیش از بارگذاری مشخصات بیمار را بپوشانید. JPEG، PNG یا WebP · حداکثر{" "}
            {number(props.limits.count)} تصویر، هرکدام تا{" "}
            {number(props.limits.bytes / 1048576)} مگابایت
          </>
        )}
      </small>
      {selected.map((id) => {
        const m = models.find((model) => model.id === id);
        const profile = m && profiles.find((p) => matchesCheckpoint(p, m));
        return (
          profile && (
            <a
              key={id}
              href={"/medical-models/" + profile.slug}
              className="profile-link"
            >
              <BookOpen />
              شناسنامهٔ <bdi>{profile.name}</bdi>
            </a>
          )
        );
      })}
      <div className="composer-note">
        {props.exhausted
          ? "اعتبار آزاد برای مدل انتخابی کافی نیست."
          : !models.length && !props.modelsLoading
            ? "به هیچ مدل فعالی دسترسی ندارید. برای دریافت دسترسی با مدیر سامانه تماس بگیرید."
            : processing
              ? "پاسخ در حال دریافت است. می‌توانید گفتگوی دیگری را باز کنید."
              : !reasoningReady
                ? "تنظیمات استدلال مدل انتخابی را بررسی کنید."
                : !selected.length && models.length
                  ? "برای ارسال، یک مدل انتخاب کنید."
                  : props.mode === "compare" && selected.length < 2
                    ? "برای مقایسه دست‌کم دو مدل انتخاب کنید."
                    : ""}
        <span>
          {prompt.length > 10000
            ? number(prompt.length) + " / ۱۲٬۰۰۰"
            : !touch && "Shift + Enter برای خط جدید"}
        </span>
      </div>
      {picker && !processing && (
        <ModelSelector {...props} close={() => setPicker(false)} />
      )}
    </section>
  );
}
