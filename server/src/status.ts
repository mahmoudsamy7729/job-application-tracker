export const STATUSES = ['saved', 'applied', 'assessment', 'interview', 'offer', 'rejected', 'withdrawn'] as const;
export type Status = (typeof STATUSES)[number];
export type DisplayStatus = Status | 'ghosted';

export const GHOST_DAYS = 21;
const DAY_MS = 86_400_000;

export function isStatus(x: unknown): x is Status {
  return typeof x === 'string' && (STATUSES as readonly string[]).includes(x);
}

/** `ghosted` is never stored: an `applied` job with no activity for more than GHOST_DAYS. */
export function displayStatus(status: Status, lastActivity: Date, now: Date): DisplayStatus {
  if (status === 'applied' && now.getTime() - lastActivity.getTime() > GHOST_DAYS * DAY_MS) return 'ghosted';
  return status;
}
