export function countryFlagEmoji(code: string): string {
  const upperCode = code.toUpperCase();
  if (!/^[A-Z]{2}$/.test(upperCode)) return '🌍';
  return upperCode
    .split('')
    .map(char => String.fromCodePoint(0x1f1e6 + char.charCodeAt(0) - 65))
    .join('');
}
