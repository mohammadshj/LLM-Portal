export class ModelAccessError extends Error {}

async function fetchPortal(path: string, init?: RequestInit) {
  try {
    return await fetch(path, init);
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new Error(
      "ارتباط با سامانه برقرار نشد. اتصال شبکه را بررسی کنید و دوباره تلاش کنید.",
    );
  }
}

let csrfToken = "";
export async function refreshCsrf() {
  const response = await fetchPortal("/api/auth/csrf/");
  if (!response.ok) throw new Error("ارتباط با سرور ممکن نشد.");
  csrfToken = (await response.json()).csrfToken;
}

export async function request(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
  accept = "application/json",
) {
  if (method !== "GET" && !csrfToken) await refreshCsrf();
  const response = await fetchPortal(`/api/${path}`, {
    method,
    signal,
    headers: {
      Accept: accept,
      "Content-Type": "application/json",
      "X-CSRFToken": csrfToken,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      const data = await response.json().catch(() => null);
      if (
        data?.code === "model_access_denied" &&
        typeof data.detail === "string"
      )
        throw new ModelAccessError(data.detail);
      throw new Error(
        "دسترسی به این بخش ممکن نیست. اگر نشست شما پایان یافته است، صفحه را تازه کنید و دوباره وارد شوید.",
      );
    }
    if (response.status >= 500 && response.status !== 504)
      throw new Error("سامانه موقتاً در دسترس نیست. دوباره تلاش کنید.");
    if (response.status === 504)
      throw new Error("زمان انتظار برای پاسخ سامانه به پایان رسید.");
    if (response.status === 429)
      throw new Error("تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کنید.");
    const data = await response.json().catch(() => null);
    throw new Error(
      typeof data?.detail === "string"
        ? data.detail
        : Array.isArray(data)
          ? data.join(" ")
          : "درخواست انجام نشد. ورودی و دسترسی خود را بررسی کنید.",
    );
  }
  return response;
}

export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await request(path, method, body, signal);
  if (response.status === 204) return undefined as T;
  try {
    return await response.json();
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new Error("پاسخ سامانه قابل خواندن نبود. دوباره تلاش کنید.");
  }
}

// XHR provides upload progress while the chat stream continues to use fetch.
export async function uploadImage(
  file: File,
  models: number[],
  signal: AbortSignal,
  progress: (pct: number) => void,
): Promise<import("./types").ChatImage> {
  if (!csrfToken) await refreshCsrf();
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const body = new FormData();
    body.append("image", file, "image");
    for (const id of models) body.append("model_ids", String(id));
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/images/");
    xhr.setRequestHeader("X-CSRFToken", csrfToken);
    xhr.responseType = "json";
    xhr.timeout = 120000;
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    xhr.onloadend = () => signal.removeEventListener("abort", abort);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total)
        progress(Math.round((100 * e.loaded) / e.total));
    };
    xhr.onload = () => {
      if (xhr.status === 201 && xhr.response?.id) return resolve(xhr.response);
      const detail = xhr.response?.detail ?? xhr.response?.[0];
      reject(
        new Error(
          xhr.status === 413
            ? "حجم تصویر بیش از حد مجاز است."
            : xhr.status === 403
              ? "دسترسی به مدل یا نشست را بررسی کنید."
              : typeof detail === "string"
                ? detail
                : "بارگذاری تصویر انجام نشد.",
        ),
      );
    };
    xhr.onerror = xhr.ontimeout = () =>
      reject(new Error("ارتباط هنگام بارگذاری تصویر قطع شد."));
    xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    xhr.send(body);
  });
}
