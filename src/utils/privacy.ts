const HONORIFIC_PREFIXES = new Set([
  'tn.',
  'ny.',
  'an.',
  'nn.',
  'by.',
  'sdr.',
  'sdri.',
  'tn',
  'ny',
  'an',
  'nn',
  'by',
]);

export function maskPatientName(fullName: string): string {
  const clean = fullName.trim();
  if (!clean) return '***';
  const tokens = clean.split(/\s+/);
  return tokens
    .map((token, idx) => {
      if (idx === 0 && HONORIFIC_PREFIXES.has(token.toLowerCase())) {
        return token;
      }
      if (token.length <= 1) return '*';
      return `${token[0]}${'*'.repeat(Math.min(4, Math.max(2, token.length - 1)))}`;
    })
    .join(' ');
}

export function maskMrn(mrn: string): string {
  const clean = mrn.trim();
  if (!clean || clean === '-') return '****';
  if (clean.length <= 2) return '*'.repeat(clean.length);
  const visibleTail = clean.slice(-2);
  const prefixMatch = /^([A-Za-z]+-)/.exec(clean);
  if (prefixMatch) {
    const prefix = prefixMatch[1];
    const bodyLen = Math.max(2, clean.length - prefix.length - 2);
    return `${prefix}${'*'.repeat(bodyLen)}${visibleTail}`;
  }
  return `${'*'.repeat(Math.max(3, clean.length - 2))}${visibleTail}`;
}
