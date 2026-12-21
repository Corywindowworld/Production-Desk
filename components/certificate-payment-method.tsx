import { certificatePaymentOptions } from "@/lib/job-certificate";

export function CertificatePaymentMethod({
  value, onChange, disabled, required,
}: {
  value: string;
  onChange: (method: string) => void;
  disabled: boolean;
  required: boolean;
}) {
  return (
    <label>
      Payment method
      <select value={value} disabled={disabled} required={required} onChange={e => onChange(e.target.value)}>
        <option value="">Select payment method</option>
        {(value === "Paid In Full" || value === "Other") && <option value={value}>{value}</option>}
        {certificatePaymentOptions.map(method => <option key={method} value={method}>{method}</option>)}
      </select>
    </label>
  );
}
