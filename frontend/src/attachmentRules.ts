import type { ChatImage, ImageLimits, Model } from "./types";

export type DraftImage = {
  key: string;
  file?: File;
  controller?: AbortController;
  image?: ChatImage;
  saved?: boolean;
  progress: number;
  error?: string;
};

export function visionAllowed(selected: number[], models: Model[]) {
  return (
    selected.length > 0 &&
    selected.every((id) =>
      models.some(
        (m) => m.id === id && m.accepts_images === true && m.available === true,
      ),
    )
  );
}

export function checkFiles(files: File[], count: number, limits: ImageLimits) {
  if (files.length + count > limits.count)
    return (
      "حداکثر " +
      limits.count.toLocaleString("fa-IR") +
      " تصویر در هر پیام مجاز است."
    );
  if (
    files.some(
      (f) => !["image/png", "image/jpeg", "image/webp"].includes(f.type),
    )
  )
    return "فقط تصاویر JPEG، PNG و WebP پذیرفته می‌شوند.";
  if (files.some((f) => !f.size || f.size > limits.bytes))
    return (
      "فایل خالی است یا حجم آن بیشتر از " +
      (limits.bytes / 1048576).toLocaleString("fa-IR") +
      " مگابایت است."
    );
  return "";
}
