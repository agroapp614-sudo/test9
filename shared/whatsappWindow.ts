export const CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface WindowStatus {
  isOpen: boolean;
  lastInboundAt: string | null;
  lastInboundMs: number;
  expiresAt: string | null;
  remainingMs: number;
}

/**
 * Normalize Firestore Timestamp, { seconds, nanoseconds }, Date, ISO string,
 * or Unix seconds / milliseconds number into Unix epoch milliseconds.
 * Meta WhatsApp webhooks send timestamps in Unix SECONDS, so values < 1e12 are multiplied by 1000.
 */
export function parseWindowTimestampMs(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;

  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return 0;
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }

  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const num = Number(trimmed);
      if (!Number.isFinite(num) || num <= 0) return 0;
      return num < 1e12 ? Math.round(num * 1000) : Math.round(num);
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }

  if (typeof value === 'object') {
    const obj = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: number;
      _seconds?: number;
      nanoseconds?: number;
      _nanoseconds?: number;
    };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }
    if (typeof obj.toDate === 'function') {
      const dt = obj.toDate();
      const ms = dt instanceof Date ? dt.getTime() : NaN;
      return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }
    const secs = typeof obj.seconds === 'number' ? obj.seconds : obj._seconds;
    if (typeof secs === 'number' && Number.isFinite(secs) && secs > 0) {
      const nanos =
        typeof obj.nanoseconds === 'number'
          ? obj.nanoseconds
          : typeof obj._nanoseconds === 'number'
            ? obj._nanoseconds
            : 0;
      return Math.round(secs * 1000 + nanos / 1e6);
    }
  }

  return 0;
}

/**
 * Single source of truth for Meta's 24-hour customer service window.
 * Accepts ISO string, Unix seconds/ms, Date, Firestore Timestamp, or null/undefined.
 */
export function getWindowStatus(
  lastInboundAt: unknown,
  nowMs: number = Date.now(),
): WindowStatus {
  const lastInboundMs = parseWindowTimestampMs(lastInboundAt);
  if (lastInboundMs <= 0) {
    return {
      isOpen: false,
      lastInboundAt: null,
      lastInboundMs: 0,
      expiresAt: null,
      remainingMs: 0,
    };
  }

  const expiresMs = lastInboundMs + CUSTOMER_SERVICE_WINDOW_MS;
  const elapsedMs = nowMs - lastInboundMs;
  const isOpen = elapsedMs < CUSTOMER_SERVICE_WINDOW_MS;
  const remainingMs = isOpen ? Math.max(0, expiresMs - nowMs) : 0;

  return {
    isOpen,
    lastInboundAt: new Date(lastInboundMs).toISOString(),
    lastInboundMs,
    expiresAt: new Date(expiresMs).toISOString(),
    remainingMs,
  };
}

export function formatWindowCountdown(remainingMs: number): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return '0m left';
  const totalMinutes = Math.max(0, Math.floor(remainingMs / (1000 * 60)));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${minutes}m left`;
}

export function formatWindowBadge(status: WindowStatus): string {
  if (!status.isOpen) return 'Window Closed';
  return `Open • ${formatWindowCountdown(status.remainingMs)}`;
}
