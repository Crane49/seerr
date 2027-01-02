import { Permission, useUser } from '@app/hooks/useUser';
import type { BeaconarrSettings } from '@server/lib/settings';
import useSWR from 'swr';

/**
 * Returns the address of a title in Beaconarr. Undefined if Beaconarr isn't set
 * up, and for everyone but admins, as the link leads to Beaconarr's sign-in.
 */
const useBeaconarrUrl = (
  mediaType: 'movie' | 'tv',
  tmdbId: number
): string | undefined => {
  const { hasPermission } = useUser();
  const { data } = useSWR<BeaconarrSettings>(
    hasPermission(Permission.ADMIN) ? '/api/v1/settings/beaconarr' : null,
    { revalidateOnFocus: false }
  );

  return data?.url ? `${data.url}/#title/${mediaType}/${tmdbId}` : undefined;
};

export default useBeaconarrUrl;
