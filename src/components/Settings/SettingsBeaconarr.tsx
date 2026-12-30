import Button from '@app/components/Common/Button';
import LoadingSpinner from '@app/components/Common/LoadingSpinner';
import useToasts from '@app/hooks/useToasts';
import globalMessages from '@app/i18n/globalMessages';
import defineMessages from '@app/utils/defineMessages';
import { ArrowDownOnSquareIcon } from '@heroicons/react/24/outline';
import type { BeaconarrSettings } from '@server/lib/settings';
import axios from 'axios';
import { Field, Form, Formik } from 'formik';
import { useIntl } from 'react-intl';
import useSWR from 'swr';
import * as Yup from 'yup';

const messages = defineMessages('components.Settings.SettingsBeaconarr', {
  beaconarr: 'Beaconarr',
  description:
    'Adds a link to Beaconarr on title pages and after replacing a file, so you can follow the download. Only admins see it.',
  url: 'Beaconarr Address',
  urlTip: 'Leave empty to hide the link',
  validationUrl:
    'You must provide an address starting with http:// or https://',
  saved: 'Beaconarr settings saved successfully!',
  saveFailed: 'Something went wrong while saving Beaconarr settings.',
});

const isWebAddress = (value?: string) => {
  if (!value?.trim()) {
    return true;
  }
  try {
    return ['http:', 'https:'].includes(new URL(value.trim()).protocol);
  } catch {
    return false;
  }
};

const SettingsBeaconarr = () => {
  const intl = useIntl();
  const { addToast } = useToasts();
  const { data, error, mutate } = useSWR<BeaconarrSettings>(
    '/api/v1/settings/beaconarr'
  );

  const schema = Yup.object().shape({
    url: Yup.string().test(
      'web-address',
      intl.formatMessage(messages.validationUrl),
      isWebAddress
    ),
  });

  return (
    <>
      <div className="mb-6 mt-10">
        <h3 className="heading">{intl.formatMessage(messages.beaconarr)}</h3>
        <p className="description">
          {intl.formatMessage(messages.description)}
        </p>
      </div>
      <div className="section">
        {!data && !error && <LoadingSpinner />}
        {data && (
          <Formik
            initialValues={{ url: data.url }}
            enableReinitialize
            validationSchema={schema}
            onSubmit={async (values) => {
              try {
                const { data: saved } = await axios.post<BeaconarrSettings>(
                  '/api/v1/settings/beaconarr',
                  { url: values.url }
                );
                await mutate(saved, { revalidate: false });
                addToast(intl.formatMessage(messages.saved), {
                  appearance: 'success',
                  autoDismiss: true,
                });
              } catch {
                addToast(intl.formatMessage(messages.saveFailed), {
                  appearance: 'error',
                  autoDismiss: true,
                });
              }
            }}
          >
            {({ errors, touched, isSubmitting, isValid }) => (
              <Form className="section">
                <div className="form-row">
                  <label htmlFor="beaconarrUrl" className="text-label">
                    {intl.formatMessage(messages.url)}
                    <span className="label-tip">
                      {intl.formatMessage(messages.urlTip)}
                    </span>
                  </label>
                  <div className="form-input-area">
                    <div className="form-input-field">
                      <Field
                        id="beaconarrUrl"
                        name="url"
                        type="text"
                        inputMode="url"
                        placeholder="http://192.168.1.10:8088"
                      />
                    </div>
                    {errors.url && touched.url && (
                      <div className="error">{errors.url}</div>
                    )}
                  </div>
                </div>
                <div className="actions">
                  <div className="flex justify-end">
                    <Button
                      buttonType="primary"
                      type="submit"
                      disabled={isSubmitting || !isValid}
                    >
                      <ArrowDownOnSquareIcon />
                      <span>
                        {intl.formatMessage(
                          isSubmitting
                            ? globalMessages.saving
                            : globalMessages.save
                        )}
                      </span>
                    </Button>
                  </div>
                </div>
              </Form>
            )}
          </Formik>
        )}
      </div>
    </>
  );
};

export default SettingsBeaconarr;
