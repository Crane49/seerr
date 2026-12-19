import CachedImage from '@app/components/Common/CachedImage';
import Modal from '@app/components/Common/Modal';
import defineMessages from '@app/utils/defineMessages';
import { Transition } from '@headlessui/react';
import { LockClosedIcon } from '@heroicons/react/24/solid';
import { ApiErrorCode } from '@server/constants/error';
import type { PlexHomeUser } from '@server/interfaces/api/plexInterfaces';
import axios from 'axios';
import { useState } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Login.PlexHomeUserModal', {
  title: 'Select User',
  subtitle: 'Choose a Plex Home user to sign in as',
  pin: 'PIN',
  pinPlaceholder: 'Enter the PIN for {name}',
  signin: 'Sign In',
  signingin: 'Signing In…',
  back: 'Back',
  invalidpin: 'Incorrect PIN. Please try again.',
  signinfailed: 'Unable to sign in.',
});

interface PlexHomeUserModalProps {
  authToken: string;
  homeUsers: PlexHomeUser[];
  onCancel: () => void;
  onComplete: () => void;
}

const PlexHomeUserModal = ({
  authToken,
  homeUsers,
  onCancel,
  onComplete,
}: PlexHomeUserModalProps) => {
  const intl = useIntl();
  const [selectedUser, setSelectedUser] = useState<PlexHomeUser | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setSubmitting] = useState(false);

  const signIn = async (homeUser: PlexHomeUser, homeUserPin?: string) => {
    setSubmitting(true);
    setError('');
    try {
      const response = await axios.post('/api/v1/auth/plex', {
        authToken,
        homeUserId: homeUser.id,
        pin: homeUserPin,
      });

      if (response.data?.id) {
        onComplete();
      }
    } catch (e) {
      setError(
        e.response?.data?.message === ApiErrorCode.InvalidCredentials
          ? intl.formatMessage(messages.invalidpin)
          : (e.response?.data?.message ??
              intl.formatMessage(messages.signinfailed))
      );
      setPin('');
    } finally {
      setSubmitting(false);
    }
  };

  const selectUser = (homeUser: PlexHomeUser) => {
    setError('');
    if (homeUser.protected && !homeUser.current) {
      setSelectedUser(homeUser);
    } else {
      signIn(homeUser);
    }
  };

  return (
    <Transition
      as="div"
      appear
      show
      enter="transition ease-in-out duration-300 transform opacity-0"
      enterFrom="opacity-0"
      enterTo="opacity-100"
      leave="transition ease-in-out duration-300 transform opacity-100"
      leaveFrom="opacity-100"
      leaveTo="opacity-0"
    >
      <Modal
        title={intl.formatMessage(messages.title)}
        subTitle={selectedUser?.title ?? intl.formatMessage(messages.subtitle)}
        onCancel={() => (selectedUser ? setSelectedUser(null) : onCancel())}
        cancelText={
          selectedUser ? intl.formatMessage(messages.back) : undefined
        }
        onOk={selectedUser ? () => signIn(selectedUser, pin) : undefined}
        okText={
          isSubmitting
            ? intl.formatMessage(messages.signingin)
            : intl.formatMessage(messages.signin)
        }
        okDisabled={isSubmitting || !pin}
        okButtonType="primary"
        loading={isSubmitting && !selectedUser}
      >
        {error && (
          <div className="mb-4 rounded-md bg-red-600 p-3 text-sm font-medium text-red-100">
            {error}
          </div>
        )}
        {selectedUser ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (pin && !isSubmitting) {
                signIn(selectedUser, pin);
              }
            }}
          >
            <label htmlFor="plex-home-pin" className="text-label">
              {intl.formatMessage(messages.pin)}
            </label>
            <div className="mb-2 mt-1">
              <div className="form-input-field">
                <input
                  id="plex-home-pin"
                  name="pin"
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={4}
                  value={pin}
                  placeholder={intl.formatMessage(messages.pinPlaceholder, {
                    name: selectedUser.title,
                  })}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                  data-testid="plex-home-pin"
                />
              </div>
            </div>
          </form>
        ) : (
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {homeUsers.map((homeUser) => (
              <li key={`plex-home-user-${homeUser.id}`}>
                <button
                  type="button"
                  className="flex w-full flex-col items-center rounded-md p-3 transition duration-150 hover:bg-gray-700 focus:bg-gray-700 focus:outline-none disabled:opacity-50"
                  onClick={() => selectUser(homeUser)}
                  disabled={isSubmitting}
                  data-testid="plex-home-user"
                >
                  <div className="relative h-16 w-16">
                    <CachedImage
                      type="avatar"
                      className="rounded-full object-cover"
                      src={homeUser.thumb}
                      alt=""
                      fill
                    />
                    {homeUser.protected && !homeUser.current && (
                      <LockClosedIcon className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-gray-800 p-0.5 text-gray-300" />
                    )}
                  </div>
                  <span className="mt-2 w-full truncate text-center text-sm font-medium text-gray-100">
                    {homeUser.title}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </Transition>
  );
};

export default PlexHomeUserModal;
