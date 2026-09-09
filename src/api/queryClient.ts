import { QueryClient } from "@tanstack/react-query"

/**
 * The app's ONE QueryClient.
 *
 * It used to be constructed inside the root layout's module scope, which meant
 * only components could reach it — through useQueryClient(). Signing out is not
 * a component: logout() lives in api/auth.ts and had no way to empty the
 * cache, so every answer the server had given about the previous account
 * survived into the next one. Sign out as A, sign in as B, and B was shown A's
 * profile, A's rating and A's game list until each query happened to refetch.
 *
 * Living here it is importable from anywhere, and the layout hands this exact
 * instance to QueryClientProvider — so useQueryClient() in a component and this
 * import in a plain function are the same object.
 */
export const queryClient = new QueryClient()
