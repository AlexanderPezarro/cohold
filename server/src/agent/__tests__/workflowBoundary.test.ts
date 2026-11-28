import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Structural guarantee from the design: no workflow calls an outbound service
 * directly - every side effect goes through the action gate.
 */
describe('workflow boundary', () => {
  const dir = join(process.cwd(), 'server/src/agent/workflows');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
  const forbidden = [
    /from ['"].*\/mail\//,
    /from ['"].*\/email\//,
    /from ['"].*notifier/,
    /from ['"].*executors/,
    /nodemailer|imapflow|resend/,
  ];

  it('has workflows to check', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)('%s imports no outbound service', (file) => {
    const src = readFileSync(join(dir, file), 'utf8');
    for (const pattern of forbidden) expect(src).not.toMatch(pattern);
  });
});
