import ButtonWithDropdown from '@app/components/Common/ButtonWithDropdown';
import RequestModal from '@app/components/RequestModal';
import useSettings from '@app/hooks/useSettings';
import useToasts from '@app/hooks/useToasts';
import { Permission, useUser } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline';
import {
  CheckIcon,
  InformationCircleIcon,
  MagnifyingGlassIcon,
  XMarkIcon,
} from '@heroicons/react/24/solid';
import { MediaRequestStatus, MediaStatus } from '@server/constants/media';
import type Media from '@server/entity/Media';
import type { MediaRequest } from '@server/entity/MediaRequest';
import type { SearchMediaResponse } from '@server/interfaces/api/mediaInterfaces';
import type { MediaVersion } from '@server/utils/mediaVersion';
import { getVersion } from '@server/utils/mediaVersion';
import axios from 'axios';
import { useMemo, useState } from 'react';
import { useIntl } from 'react-intl';
import { mutate } from 'swr';

const messages = defineMessages('components.RequestButton', {
  viewrequest: 'View Request',
  viewrequest4k: 'View 4K Request',
  viewrequest3d: 'View 3D Request',
  requestmore: 'Request More',
  requestmore4k: 'Request More in 4K',
  approverequest: 'Approve Request',
  approverequest4k: 'Approve 4K Request',
  approverequest3d: 'Approve 3D Request',
  declinerequest: 'Decline Request',
  declinerequest4k: 'Decline 4K Request',
  declinerequest3d: 'Decline 3D Request',
  approverequests:
    'Approve {requestCount, plural, one {Request} other {{requestCount} Requests}}',
  declinerequests:
    'Decline {requestCount, plural, one {Request} other {{requestCount} Requests}}',
  approve4krequests:
    'Approve {requestCount, plural, one {4K Request} other {{requestCount} 4K Requests}}',
  decline4krequests:
    'Decline {requestCount, plural, one {4K Request} other {{requestCount} 4K Requests}}',
  searchagain: 'Search Again',
  searchagain4k: 'Search Again in 4K',
  searchagain3d: 'Search Again in 3D',
  searchstarted: '{arr} is searching for a download.',
  searchunreleased:
    'Not released yet. {arr} is still waiting for the release date.',
  searchnothingmissing:
    '{arr} has nothing left to search for. Anything already downloaded will show up here soon.',
  searchnotfound: 'This title is no longer in {arr}.',
  searcherror: 'Something went wrong while starting the search in {arr}.',
});

interface ButtonOption {
  id: string;
  text: string;
  /** Left out when the button only opens the dropdown */
  action?: () => void;
  svg?: React.ReactNode;
}

interface RequestButtonProps {
  mediaType: 'movie' | 'tv';
  onUpdate: () => void;
  tmdbId: number;
  media?: Media;
  isShowComplete?: boolean;
  is4kShowComplete?: boolean;
}

const RequestButton = ({
  tmdbId,
  onUpdate,
  media,
  mediaType,
  isShowComplete = false,
  is4kShowComplete = false,
}: RequestButtonProps) => {
  const intl = useIntl();
  const settings = useSettings();
  const { user, hasPermission } = useUser();
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [showRequest4kModal, setShowRequest4kModal] = useState(false);
  const [showRequest3dModal, setShowRequest3dModal] = useState(false);
  const [editRequest, setEditRequest] = useState(false);
  const { addToast } = useToasts();
  const [isSearching, setIsSearching] = useState(false);

  // All pending requests
  const activeRequests = media?.requests.filter(
    (request) =>
      request.status === MediaRequestStatus.PENDING &&
      !request.is4k &&
      !request.is3d
  );
  const active4kRequests = media?.requests.filter(
    (request) => request.status === MediaRequestStatus.PENDING && request.is4k
  );

  // Movies only, so there is never more than one
  const active3dRequest = media?.requests.find(
    (request) => request.status === MediaRequestStatus.PENDING && request.is3d
  );

  // Current user's pending request, or the first pending request
  const activeRequest = useMemo(() => {
    return activeRequests && activeRequests.length > 0
      ? (activeRequests.find(
          (request) => request.requestedBy.id === user?.id
        ) ?? activeRequests[0])
      : undefined;
  }, [activeRequests, user]);
  const active4kRequest = useMemo(() => {
    return active4kRequests && active4kRequests.length > 0
      ? (active4kRequests.find(
          (request) => request.requestedBy.id === user?.id
        ) ?? active4kRequests[0])
      : undefined;
  }, [active4kRequests, user]);

  const modifyRequest = async (
    request: MediaRequest,
    type: 'approve' | 'decline'
  ) => {
    const response = await axios.post(`/api/v1/request/${request.id}/${type}`);

    if (response) {
      onUpdate();
      mutate('/api/v1/request/count');
    }
  };

  const modifyRequests = async (
    requests: MediaRequest[],
    type: 'approve' | 'decline'
  ): Promise<void> => {
    if (!requests) {
      return;
    }

    await Promise.all(
      requests.map(async (request) => {
        return axios.post(`/api/v1/request/${request.id}/${type}`);
      })
    );

    onUpdate();
    mutate('/api/v1/request/count');
  };

  const searchAgain = async (version: MediaVersion) => {
    if (!media || isSearching) {
      return;
    }

    const arr = mediaType === 'movie' ? 'Radarr' : 'Sonarr';

    setIsSearching(true);
    try {
      const {
        data: { result },
      } = await axios.post<SearchMediaResponse>(
        `/api/v1/media/${media.id}/search`,
        { is4k: version === '4k', is3d: version === '3d' }
      );

      addToast(
        intl.formatMessage(
          result === 'started'
            ? messages.searchstarted
            : result === 'unreleased'
              ? messages.searchunreleased
              : messages.searchnothingmissing,
          { arr }
        ),
        {
          appearance: result === 'started' ? 'success' : 'info',
          autoDismiss: true,
        }
      );
      onUpdate();
    } catch (e) {
      addToast(
        intl.formatMessage(
          axios.isAxiosError(e) && e.response?.status === 404
            ? messages.searchnotfound
            : messages.searcherror,
          { arr }
        ),
        { appearance: 'error', autoDismiss: true }
      );
    } finally {
      setIsSearching(false);
    }
  };

  const buttons: ButtonOption[] = [];

  // If there are pending requests, show request management options first
  if (activeRequest || active4kRequest) {
    if (
      activeRequest &&
      (activeRequest.requestedBy.id === user?.id ||
        (activeRequests?.length === 1 &&
          hasPermission(Permission.MANAGE_REQUESTS)))
    ) {
      buttons.push({
        id: 'active-request',
        text: intl.formatMessage(messages.viewrequest),
        action: () => {
          setEditRequest(true);
          setShowRequestModal(true);
        },
        svg: <InformationCircleIcon />,
      });
    }

    if (
      activeRequest &&
      hasPermission(Permission.MANAGE_REQUESTS) &&
      mediaType === 'movie'
    ) {
      buttons.push(
        {
          id: 'approve-request',
          text: intl.formatMessage(messages.approverequest),
          action: () => {
            modifyRequest(activeRequest, 'approve');
          },
          svg: <CheckIcon />,
        },
        {
          id: 'decline-request',
          text: intl.formatMessage(messages.declinerequest),
          action: () => {
            modifyRequest(activeRequest, 'decline');
          },
          svg: <XMarkIcon />,
        }
      );
    } else if (
      activeRequests &&
      activeRequests.length > 0 &&
      hasPermission(Permission.MANAGE_REQUESTS) &&
      mediaType === 'tv'
    ) {
      buttons.push(
        {
          id: 'approve-request-batch',
          text: intl.formatMessage(messages.approverequests, {
            requestCount: activeRequests.length,
          }),
          action: () => {
            modifyRequests(activeRequests, 'approve');
          },
          svg: <CheckIcon />,
        },
        {
          id: 'decline-request-batch',
          text: intl.formatMessage(messages.declinerequests, {
            requestCount: activeRequests.length,
          }),
          action: () => {
            modifyRequests(activeRequests, 'decline');
          },
          svg: <XMarkIcon />,
        }
      );
    }

    if (
      active4kRequest &&
      (active4kRequest.requestedBy.id === user?.id ||
        (active4kRequests?.length === 1 &&
          hasPermission(Permission.MANAGE_REQUESTS)))
    ) {
      buttons.push({
        id: 'active-4k-request',
        text: intl.formatMessage(messages.viewrequest4k),
        action: () => {
          setEditRequest(true);
          setShowRequest4kModal(true);
        },
        svg: <InformationCircleIcon />,
      });
    }

    if (
      active4kRequest &&
      hasPermission(Permission.MANAGE_REQUESTS) &&
      mediaType === 'movie'
    ) {
      buttons.push(
        {
          id: 'approve-4k-request',
          text: intl.formatMessage(messages.approverequest4k),
          action: () => {
            modifyRequest(active4kRequest, 'approve');
          },
          svg: <CheckIcon />,
        },
        {
          id: 'decline-4k-request',
          text: intl.formatMessage(messages.declinerequest4k),
          action: () => {
            modifyRequest(active4kRequest, 'decline');
          },
          svg: <XMarkIcon />,
        }
      );
    } else if (
      active4kRequests &&
      active4kRequests.length > 0 &&
      hasPermission(Permission.MANAGE_REQUESTS) &&
      mediaType === 'tv'
    ) {
      buttons.push(
        {
          id: 'approve-4k-request-batch',
          text: intl.formatMessage(messages.approve4krequests, {
            requestCount: active4kRequests.length,
          }),
          action: () => {
            modifyRequests(active4kRequests, 'approve');
          },
          svg: <CheckIcon />,
        },
        {
          id: 'decline-4k-request-batch',
          text: intl.formatMessage(messages.decline4krequests, {
            requestCount: active4kRequests.length,
          }),
          action: () => {
            modifyRequests(active4kRequests, 'decline');
          },
          svg: <XMarkIcon />,
        }
      );
    }
  }

  if (active3dRequest) {
    if (
      active3dRequest.requestedBy.id === user?.id ||
      hasPermission(Permission.MANAGE_REQUESTS)
    ) {
      buttons.push({
        id: 'active-3d-request',
        text: intl.formatMessage(messages.viewrequest3d),
        action: () => {
          setEditRequest(true);
          setShowRequest3dModal(true);
        },
        svg: <InformationCircleIcon />,
      });
    }

    if (hasPermission(Permission.MANAGE_REQUESTS)) {
      buttons.push(
        {
          id: 'approve-3d-request',
          text: intl.formatMessage(messages.approverequest3d),
          action: () => {
            modifyRequest(active3dRequest, 'approve');
          },
          svg: <CheckIcon />,
        },
        {
          id: 'decline-3d-request',
          text: intl.formatMessage(messages.declinerequest3d),
          action: () => {
            modifyRequest(active3dRequest, 'decline');
          },
          svg: <XMarkIcon />,
        }
      );
    }
  }

  // Standard request button
  if (
    (!media ||
      media.status === MediaStatus.UNKNOWN ||
      (media.status === MediaStatus.DELETED && !activeRequest)) &&
    hasPermission(
      [
        Permission.REQUEST,
        mediaType === 'movie'
          ? Permission.REQUEST_MOVIE
          : Permission.REQUEST_TV,
      ],
      { type: 'or' }
    )
  ) {
    buttons.push({
      id: 'request',
      text: intl.formatMessage(globalMessages.request),
      action: () => {
        setEditRequest(false);
        setShowRequestModal(true);
      },
      svg: <ArrowDownTrayIcon />,
    });
  } else if (
    mediaType === 'tv' &&
    (!activeRequest || activeRequest.requestedBy.id !== user?.id) &&
    hasPermission([Permission.REQUEST, Permission.REQUEST_TV], {
      type: 'or',
    }) &&
    media &&
    media.status !== MediaStatus.BLOCKLISTED &&
    !isShowComplete
  ) {
    buttons.push({
      id: 'request-more',
      text: intl.formatMessage(messages.requestmore),
      action: () => {
        setEditRequest(false);
        setShowRequestModal(true);
      },
      svg: <ArrowDownTrayIcon />,
    });
  }

  // 4K request button
  if (
    (!media ||
      media.status4k === MediaStatus.UNKNOWN ||
      (media.status4k === MediaStatus.DELETED && !active4kRequest)) &&
    hasPermission(
      [
        Permission.REQUEST_4K,
        mediaType === 'movie'
          ? Permission.REQUEST_4K_MOVIE
          : Permission.REQUEST_4K_TV,
      ],
      { type: 'or' }
    ) &&
    ((settings.currentSettings.movie4kEnabled && mediaType === 'movie') ||
      (settings.currentSettings.series4kEnabled && mediaType === 'tv'))
  ) {
    buttons.push({
      id: 'request4k',
      text: intl.formatMessage(globalMessages.request4k),
      action: () => {
        setEditRequest(false);
        setShowRequest4kModal(true);
      },
      svg: <ArrowDownTrayIcon />,
    });
  } else if (
    mediaType === 'tv' &&
    (!active4kRequest || active4kRequest.requestedBy.id !== user?.id) &&
    hasPermission([Permission.REQUEST_4K, Permission.REQUEST_4K_TV], {
      type: 'or',
    }) &&
    media &&
    media.status4k !== MediaStatus.BLOCKLISTED &&
    !is4kShowComplete &&
    settings.currentSettings.series4kEnabled
  ) {
    buttons.push({
      id: 'request-more-4k',
      text: intl.formatMessage(messages.requestmore4k),
      action: () => {
        setEditRequest(false);
        setShowRequest4kModal(true);
      },
      svg: <ArrowDownTrayIcon />,
    });
  }

  // 3D request button
  if (
    mediaType === 'movie' &&
    settings.currentSettings.movie3dEnabled &&
    hasPermission(Permission.REQUEST_3D) &&
    (!media ||
      media.status3d === MediaStatus.UNKNOWN ||
      (media.status3d === MediaStatus.DELETED && !active3dRequest))
  ) {
    buttons.push({
      id: 'request3d',
      text: intl.formatMessage(globalMessages.request3d),
      action: () => {
        setEditRequest(false);
        setShowRequest3dModal(true);
      },
      svg: <ArrowDownTrayIcon />,
    });
  }

  // Search again for versions that were requested but are not complete yet
  (['', '4k', '3d'] as const).forEach((version) => {
    const status = media?.[`status${version}`];

    if (
      (status === MediaStatus.PROCESSING ||
        status === MediaStatus.PARTIALLY_AVAILABLE) &&
      (hasPermission(Permission.MANAGE_REQUESTS) ||
        media?.requests.some(
          (request) =>
            request.requestedBy.id === user?.id &&
            getVersion(request) === version &&
            (request.status === MediaRequestStatus.APPROVED ||
              request.status === MediaRequestStatus.COMPLETED)
        ))
    ) {
      buttons.push({
        id: `search-again${version}`,
        text: intl.formatMessage(messages[`searchagain${version}`]),
        action: () => {
          searchAgain(version);
        },
        svg: <MagnifyingGlassIcon />,
      });
    }
  });

  // When only 4K or 3D can be requested, keep the main button as "Request" and
  // list the versions in the dropdown, so it looks the same for every title
  const onlyOtherVersions = [
    'request4k',
    'request-more-4k',
    'request3d',
  ].includes(buttons[0]?.id);

  const [buttonOne, ...others] = onlyOtherVersions
    ? [
        {
          id: 'request-version',
          text: intl.formatMessage(globalMessages.request),
          action: undefined,
          svg: <ArrowDownTrayIcon />,
        },
        ...buttons,
      ]
    : buttons;

  if (!buttonOne) {
    return null;
  }

  return (
    <>
      <RequestModal
        tmdbId={tmdbId}
        show={showRequestModal}
        type={mediaType}
        editRequest={editRequest ? activeRequest : undefined}
        onComplete={() => {
          onUpdate();
          setShowRequestModal(false);
        }}
        onCancel={() => setShowRequestModal(false)}
      />
      <RequestModal
        tmdbId={tmdbId}
        show={showRequest4kModal}
        type={mediaType}
        editRequest={editRequest ? active4kRequest : undefined}
        is4k
        onComplete={() => {
          onUpdate();
          setShowRequest4kModal(false);
        }}
        onCancel={() => setShowRequest4kModal(false)}
      />
      {mediaType === 'movie' && (
        <RequestModal
          tmdbId={tmdbId}
          show={showRequest3dModal}
          type="movie"
          editRequest={editRequest ? active3dRequest : undefined}
          is3d
          onComplete={() => {
            onUpdate();
            setShowRequest3dModal(false);
          }}
          onCancel={() => setShowRequest3dModal(false)}
        />
      )}
      <ButtonWithDropdown
        text={
          <>
            {buttonOne.svg}
            <span>{buttonOne.text}</span>
          </>
        }
        onClick={buttonOne.action}
        opensDropdown={onlyOtherVersions}
        className="ml-2"
      >
        {others && others.length > 0
          ? others.map((button) => (
              <ButtonWithDropdown.Item
                onClick={button.action}
                key={`request-option-${button.id}`}
              >
                {button.svg}
                <span>{button.text}</span>
              </ButtonWithDropdown.Item>
            ))
          : null}
      </ButtonWithDropdown>
    </>
  );
};

export default RequestButton;
