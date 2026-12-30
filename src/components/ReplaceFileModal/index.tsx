import { messages as beaconarrMessages } from '@app/components/BeaconarrButton';
import Modal from '@app/components/Common/Modal';
import useBeaconarrUrl from '@app/hooks/useBeaconarr';
import useToasts from '@app/hooks/useToasts';
import defineMessages from '@app/utils/defineMessages';
import { formatBytes } from '@app/utils/numberHelpers';
import { Transition } from '@headlessui/react';
import type { ReplacementReason } from '@server/constants/replacement';
import {
  REPLACEMENT_NOTE_MAX_LENGTH,
  REPLACEMENT_REASONS,
} from '@server/constants/replacement';
import type {
  MediaFile,
  MediaFilesResponse,
  ReplaceMediaFileResponse,
} from '@server/interfaces/api/mediaInterfaces';
import type { MediaVersion } from '@server/utils/mediaVersion';
import axios from 'axios';
import { useState } from 'react';
import { useIntl } from 'react-intl';
import useSWR from 'swr';

const messages = defineMessages('components.ReplaceFileModal', {
  replacemovie: 'Replace Movie',
  replacemovie4k: 'Replace 4K Movie',
  replacemovie3d: 'Replace 3D Movie',
  replaceepisode: 'Replace an Episode',
  replaceepisode4k: 'Replace a 4K Episode',
  replacing: 'Replacing…',
  description:
    'This deletes the file, blocks the release it came from, and searches {arr} for a new one. It will be unavailable until a new release is found and downloaded.',
  seasonpackwarning:
    'If this episode came from a season pack, the whole pack is blocked and {arr} may search for the full season. Other episodes are not deleted.',
  season: 'Season',
  seasonnumber: 'Season {seasonNumber}',
  specials: 'Specials',
  episode: 'Episode',
  episodelabel: '{episodeNumber}. {title}',
  selectepisode: 'Select an episode',
  file: 'File',
  reason: 'Reason (optional)',
  reasonnone: 'No reason given',
  reasonlanguage: 'Wrong language',
  reasonmovie: 'Wrong movie',
  reasonepisode: 'Wrong episode',
  reasonquality: 'Bad picture or sound',
  reasonother: 'Other',
  reasonnote: 'Note (optional)',
  nofiles: '{arr} has no files for this title.',
  loaderror: 'Something went wrong while retrieving files from {arr}.',
  replaceerror: 'Something went wrong while replacing the file.',
  success: 'File deleted. Searching for a replacement.',
  successnotblocked:
    'File deleted. Searching for a replacement, but the old release could not be blocked and may be downloaded again.',
  searchfailed:
    'File deleted, but the search could not be started. Search for it in {arr}.',
});

const getReasonLabel = (
  reason: ReplacementReason,
  mediaType: 'movie' | 'tv'
) => {
  switch (reason) {
    case 'wrong_language':
      return messages.reasonlanguage;
    case 'wrong_title':
      return mediaType === 'movie'
        ? messages.reasonmovie
        : messages.reasonepisode;
    case 'bad_quality':
      return messages.reasonquality;
    case 'other':
      return messages.reasonother;
  }
};

/** The name of this action, for the buttons that open the modal. */
export const getReplaceLabel = (
  mediaType: 'movie' | 'tv',
  version: MediaVersion = ''
) => {
  if (mediaType === 'movie') {
    return messages[`replacemovie${version}`];
  }

  return version === '4k' ? messages.replaceepisode4k : messages.replaceepisode;
};

interface ReplaceFileModalProps {
  show: boolean;
  mediaId: number;
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  version?: MediaVersion;
  /** Preselects an episode, for example the one an issue was reported for. */
  seasonNumber?: number;
  episodeNumber?: number;
  /** The issue this was opened from. */
  issueId?: number;
  onCancel: () => void;
  onComplete: () => void;
}

const ReplaceFileForm = ({
  mediaId,
  tmdbId,
  mediaType,
  version = '',
  seasonNumber,
  episodeNumber,
  issueId,
  onCancel,
  onComplete,
}: Omit<ReplaceFileModalProps, 'show'>) => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const [isReplacing, setIsReplacing] = useState(false);
  const [chosenSeason, setChosenSeason] = useState<number>();
  const [reason, setReason] = useState<ReplacementReason | ''>('');
  const [reasonNote, setReasonNote] = useState('');
  const beaconarrUrl = useBeaconarrUrl(mediaType, tmdbId);
  const [chosenFileId, setChosenFileId] = useState<number>();
  const { data, error } = useSWR<MediaFilesResponse>(
    `/api/v1/media/${mediaId}/files?is4k=${version === '4k'}&is3d=${version === '3d'}`,
    { revalidateOnFocus: false, dedupingInterval: 0 }
  );

  const arr = mediaType === 'movie' ? 'Radarr' : 'Sonarr';
  const files = data?.files ?? [];
  const seasons = [...new Set(files.map((file) => file.seasonNumber))];
  const season =
    chosenSeason ??
    (seasons.includes(seasonNumber) ? seasonNumber : seasons[0]);
  const seasonFiles = files.filter((file) => file.seasonNumber === season);

  let selectedFile: MediaFile | undefined;
  if (mediaType === 'movie') {
    selectedFile = files[0];
  } else if (chosenFileId !== undefined) {
    selectedFile = seasonFiles.find((file) => file.id === chosenFileId);
  } else if (episodeNumber && season === seasonNumber) {
    selectedFile = seasonFiles.find((file) =>
      file.episodes?.some((episode) => episode.episodeNumber === episodeNumber)
    );
  }

  const replaceFile = async () => {
    if (!selectedFile) {
      return;
    }

    setIsReplacing(true);
    try {
      const { data: result } = await axios.post<ReplaceMediaFileResponse>(
        `/api/v1/media/${mediaId}/replace`,
        {
          fileId: selectedFile.id,
          is4k: version === '4k',
          is3d: version === '3d',
          reason: reason || null,
          reasonNote: reason === 'other' ? reasonNote : null,
          issueId: issueId ?? null,
        }
      );

      const message = !result.searchStarted
        ? messages.searchfailed
        : !result.releaseBlocked
          ? messages.successnotblocked
          : messages.success;

      addToast(
        <>
          {intl.formatMessage(message, { arr })}
          {beaconarrUrl && (
            <a
              href={beaconarrUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-2 block font-medium text-indigo-400 hover:underline"
            >
              {intl.formatMessage(beaconarrMessages.follow)}
            </a>
          )}
        </>,
        {
          appearance: message === messages.success ? 'success' : 'warning',
          // The link has to stay long enough to be clicked
          autoDismiss: message === messages.success && !beaconarrUrl,
        }
      );
      onComplete();
    } catch {
      addToast(intl.formatMessage(messages.replaceerror), {
        appearance: 'error',
        autoDismiss: true,
      });
      setIsReplacing(false);
    }
  };

  return (
    <Modal
      title={intl.formatMessage(getReplaceLabel(mediaType, version))}
      loading={!data && !error}
      backgroundClickable={!isReplacing}
      onCancel={onCancel}
      cancelButtonProps={{ disabled: isReplacing }}
      onOk={() => replaceFile()}
      okText={intl.formatMessage(
        isReplacing ? messages.replacing : getReplaceLabel(mediaType, version)
      )}
      okButtonType="danger"
      okDisabled={!selectedFile || isReplacing}
    >
      {error ? (
        <p>{intl.formatMessage(messages.loaderror, { arr })}</p>
      ) : files.length === 0 ? (
        <p>{intl.formatMessage(messages.nofiles, { arr })}</p>
      ) : (
        <div className="space-y-4">
          <p>{intl.formatMessage(messages.description, { arr })}</p>
          {mediaType === 'tv' && (
            <>
              <p className="text-sm text-gray-400">
                {intl.formatMessage(messages.seasonpackwarning, { arr })}
              </p>
              <div>
                <label htmlFor="replaceSeason" className="text-label">
                  {intl.formatMessage(messages.season)}
                </label>
                <select
                  id="replaceSeason"
                  className="mt-1"
                  value={season}
                  disabled={isReplacing}
                  onChange={(e) => {
                    setChosenSeason(Number(e.target.value));
                    setChosenFileId(undefined);
                  }}
                >
                  {seasons.map((number) => (
                    <option key={`season-${number}`} value={number}>
                      {number === 0
                        ? intl.formatMessage(messages.specials)
                        : intl.formatMessage(messages.seasonnumber, {
                            seasonNumber: number,
                          })}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="replaceEpisode" className="text-label">
                  {intl.formatMessage(messages.episode)}
                </label>
                <select
                  id="replaceEpisode"
                  className="mt-1"
                  value={selectedFile?.id ?? ''}
                  disabled={isReplacing}
                  onChange={(e) => setChosenFileId(Number(e.target.value))}
                >
                  <option value="" disabled>
                    {intl.formatMessage(messages.selectepisode)}
                  </option>
                  {seasonFiles.map((file) => (
                    <option key={`file-${file.id}`} value={file.id}>
                      {file.episodes
                        ?.map((episode) =>
                          intl.formatMessage(messages.episodelabel, {
                            episodeNumber: episode.episodeNumber,
                            title: episode.title,
                          })
                        )
                        .join(' + ')}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
          {selectedFile && (
            <div>
              <div className="text-label">
                {intl.formatMessage(messages.file)}
              </div>
              <div className="mt-1 break-all text-gray-200">
                {selectedFile.name}
              </div>
              <div className="text-sm text-gray-400">
                {[selectedFile.quality, formatBytes(selectedFile.size)]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
          )}
          <div>
            <label htmlFor="replaceReason" className="text-label">
              {intl.formatMessage(messages.reason)}
            </label>
            <select
              id="replaceReason"
              className="mt-1"
              value={reason}
              disabled={isReplacing}
              onChange={(e) =>
                setReason(e.target.value as ReplacementReason | '')
              }
            >
              <option value="">
                {intl.formatMessage(messages.reasonnone)}
              </option>
              {REPLACEMENT_REASONS.map((value) => (
                <option key={value} value={value}>
                  {intl.formatMessage(getReasonLabel(value, mediaType))}
                </option>
              ))}
            </select>
          </div>
          {reason === 'other' && (
            <div>
              <label htmlFor="replaceNote" className="text-label">
                {intl.formatMessage(messages.reasonnote)}
              </label>
              <input
                id="replaceNote"
                type="text"
                className="mt-1"
                maxLength={REPLACEMENT_NOTE_MAX_LENGTH}
                value={reasonNote}
                disabled={isReplacing}
                onChange={(e) => setReasonNote(e.target.value)}
              />
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};

const ReplaceFileModal = ({ show, ...props }: ReplaceFileModalProps) => (
  <Transition
    as="div"
    enter="transition-opacity duration-300"
    enterFrom="opacity-0"
    enterTo="opacity-100"
    leave="transition-opacity duration-300"
    leaveFrom="opacity-100"
    leaveTo="opacity-0"
    show={show}
  >
    <ReplaceFileForm {...props} />
  </Transition>
);

export default ReplaceFileModal;
