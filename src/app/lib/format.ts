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
  return value.trim().replace(/\/+$/, "");
}

export function isRealCasperDeployHash(value: string) {
  return /^[a-f0-9]{64}$/i.test(value.trim().replace(/^hash-/i, ""));
}
