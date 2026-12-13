export function isNetworkFetchError(error) {
  const status = Number(error?.status || error?.context?.status || 0);
  if (status > 0) return false;

  const names = [error?.name, error?.constructor?.name].filter(Boolean);
  if (names.some((name) => (
    name === 'FunctionsFetchError' ||
    name === 'AuthRetryableFetchError'
  ))) {
    return true;
  }

  return /failed to (send|fetch)|fetch failed|network request failed|networkerror|load failed|connection (?:reset|refused|timed out)|request timed out/i
    .test(String(error?.message || ''));
}

export function classifyDataError(error) {
  const code = String(error?.code || error?.cause?.code || '');
  const message = String(error?.message || '');
  const status = Number(error?.status || error?.context?.status || 0);

  if (code === '42703' || /column .* does not exist|could not find the .* column/i.test(message)) {
    return {
      kind: 'schema',
      message: /sensor_voltage|ntu_value/i.test(message)
        ? 'The cloud sensor-data schema is incomplete. Ask an administrator to apply the latest sensor-data migration.'
        : 'The cloud database is missing a required field. Ask an administrator to apply the latest database migration.',
    };
  }
  if (code === '42501' || status === 401 || status === 403
      || /permission denied|row-level security|not authorized/i.test(message)) {
    return {
      kind: 'permission',
      message: 'Your account cannot access these cloud records. Check the selected device access and try again.',
    };
  }
  if (isNetworkFetchError(error)) {
    return {
      kind: 'network',
      message: 'Could not reach the AquaSense ESP32. Check your Wi-Fi connection to AquaSense-ESP32 and retry.',
    };
  }
  return {
    kind: 'unknown',
    message: message || 'The local ESP32 request failed. Please retry.',
  };
}
