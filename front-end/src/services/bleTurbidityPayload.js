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
  const parts = raw.split('|');
  const version3 = parts[0] === 'T3';
  const version4 = parts[0] === 'T4';
  if ((!version3 && !version4) || parts.length < 7) return null;

  const statusInfo = mapBleStatusCode(parts[1].trim());
  const hasNtuFlag = parts[2].trim();
  if (hasNtuFlag !== '0' && hasNtuFlag !== '1') return null;

  const epochText = parts[3].trim();
  const epoch = /^\d+$/.test(epochText) ? Number(epochText) : 0;
  const readingId = parts[4].trim();
  const persist = parts[5].trim() === '1';
  const ntuText = parts[6].trim();
  const parsedNtu = /^-?\d+(\.\d+)?$/.test(ntuText) ? Number(ntuText) : null;
  const hasNtu = hasNtuFlag === '1'
    && Number.isFinite(parsedNtu)
    && parsedNtu >= 0
    && parsedNtu <= 3000;
  if (hasNtuFlag === '1' && !hasNtu) return null;

  const createdAt = Number.isFinite(epoch) && epoch > 1700000000
    ? new Date(epoch * 1000).toISOString()
    : new Date().toISOString();

  return {
    valid: hasNtu,
    waterStatus: statusInfo.waterStatus,
    fault: statusInfo.fault,
    ntuValue: hasNtu ? parsedNtu : null,
    createdAt,
    readingId: UUID_V4_RE.test(readingId) ? readingId : '',
    persist,
  };
}
