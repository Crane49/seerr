import Button from '@app/components/Common/Button';
import ImageFader from '@app/components/Common/ImageFader';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import PageTitle from '@app/components/Common/PageTitle';
import LanguagePicker from '@app/components/Layout/LanguagePicker';
import { useUser } from '@app/hooks/useUser';
import defineMessages from '@app/utils/defineMessages';
import axios from 'axios';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Login.SignInLink', {
  signingIn: 'Signing you in…',
  signInFailed:
    'This sign-in link is invalid, expired or has already been used.',
  askForNewLink: 'Ask the person who sent it for a new link.',
  goToSignIn: 'Go to Sign-In Page',
});

const SignInLink = () => {
  const intl = useIntl();
  const router = useRouter();
  const { revalidate } = useUser();
  const [failed, setFailed] = useState(false);
  // Links work only once, so never send the same token twice
  const attempted = useRef(false);

  const token = router.query.token;

  useEffect(() => {
    if (!router.isReady || attempted.current) {
      return;
    }
    attempted.current = true;

    if (typeof token !== 'string') {
      setFailed(true);
      return;
    }

    (async () => {
      try {
        await axios.post('/api/v1/auth/sign-in-link', { token });
        await revalidate();
        router.replace('/');
      } catch {
        setFailed(true);
      }
    })();
  }, [router, router.isReady, token, revalidate]);

  return (
    <div className="relative flex min-h-screen flex-col bg-gray-900 py-14">
      <PageTitle title={intl.formatMessage(messages.signingIn)} />
      <ImageFader
        forceOptimize
        backgroundImages={[
          '/images/rotate1.jpg',
          '/images/rotate2.jpg',
          '/images/rotate3.jpg',
          '/images/rotate4.jpg',
          '/images/rotate5.jpg',
          '/images/rotate6.jpg',
        ]}
      />
      <div className="absolute right-4 top-4 z-50">
        <LanguagePicker />
      </div>
      <div className="relative z-40 mt-10 flex flex-col items-center px-4 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="relative h-48 w-full max-w-full">
          <Image src="/logo_stacked.svg" alt="Logo" fill />
        </div>
      </div>
      <div className="relative z-50 mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div
          className="bg-gray-800/50 shadow sm:rounded-lg"
          style={{ backdropFilter: 'blur(5px)' }}
        >
          <div className="px-10 py-8 text-center">
            {failed ? (
              <>
                <p className="text-md text-gray-300">
                  {intl.formatMessage(messages.signInFailed)}
                </p>
                <p className="mt-2 text-sm text-gray-400">
                  {intl.formatMessage(messages.askForNewLink)}
                </p>
                <span className="mt-6 flex justify-center rounded-md shadow-sm">
                  <Link href="/login" passHref legacyBehavior>
                    <Button as="a" buttonType="ghost">
                      {intl.formatMessage(messages.goToSignIn)}
                    </Button>
                  </Link>
                </span>
              </>
            ) : (
              <>
                <LoadingSpinner />
                <p className="mt-4 text-gray-300">
                  {intl.formatMessage(messages.signingIn)}
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SignInLink;
