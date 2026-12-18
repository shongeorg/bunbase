/// <reference types="astro/client" />

interface ImportMetaEnv {
  readonly PUBLIC_BUNBASE_PROJECT_ID?: string;
  readonly PUBLIC_BUNBASE_PUBLIC_KEY?: string;
  readonly PUBLIC_BUNBASE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
