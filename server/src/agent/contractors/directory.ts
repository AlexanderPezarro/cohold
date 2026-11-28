import prisma from '../../db/client.js';
import type { Trade } from '../../../../shared/validation/agent/index.js';
import type { Candidate, ContractorSource } from './types.js';
import { districtMatches } from './postcode.js';

function parseList(json: string): string[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** The landlord's own contractors: matching trade and covering the property's district. */
export const directorySource: ContractorSource = {
  name: 'directory',
  async search(query) {
    const rows = await prisma.contractor.findMany({
      where: { userId: query.userId },
      include: { cases: { where: { status: 'hired' }, select: { outcome: true } } },
    });
    const candidates: Candidate[] = [];
    rows.forEach((c, index) => {
      if (!parseList(c.trades).includes(query.trade as Trade)) return;
      const areas = parseList(c.areas);
      // No areas listed means "anywhere".
      if (areas.length && !areas.some((a) => districtMatches(a, query.district))) return;
      candidates.push({
        source: 'directory',
        contractorId: c.id,
        name: c.name,
        phone: c.phone,
        email: c.email,
        website: c.website,
        rating: null,
        reviewCount: null,
        proximity: index,
        verified: true,
        preferred: c.preferred,
        ownRating: c.rating,
        history: c.cases.filter((h) => h.outcome !== 'poor').length,
        gasSafeNumber: c.gasSafeNumber,
        flags: [],
      });
    });
    return { candidates, costGbp: 0 };
  },
};
