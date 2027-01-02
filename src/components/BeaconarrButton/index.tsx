import BeaconarrLogo from '@app/assets/services/beaconarr.svg';
import Button from '@app/components/Common/Button';
import Tooltip from '@app/components/Common/Tooltip';
import useBeaconarrUrl from '@app/hooks/useBeaconarr';
import defineMessages from '@app/utils/defineMessages';
import { MediaStatus } from '@server/constants/media';
import type Media from '@server/entity/Media';
import { useIntl } from 'react-intl';

export const messages = defineMessages('components.BeaconarrButton', {
  follow: 'Follow in Beaconarr',
});

interface BeaconarrButtonProps {
  mediaType: 'movie' | 'tv';
  tmdbId: number;
  media?: Media;
}

/** Only shown once Seerr knows of the title, as Beaconarr has nothing before. */
const BeaconarrButton = ({
  mediaType,
  tmdbId,
  media,
}: BeaconarrButtonProps) => {
  const intl = useIntl();
  const url = useBeaconarrUrl(mediaType, tmdbId);
  const isKnown =
    media &&
    [media.status, media.status4k, media.status3d].some(
      (status) => status !== undefined && status !== MediaStatus.UNKNOWN
    );

  if (!url || !isKnown) {
    return null;
  }

  const label = intl.formatMessage(messages.follow);

  return (
    <Tooltip content={label}>
      <Button
        as="a"
        buttonType="ghost"
        href={url}
        target="_blank"
        rel="noreferrer"
        aria-label={label}
        className="ml-2 first:ml-0"
      >
        <BeaconarrLogo className="!mr-0" />
      </Button>
    </Tooltip>
  );
};

export default BeaconarrButton;
