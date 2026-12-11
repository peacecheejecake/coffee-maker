/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_VAPID_PUBLIC_KEY?: string;
  /** Set for Android builds that carry a Firebase config (google-services.json); see createNativePush. */
  readonly VITE_ANDROID_PUSH?: string;
  /** QA builds of the native shell only. */
  readonly VITE_NATIVE_START_PATH?: string;
}
