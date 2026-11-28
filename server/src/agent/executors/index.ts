import { registerCaseExecutors } from './case.js';
import { registerContractorExecutors } from './contractors.js';
import { registerMailExecutors } from './mail.js';

let registered = false;

/** Registers every executor once (idempotent). */
export function registerAllExecutors(): void {
  if (registered) return;
  registered = true;
  registerCaseExecutors();
  registerMailExecutors();
  registerContractorExecutors();
}
