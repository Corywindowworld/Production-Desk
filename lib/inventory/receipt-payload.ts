import {z} from 'zod';

const receiptPayload = z.object({
  profileSignature:z.string().max(200000).regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/).optional(),
  noCharge:z.boolean().optional(),
  signature:z.array(z.array(z.array(z.number()))).optional(),
  installerId:z.string(),
  installerName:z.string(),
  issuedBy:z.string(),
  paymentMethod:z.string().default(''),
  reference:z.string().default(''),
  totalCents:z.number().int(),
  lines:z.array(z.object({
    stock:z.string(),
    description:z.string(),
    quantity:z.number().int().refine(quantity => quantity !== 0),
    unitPriceCents:z.number().int().nonnegative(),
    totalCents:z.number().int(),
  }).passthrough()),
}).passthrough();

// Older JSONB records can contain a JSON string rather than a JSON object.
export function decodeInventoryReceiptPayload(value: unknown) {
  let payload=value;
  for (let depth=0; depth<3 && typeof payload==='string'; depth++) payload=JSON.parse(payload);
  return receiptPayload.parse(payload);
}
