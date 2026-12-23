import useSettings from '@app/hooks/useSettings';
import { MediaServerType } from '@server/constants/server';
import { useEffect, useState } from 'react';

interface useDeepLinksProps {
  mediaUrl?: string;
  mediaUrl4k?: string;
  mediaUrl3d?: string;
  iOSPlexUrl?: string;
  iOSPlexUrl4k?: string;
  iOSPlexUrl3d?: string;
}

const useDeepLinks = ({
  mediaUrl,
  mediaUrl4k,
  mediaUrl3d,
  iOSPlexUrl,
  iOSPlexUrl4k,
  iOSPlexUrl3d,
}: useDeepLinksProps) => {
  const [returnedMediaUrl, setReturnedMediaUrl] = useState(mediaUrl);
  const [returnedMediaUrl4k, setReturnedMediaUrl4k] = useState(mediaUrl4k);
  const [returnedMediaUrl3d, setReturnedMediaUrl3d] = useState(mediaUrl3d);
  const settings = useSettings();

  useEffect(() => {
    if (
      settings.currentSettings.mediaServerType === MediaServerType.PLEX &&
      (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1))
    ) {
      setReturnedMediaUrl(iOSPlexUrl);
      setReturnedMediaUrl4k(iOSPlexUrl4k);
      setReturnedMediaUrl3d(iOSPlexUrl3d);
    } else {
      setReturnedMediaUrl(mediaUrl);
      setReturnedMediaUrl4k(mediaUrl4k);
      setReturnedMediaUrl3d(mediaUrl3d);
    }
  }, [
    iOSPlexUrl,
    iOSPlexUrl4k,
    iOSPlexUrl3d,
    mediaUrl,
    mediaUrl4k,
    mediaUrl3d,
    settings.currentSettings.mediaServerType,
  ]);

  return {
    mediaUrl: returnedMediaUrl,
    mediaUrl4k: returnedMediaUrl4k,
    mediaUrl3d: returnedMediaUrl3d,
  };
};

export default useDeepLinks;
