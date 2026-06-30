/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_MAGEN3_API_BASE?: string;
  readonly VITE_DEFAULT_AGENT_ID?: string;
  readonly VITE_DEFAULT_GATEWAY_URL?: string;
  readonly VITE_MAGEN3_CONTRACT_HASH?: string;
  readonly VITE_CASPER_RPC_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
