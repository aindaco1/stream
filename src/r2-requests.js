// R2 Standard counts operations across all buckets on the account.
export const requestRates = {
  reads: { included: 10_000_000, cents: 36 },
  writes: { included: 1_000_000, cents: 450 }
};

export function requestCostCents(count, { included, cents }) {
  return Math.ceil(Math.max(0, count - included) / 1_000_000) * cents;
}

export const UPLOAD_PART_BYTES = 8 * 1024 * 1024;
export const uploadWrites = bytes => Math.ceil(bytes / UPLOAD_PART_BYTES) + 2; // Start and finish multipart upload.

// Illustrative playback model only. Billing and projections use reported usage.
export const exampleReadsPerMinute = 20;
