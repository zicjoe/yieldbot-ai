import type { WalletConnection } from "../types";

const REQUESTS_TIMEOUT_MS = 30 * 60 * 1000;
const INJECTION_WAIT_MS = 3500;

type CasperWalletProviderInstance = {
  requestConnection: () => Promise<boolean | unknown>;
  getActivePublicKey: () => Promise<string>;
  isConnected?: () => Promise<boolean>;
  disconnectFromSite?: () => Promise<boolean>;
  sign?: (deployJson: string, publicKey: string) => Promise<unknown>;
};

type CasperWalletProviderConstructor = (options?: { timeout?: number }) => CasperWalletProviderInstance;
type CasperWalletProviderGlobal = CasperWalletProviderConstructor | CasperWalletProviderInstance;

declare global {
  interface Window {
    CasperWalletProvider?: CasperWalletProviderGlobal;
    CasperWalletEventTypes?: unknown;
  }
}

function providerLooksUsable(value: unknown): value is CasperWalletProviderGlobal {
  return typeof value === "function" || Boolean(value && typeof value === "object" && "requestConnection" in value);
}

export function isCasperWalletInstalled() {
  return typeof window !== "undefined" && providerLooksUsable(window.CasperWalletProvider);
}

export function walletEnvironmentHint() {
  if (typeof window === "undefined") return "Open YieldBot in a desktop browser with the Casper Wallet extension installed.";
  if (window.location.protocol === "file:") return "Open YieldBot through the Vite dev URL, not directly from a local file.";
  if (!window.isSecureContext && !/^localhost$|^127\.0\.0\.1$/.test(window.location.hostname)) {
    return "Casper Wallet works best on HTTPS domains or localhost during development.";
  }
  return "Install/unlock Casper Wallet, allow this site, then click Connect again.";
}

export async function waitForCasperWalletProvider(timeoutMs = INJECTION_WAIT_MS) {
  if (isCasperWalletInstalled()) return true;

  const startedAt = Date.now();
  await new Promise<void>((resolve) => {
    const timer = window.setInterval(() => {
      if (isCasperWalletInstalled() || Date.now() - startedAt >= timeoutMs) {
        window.clearInterval(timer);
        resolve();
      }
    }, 100);
  });

  return isCasperWalletInstalled();
}

export function getCasperWalletProvider() {
  if (!isCasperWalletInstalled() || !window.CasperWalletProvider) {
    throw new Error(`Casper Wallet extension was not detected. ${walletEnvironmentHint()}`);
  }

  const providerOrFactory = window.CasperWalletProvider;
  if (typeof providerOrFactory === "function") {
    return providerOrFactory({ timeout: REQUESTS_TIMEOUT_MS });
  }

  return providerOrFactory;
}

async function readPublicKey(provider: CasperWalletProviderInstance) {
  const publicKey = await provider.getActivePublicKey();
  if (!publicKey) {
    throw new Error("Casper Wallet connected, but no active public key was returned. Unlock the wallet and select an account for this site.");
  }
  return publicKey;
}

export async function connectCasperWallet(): Promise<WalletConnection> {
  const detected = await waitForCasperWalletProvider();
  if (!detected) {
    throw new Error(`Casper Wallet extension was not detected. ${walletEnvironmentHint()}`);
  }

  const provider = getCasperWalletProvider();
  let alreadyConnected = false;

  if (provider.isConnected) {
    try {
      alreadyConnected = await provider.isConnected();
    } catch {
      alreadyConnected = false;
    }
  }

  if (!alreadyConnected) {
    const result = await provider.requestConnection();
    if (result === false) {
      throw new Error("Wallet connection was rejected or cancelled.");
    }
  }

  const publicKey = await readPublicKey(provider);
  return { publicKey, providerName: "Casper Wallet" };
}

export async function restoreCasperWalletConnection(): Promise<WalletConnection | null> {
  const detected = await waitForCasperWalletProvider(1200);
  if (!detected) return null;

  const provider = getCasperWalletProvider();

  if (provider.isConnected) {
    const connected = await provider.isConnected().catch(() => false);
    if (!connected) return null;
  }

  const publicKey = await provider.getActivePublicKey().catch(() => "");
  if (!publicKey) return null;
  return { publicKey, providerName: "Casper Wallet" };
}

export async function disconnectCasperWallet() {
  const provider = getCasperWalletProvider();
  if (provider.disconnectFromSite) await provider.disconnectFromSite();
}
