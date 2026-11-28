import type { Trade } from '../../../../shared/validation/agent/index.js';
import type { Candidate, ContractorSource } from './types.js';

export const TRADE_QUERY: Record<Trade, string> = {
  plumber: 'plumber',
  electrician: 'electrician',
  gas_engineer: 'gas engineer',
  heating_engineer: 'heating engineer',
  locksmith: 'locksmith',
  roofer: 'roofer',
  builder: 'builder',
  carpenter: 'carpenter',
  pest_control: 'pest control',
  appliance_repair: 'appliance repair',
  general_maintenance: 'handyman',
};

interface PlacesResponse {
  places?: {
    id?: string;
    displayName?: { text?: string };
    nationalPhoneNumber?: string;
    internationalPhoneNumber?: string;
    websiteUri?: string;
    rating?: number;
    userRatingCount?: number;
  }[];
}

const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText';
const FIELD_MASK =
  'places.id,places.displayName,places.nationalPhoneNumber,places.internationalPhoneNumber,places.websiteUri,places.rating,places.userRatingCount';

/**
 * Google Places API (New) Text Search. Returns nothing (and costs nothing) when no
 * API key is configured. Place results carry no email address.
 */
export function createPlacesSource(
  options: { apiKey?: string; fetchImpl?: typeof fetch; costPerSearchGbp?: number } = {}
): ContractorSource | null {
  const apiKey = options.apiKey ?? process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) return null;
  const doFetch = options.fetchImpl ?? fetch;
  const cost = options.costPerSearchGbp ?? Number(process.env.PLACES_COST_GBP ?? 0.03);
  return {
    name: 'places',
    async search(query) {
      const response = await doFetch(ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': FIELD_MASK,
        },
        body: JSON.stringify({
          textQuery: `${TRADE_QUERY[query.trade]} near ${query.postcode}`,
          regionCode: 'GB',
          languageCode: 'en',
          maxResultCount: 10,
        }),
      });
      if (!response.ok) throw new Error(`Google Places returned ${response.status}`);
      const data = (await response.json()) as PlacesResponse;
      const candidates: Candidate[] = (data.places ?? []).flatMap((p, index) => {
        const name = p.displayName?.text?.trim();
        if (!name) return [];
        return [
          {
            source: 'places' as const,
            contractorId: null,
            name,
            phone: p.nationalPhoneNumber ?? p.internationalPhoneNumber ?? null,
            email: null,
            website: p.websiteUri ?? null,
            rating: p.rating ?? null,
            reviewCount: p.userRatingCount ?? null,
            proximity: index,
            verified: true,
            preferred: false,
            ownRating: null,
            history: 0,
            gasSafeNumber: null,
            flags: [],
          },
        ];
      });
      // The request is billed whether or not anything came back.
      return { candidates, costGbp: cost };
    },
  };
}
