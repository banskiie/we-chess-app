// Central runtime config. EXPO_PUBLIC_* vars are inlined by Expo at build time.
export const ENV = {
  API_URL: process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8000",
}
