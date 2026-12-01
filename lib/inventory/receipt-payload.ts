import {z} from 'zod';

const receiptPayload = z.object({
  installerId:z.string(),
  installerName:z.string(),
  issuedBy:z.string(),
  paymentMethod:z.string().default(''),
  reference:z.string().default(''),
  totalCents:z.number().int().nonnegative(),
  lines:z.array(z.object({
    stock:z.string(),
    description:z.string(),
    quantity:z.number().int().positive(),
    unitPriceCents:z.number().int().positive(),
    totalCents:z.number().int().nonnegative(),
  }).passthrough()),
}).passthrough();

// Older JSONB records can contain a JSON string rather than a JSON object.
export function decodeInventoryReceiptPayload(value: unknown) {
  let payload=value;
  for (let depth=0; depth<3 && typeof payload==='string'; depth++) payload=JSON.parse(payload);
  return receiptPayload.parse(payload);
}
