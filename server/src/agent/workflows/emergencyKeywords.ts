/**
 * Deterministic emergency pre-check. It runs before any LLM call and again in the
 * failure hook, so a gas leak still reaches the landlord when the model is down,
 * refuses, or returns rubbish. It deliberately favours recall over precision: a
 * false alarm costs one email, a missed gas leak does not.
 */
const RULES: { topic: string; pattern: RegExp }[] = [
  { topic: 'gas', pattern: /\b(gas (leak|smell|escape)|smell(s|ed|ing)? (of )?gas|smells? like gas|gas is leaking|leaking gas)\b/i },
  { topic: 'carbon monoxide', pattern: /\b(carbon monoxide|co (alarm|detector)|co2? alarm)\b/i },
  { topic: 'fire', pattern: /\b(fire|on fire|burning smell|smoke|smoking|smouldering)\b/i },
  { topic: 'flood', pattern: /\b(flood(ed|ing)?|burst (pipe|water)|pipe (has )?burst|water (is )?(pouring|gushing|streaming)|ceiling (is )?(collapsing|collapsed|caving)|sewage)\b/i },
  { topic: 'leak', pattern: /\b(leak(s|ing|ed)?|dripping through)\b/i },
  { topic: 'electrical', pattern: /\b(spark(s|ing|ed)?|electric(al)? shock|electrocut\w*|exposed wir\w+|fuse ?box (is )?(smoking|hot|burning)|power cut in (the )?whole)\b/i },
  { topic: 'heating', pattern: /\b(no (heating|heat|hot water)|heating (has )?(stopped|broken|failed|is (off|not working))|boiler (has )?(broken|failed|stopped|is (off|not working|broken))|without (heating|heat|hot water))\b/i },
  { topic: 'security', pattern: /\b(break[- ]?in|broke in|broken into|burgl\w+|intruder|(front |back )?door (won'?t|will not|cannot|can'?t) (lock|close|shut)|lock (is )?broken|window (is )?smashed|smashed window)\b/i },
];

export interface EmergencyMatch {
  topics: string[];
  /** The phrases that matched, for the alert text. */
  phrases: string[];
}

function normalise(text: string): string {
  return text.replace(/[‘’]/g, "'").replace(/\s+/g, ' ');
}

export function detectEmergencyKeywords(subject: string, body: string): EmergencyMatch | null {
  const text = normalise(`${subject}\n${body}`);
  const topics: string[] = [];
  const phrases: string[] = [];
  for (const rule of RULES) {
    const m = rule.pattern.exec(text);
    if (m) {
      topics.push(rule.topic);
      phrases.push(m[0].toLowerCase());
    }
  }
  return topics.length ? { topics, phrases } : null;
}
