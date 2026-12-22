import Alert from '@app/components/Common/Alert';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import Modal from '@app/components/Common/Modal';
import CopyButton from '@app/components/Settings/CopyButton';
import useSettings from '@app/hooks/useSettings';
import type { User } from '@app/hooks/useUser';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import axios from 'axios';
import { useCallback, useEffect, useState } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.UserList.SignInLinkModal', {
  signInLink: 'Sign-In Link',
  description:
    'Send this link to {username}. Opening it signs them in on that device, without needing your Plex account. It works once and expires on {expires}.',
  copied: 'Sign-in link copied to clipboard!',
  newLink: 'Create New Link',
  failed: 'Something went wrong creating the sign-in link.',
  localhostWarning:
    'This link uses "localhost", which only works on this computer. Set the Application URL in Settings → General to the address others use to reach Seerr.',
});

interface SignInLinkModalProps {
  user: User;
  onClose: () => void;
}

const SignInLinkModal = ({ user, onClose }: SignInLinkModalProps) => {
  const intl = useIntl();
  const settings = useSettings();
  const [link, setLink] = useState<{ url: string; expiresAt: string }>();
  const [error, setError] = useState(false);
  const [isLoading, setLoading] = useState(false);

  const baseUrl = (
    settings.currentSettings.applicationUrl ||
    (typeof window !== 'undefined' ? window.location.origin : '')
  ).replace(/\/+$/, '');

  const createLink = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const response = await axios.post<{ token: string; expiresAt: string }>(
        `/api/v1/user/${user.id}/sign-in-link`
      );
      setLink({
        url: `${baseUrl}/login/link/${response.data.token}`,
        expiresAt: response.data.expiresAt,
      });
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [user.id, baseUrl]);

  useEffect(() => {
    createLink();
  }, [createLink]);

  const isLocalhost =
    /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(baseUrl);

  return (
    <Modal
      title={intl.formatMessage(messages.signInLink)}
      subTitle={user.displayName}
      onCancel={onClose}
      cancelText={intl.formatMessage(globalMessages.close)}
      onOk={() => createLink()}
      okText={intl.formatMessage(messages.newLink)}
      okDisabled={isLoading}
      okButtonType="primary"
    >
      {error && (
        <Alert title={intl.formatMessage(messages.failed)} type="error" />
      )}
      {isLocalhost && (
        <Alert
          title={intl.formatMessage(messages.localhostWarning)}
          type="warning"
        />
      )}
      {isLoading || !link ? (
        !error && <LoadingSpinner />
      ) : (
        <>
          <p className="mb-4 text-sm text-gray-300">
            {intl.formatMessage(messages.description, {
              username: user.displayName,
              expires: intl.formatDate(link.expiresAt, {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              }),
            })}
          </p>
          <div className="form-input-field">
            <input
              type="text"
              className="rounded-l-only"
              value={link.url}
              readOnly
              onFocus={(e) => e.target.select()}
              aria-label={intl.formatMessage(messages.signInLink)}
            />
            <CopyButton
              textToCopy={link.url}
              toastMessage={intl.formatMessage(messages.copied)}
              key={link.url}
            />
          </div>
        </>
      )}
    </Modal>
  );
};

export default SignInLinkModal;
