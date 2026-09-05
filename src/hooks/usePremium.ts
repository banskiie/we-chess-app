import { useQuery } from '@tanstack/react-query';
import { getProfile } from '@/api/auth';
import { useAuth } from '@/stores/authStore';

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
export function usePremium(): { isPremium: boolean; ready: boolean } {
  const token = useAuth((s) => s.token);
  const { data, isPending, isError } = useQuery({
    queryKey: ['profile'],
    queryFn: getProfile,
    enabled: !!token,
  });

  // Signed out is a settled answer, not a pending one — there is no profile
  // coming. A failed fetch is settled too: the gate stays closed, which is the
  // safe direction, and the screen behind it says what went wrong.
  if (!token) return { isPremium: false, ready: true };
  return { isPremium: !!data?.isPremium, ready: !isPending || isError };
}
