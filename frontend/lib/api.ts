export const API_BASE = (() => {
  const configured = process.env.NEXT_PUBLIC_API_BASE;
  if (typeof window !== "undefined") {
    // 浏览器同源 /api（Next rewrite 或 Nginx 反代）
    if (configured) return configured.replace(/\/$/, "");
    return "";
  }
  if (configured !== undefined) {
    return configured.replace(/\/$/, "");
  }
  return "http://localhost:8001";
})();

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function errorDetail(detail: unknown, fallback: string): string {
  if (typeof detail === "string" && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const messages = detail.map((item) => {
      const loc = Array.isArray(item.loc) ? item.loc.filter((v: unknown) => v !== "body").join(".") : "";
      return typeof item.msg === "string" ? `${loc ? `${loc}：` : ""}${item.msg}` : "";
    }).filter(Boolean);
    if (messages.length) return messages.join("；");
    return fallback;
  }
  return fallback;
}

/** Browser-only namespacing for local preferences; there is a single local operator. */
export function userStorageKey(name: string): string {
  return `${name}:local`;
}

export function newSubmissionId(): string {
  // randomUUID is unavailable on plain HTTP; getRandomValues still works there.
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    return Array.from(new Uint8Array(16), value =>
      value.toString(16).padStart(2, "0")
    ).join("");
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const isForm = options.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };
  if (!isForm) headers["Content-Type"] = "application/json";
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (!res.ok) {
    let detail = `请求失败 (${res.status})`;
    try {
      const body = await res.json();
      detail = errorDetail(body.detail, detail);
    } catch {}
    throw new ApiError(res.status, detail);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}
