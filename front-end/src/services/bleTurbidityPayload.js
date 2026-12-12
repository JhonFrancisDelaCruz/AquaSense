const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function mapBleStatusCode(code) {
  switch (code) {
    case 'G': return { waterStatus: 'Good', fault: '' };
    case 'W': return { waterStatus: 'Warning', fault: '' };
    case 'P': return { waterStatus: 'Poor', fault: '' };
    case 'U': return { waterStatus: 'Uncalibrated', fault: '' };
    case 'C': return { waterStatus: 'Uncalibrated', fault: 'Check sensor' };
    case 'X': return { waterStatus: 'Uncalibrated', fault: 'Unstable' };
    case 'S': return { waterStatus: 'Uncalibrated', fault: 'Starting' };
    default: return { waterStatus: 'Uncalibrated', fault: '' };
  }
}

export function parseBleTurbidityPayload(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const version4 = raw.startsWith('T4|');
  const version3 = raw.startsWith('T3|');
  const version2 = raw.startsWith('T2|');
  if (!version4 && !version3 && !version2 && !raw.startsWith('T|')) return null;
  const parts = raw.split('|');
  if (parts.length < (version4 ? 8 : version3 ? 7 : version2 ? 10 : 8)) return null;

  const offset = (version2 || version3 || version4) ? 0 : 1;
  const validFlag = parts[2 + offset].trim();
  if (validFlag !== '0' && validFlag !== '1') return null;

  const spreadText = (version3 || version4) ? '0' : parts[3 + offset].trim();
  if (!/^-?\d+(\.\d+)?$/.test(spreadText)) return null;
  const spread = Number(spreadText);

  const epochText = String((version3 || version4) ? parts[3] : parts[4 + offset]).trim();
  const epoch = /^\d+$/.test(epochText) ? Number(epochText) : 0;

  const statusInfo = mapBleStatusCode(parts[1 + offset].trim());
  const readingId = String((version3 || version4) ? parts[4] : parts[5 + offset] || '').trim();
  const persist = String((version3 || version4) ? parts[5] : parts[6 + offset]).trim() === '1';
  const ntuText = (version3 || version4 ? parts[6] : parts[8 + offset])?.trim() || '';
  const clarityText = version4 ? parts[7]?.trim() : '';
  const clarityValue = /^-?\d+(\.\d+)?$/.test(clarityText) ? Number(clarityText) : null;
  const ntuValue = /^-?\d+(\.\d+)?$/.test(ntuText)
    ? Number(ntuText)
    : null;
  const calibrationFlag = (version3 || version4) ? '1' : version2 ? parts[9].trim() : '0';
  if (calibrationFlag !== '0' && calibrationFlag !== '1') return null;
  const ntuCalibrated = calibrationFlag === '1'
    && Number.isFinite(ntuValue)
    && ntuValue >= 0
    && ntuValue <= 3000;
  if (validFlag === '1' && (version3 || version4) && !ntuCalibrated) return null;

  const createdAt = Number.isFinite(epoch) && epoch > 1700000000
    ? new Date(epoch * 1000).toISOString()
    : new Date().toISOString();

  return {
    valid: validFlag === '1' && ntuCalibrated,
    waterStatus: statusInfo.waterStatus,
    fault: statusInfo.fault,
    ntuValue: ntuCalibrated ? ntuValue : null,
    clarityPercentage: Number.isFinite(clarityValue) && clarityValue >= 0 && clarityValue <= 100
      ? clarityValue
      : null,
    spread: Number.isFinite(spread) ? spread : 0,
    createdAt,
    readingId: UUID_V4_RE.test(readingId) ? readingId : '',
    persist,
  };
}
