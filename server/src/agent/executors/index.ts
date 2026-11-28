import { registerCaseExecutors } from './case.js';

let registered = false;

/** Registers every executor once (idempotent). */
export function registerAllExecutors(): void {
  if (registered) return;
  registered = true;
  registerCaseExecutors();
}
