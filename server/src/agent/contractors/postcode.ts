/** Outward code of a UK postcode: "SW1A 1AA" -> "SW1A", "sw1a1aa" -> "SW1A". */
export function postcodeDistrict(postcode: string): string {
  const t = postcode.trim().toUpperCase();
  if (/\s/.test(t)) return t.split(/\s+/)[0];
  return t.length > 3 ? t.slice(0, -3) : t;
}

/**
 * Does a contractor's declared area cover this district? "SW1" covers "SW1A" (a
 * sub-district) but "E1" must not cover "E14".
 */
export function districtMatches(area: string, district: string): boolean {
  const a = area.trim().toUpperCase().replace(/\s+/g, '');
  const d = district.toUpperCase();
  if (!a) return false;
  return a === d || (d.startsWith(a) && d.length === a.length + 1 && /[A-Z]/.test(d[d.length - 1]));
}
