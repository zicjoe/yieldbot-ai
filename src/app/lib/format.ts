export function now() {
  return new Date().toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function shortAddress(value: string, left = 8, right = 6) {
  if (!value) return "Not connected";
  if (value.length <= left + right + 1) return value;
  return `${value.slice(0, left)}…${value.slice(-right)}`;
}

export function cleanBaseUrl(value: string) {
  const raw = (value || "").trim();
  if (!raw) return "";

  try {
    const url = new URL(raw);
    url.hash = "";
    url.search = "";

    // People often paste https://api.example.com/api/health or another API route.
    // YieldBot stores only the backend origin because the client app appends routes itself.
    const apiIndex = url.pathname.indexOf("/api");
    url.pathname = apiIndex >= 0 ? url.pathname.slice(0, apiIndex) || "/" : url.pathname;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return raw.replace(/\/api(?:\/.*)?$/i, "").replace(/\/+$/, "");
  }
}

export function isRealCasperDeployHash(value: string) {
  return /^[a-f0-9]{64}$/i.test(value.trim().replace(/^hash-/i, ""));
}
