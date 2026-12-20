import { useEffect, useState } from "react";
import { Expand, X, ImageOff } from "lucide-react";
import { Dialog, number } from "./ui";
import type { ChatImage } from "./types";
import type { DraftImage } from "./attachmentRules";
import "./vision.css";

function imageUrl(image: ChatImage) {
  return "/api/images/" + image.id + "/";
}

function Thumbnail({
  src,
  index,
  open,
}: {
  src: string;
  index: number;
  open?: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const alt = "تصویر " + number(index + 1);
  if (failed)
    return (
      <span className="image-failed" title="تصویر در دسترس نیست">
        <ImageOff />
        در دسترس نیست
      </span>
    );
  return (
    <button
      type="button"
      className="image-preview"
      disabled={!open}
      onClick={open}
      aria-label={"بزرگ‌نمایی " + alt}
    >
      <img loading="lazy" alt={alt} src={src} onError={() => setFailed(true)} />
      {open && <Expand />}
    </button>
  );
}

export function ImageGallery({ images }: { images: ChatImage[] }) {
  const [selected, select] = useState<ChatImage | null>(null);
  return (
    <div className="turn-images">
      {images.map((image, index) => (
        <Thumbnail
          src={imageUrl(image)}
          key={image.id}
          index={index}
          open={() => select(image)}
        />
      ))}
      {selected && (
        <Dialog title="مشاهدهٔ تصویر" onClose={() => select(null)}>
          <div className="image-viewer">
            <img src={imageUrl(selected)} alt="تصویر پیوست گفتگو" />
            <small dir="ltr">
              {selected.width} × {selected.height} · {selected.mime}
            </small>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function DraftPreview({
  item,
  index,
  remove,
}: {
  item: DraftImage;
  index: number;
  remove: () => void;
}) {
  const [local, setLocal] = useState("");
  useEffect(() => {
    if (!item.file) return;
    const url = URL.createObjectURL(item.file);
    setLocal(url);
    return () => URL.revokeObjectURL(url);
  }, [item.file]);
  const src = item.image ? imageUrl(item.image) : local;
  return (
    <div className="image-draft">
      {src && <Thumbnail src={src} index={index} key={src} />}
      <button
        type="button"
        className="remove-image"
        onClick={remove}
        aria-label={"حذف تصویر " + number(index + 1)}
      >
        <X />
      </button>
      {!item.image && !item.error && (
        <div className="image-progress" role="status">
          <span>
            {item.progress === 100 ? "پردازش…" : number(item.progress) + "٪"}
          </span>
          <progress
            max={100}
            value={item.progress}
            aria-label={"بارگذاری تصویر " + number(index + 1)}
          />
        </div>
      )}
      {item.error && <span className="upload-failure">ناموفق</span>}
    </div>
  );
}

export function UploadStrip({
  items,
  remove,
}: {
  items: DraftImage[];
  remove: (key: string) => void;
}) {
  if (!items.length) return null;
  return (
    <>
      <div className="image-strip" aria-label="پیوست‌های پیام">
        {items.map((item, index) => (
          <DraftPreview
            item={item}
            index={index}
            key={item.key}
            remove={() => remove(item.key)}
          />
        ))}
      </div>
      {items.map(
        (item, index) =>
          item.error && (
            <small role="alert" className="image-warning" key={item.key}>
              تصویر {number(index + 1)}، {item.error} آن را حذف و دوباره انتخاب
              کنید.
            </small>
          ),
      )}
    </>
  );
}
