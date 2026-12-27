import { models as profiles } from "./catalog/data";
import { matchesCheckpoint } from "./catalog/mapping";
import { UploadStrip } from "./Vision";
import { checkFiles, visionAllowed, type DraftImage } from "./attachmentRules";
import type { ImageLimits } from "./types";
import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUp,
  BookOpen,
  ImagePlus,
  SlidersHorizontal,
  Square,
} from "lucide-react";
import { ModelIcon } from "./ModelCatalog";
import { ReasoningControls } from "./ReasoningControls";
import { ready } from "./reasoning";
import type { Model, ReasoningSettings } from "./types";
import { Dialog, number, useMedia } from "./ui";

export function ChatComposer(props: {
  models: Model[];
  selected: number[];
  thinking?: Record<number, ReasoningSettings>;
  setThinking: (id: number, values: ReasoningSettings) => void;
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
}) {
  const { models, selected, processing, stopping, locked, prompt, setPrompt } =
    props;
  const [settings, setSettings] = useState(false);
  const advanced = models.filter(
    (m) =>
      selected.includes(m.id) &&
      (m.reasoning_profile.controls.length || m.reasoning_profile.mandatory),
  );
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [imageError, setImageError] = useState("");
  const vision = visionAllowed(selected, models);
  const compatible = vision || !props.uploads.length;
  const reason =
    selected.length === 1
      ? "مدل انتخابی ورودی تصویر ندارد یا پشتیبانی آن تأیید نشده است."
      : "برای مقایسهٔ تصویری، همهٔ مدل‌ها باید ورودی تصویر بپذیرند.";
  const attachmentTitle = !vision
    ? reason
    : props.uploads.length
      ? "با ارسال پیام، تصاویر برای سرویس مدل‌های انتخابی فرستاده می‌شوند."
      : `پیش از بارگذاری مشخصات بیمار را بپوشانید. JPEG، PNG یا WebP · حداکثر ${number(props.limits.count)} تصویر، هرکدام تا ${number(props.limits.bytes / 1048576)} مگابایت`;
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
  const sendError = !compatible
    ? "این مدل ورودی تصویر ندارد. تصاویر را حذف کنید."
    : props.exhausted
      ? "اعتبار آزاد برای مدل انتخابی کافی نیست."
      : !reasoningReady
        ? "تنظیمات استدلال را بررسی کنید."
        : "";
  const warning = (vision && imageError) || (!processing && sendError);
  const canSend =
    !processing &&
    !locked &&
    compatible &&
    props.uploads.every((item) => !!item.image) &&
    (!!prompt.trim() || !!props.uploads.length) &&
    selected.length > 0 &&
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
        {warning && (
          <small role="alert" className="image-warning">
            {warning}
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
            className="icon attach-image"
            disabled={!canAttach}
            onClick={() => input.current?.click()}
            title={attachmentTitle}
          >
            <ImagePlus />
          </button>
          {!!advanced.length && (
            <button
              className="icon"
              type="button"
              title="تنظیمات استدلال"
              aria-label="تنظیمات استدلال"
              aria-haspopup="dialog"
              disabled={processing || locked}
              onClick={() => setSettings(true)}
            >
              <SlidersHorizontal />
            </button>
          )}
          <div className="chips">
            {selected.map((id) => {
              const m = models.find((m) => m.id === id);
              if (!m) return null;
              const profile = profiles.find((p) => matchesCheckpoint(p, m));
              return (
                <span className="selected-model" key={id}>
                  <span className="chip" title={m.name}>
                    <ModelIcon name={m.name} logo={m.logo_key} />
                    <bdi>{m.name}</bdi>
                  </span>
                  {profile && (
                    <a
                      href={"/medical-models/" + profile.slug}
                      className="profile-link"
                      title={"شناسنامهٔ " + profile.name}
                      aria-label={"شناسنامهٔ " + profile.name}
                    >
                      <BookOpen />
                    </a>
                  )}
                </span>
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
      {settings && !processing && (
        <Dialog title="تنظیمات استدلال" onClose={() => setSettings(false)}>
          <div className="dialog-form">
            <p className="muted">
              سطح بالاتر می‌تواند زمان پاسخ و هزینه را افزایش دهد.
            </p>
            {advanced.map((m) => (
              <ReasoningControls
                key={m.id}
                model={m}
                saved={props.thinking?.[m.id]}
                change={(v) => props.setThinking(m.id, v)}
              />
            ))}
            <button className="primary" onClick={() => setSettings(false)}>
              انجام شد
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
