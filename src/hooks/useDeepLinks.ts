import useSettings from '@app/hooks/useSettings';
import { MediaServerType } from '@server/constants/server';
import { useEffect, useState } from 'react';

interface useDeepLinksProps {
  mediaUrl?: string;
  mediaUrl4k?: string;
  mediaUrl3d?: string;
  plexAppUrl?: string;
  plexAppUrl4k?: string;
  plexAppUrl3d?: string;
}

const isMobileDevice = () => {
  const userAgent = navigator.userAgent;
  return (
    /iPad|iPhone|iPod|Android/.test(userAgent) ||
    (userAgent.includes('Mac') && navigator.maxTouchPoints > 1)
  );
};

const isAndroid = () => /Android/.test(navigator.userAgent);

const toAndroidIntentUrl = (plexUrl: string, fallbackUrl?: string) => {
  if (!plexUrl.startsWith('plex://')) {
    return plexUrl;
  }

  const intentParts = [
    `intent://${plexUrl.slice('plex://'.length)}#Intent`,
    'scheme=plex',
    'package=com.plexapp.android',
  ];

  if (fallbackUrl) {
    intentParts.push(
      `S.browser_fallback_url=${encodeURIComponent(fallbackUrl)}`
    );
  }

  return `${intentParts.join(';')};end`;
};

const useDeepLinks = ({
  mediaUrl,
  mediaUrl4k,
  mediaUrl3d,
  plexAppUrl,
  plexAppUrl4k,
  plexAppUrl3d,
}: useDeepLinksProps) => {
  const [returnedMediaUrl, setReturnedMediaUrl] = useState(mediaUrl);
  const [returnedMediaUrl4k, setReturnedMediaUrl4k] = useState(mediaUrl4k);
  const [returnedMediaUrl3d, setReturnedMediaUrl3d] = useState(mediaUrl3d);
  const settings = useSettings();

  useEffect(() => {
    const selectUrl = (appUrl?: string, webUrl?: string) => {
      if (
        settings.currentSettings.mediaServerType === MediaServerType.PLEX &&
        isMobileDevice() &&
        appUrl
      ) {
        return isAndroid() ? toAndroidIntentUrl(appUrl, webUrl) : appUrl;
      }

      return webUrl;
    };

    setReturnedMediaUrl(selectUrl(plexAppUrl, mediaUrl));
    setReturnedMediaUrl4k(selectUrl(plexAppUrl4k, mediaUrl4k));
    setReturnedMediaUrl3d(selectUrl(plexAppUrl3d, mediaUrl3d));
  }, [
    plexAppUrl,
    plexAppUrl4k,
    plexAppUrl3d,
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
