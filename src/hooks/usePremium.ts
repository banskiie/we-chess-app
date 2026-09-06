import { useQuery } from '@tanstack/react-query';
import { getProfile } from '@/api/auth';
import { useAuth } from '@/stores/authStore';

/**
 * DEMO PREVIEW. While this is true every premium feature is unlocked for
 * everyone, and the tier markers become "coming soon" labels rather than locks.
 *
 * There is nothing to buy yet, so gating the demo would only hide the work.
 * Flip this to false to turn real gating back on — nothing else changes, and
 * the server has the matching switch in middleware/auth.js. Both must be
 * flipped: this one alone would only re-lock the UI, and the API is reachable
 * without it.
 */
export const PREMIUM_PREVIEW = true;

/**
 * Whether this account is on the paid tier.
 *
 * Reads the same ['profile'] query the settings screen uses, so there is one
 * fetch and one cache entry — invalidating it after any change flips every
 * gated surface at once.
 *
 * The tier is NOT in the JWT (the server signs only { sub }), so it comes back
 * fresh on every profile fetch: granting or revoking premium takes effect on
 * the next refetch, with no re-login.
 *
 * `ready` matters as much as `isPremium`. Before the profile lands, `isPremium`
 * is false simply because nothing is known yet, and rendering a locked state on
 * that would flash a paywall at a paying subscriber every cold start.
 */
export function usePremium(): {
  /** Effective access — true for everyone while PREMIUM_PREVIEW is on. */
  isPremium: boolean;
  ready: boolean;
  /** Access was granted by the PREVIEW, not by the account. Drives the
   *  "coming soon" markers, so the tier stays visible while it is free. */
  previewing: boolean;
} {
  const token = useAuth((s) => s.token);
  const { data, isPending, isError } = useQuery({
    queryKey: ['profile'],
    queryFn: getProfile,
    enabled: !!token,
  });

  // Signed out is a settled answer, not a pending one — there is no profile
  // coming. A failed fetch is settled too: the gate stays closed, which is the
  // safe direction, and the screen behind it says what went wrong.
  const paid = !!token && !!data?.isPremium;
  return {
    isPremium: PREMIUM_PREVIEW || paid,
    ready: !token ? true : !isPending || isError,
    previewing: PREMIUM_PREVIEW && !paid,
  };
}
