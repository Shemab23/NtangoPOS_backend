export function renderUssdString(params: {
  template: string;
  recipientType: "merchant_code" | "phone_number";
  recipientValue: string;
  amountRwf: number;
}): string {
  const placeholder =
    params.recipientType === "merchant_code" ? "{code}" : "{phone}";
  return params.template
    .replaceAll(placeholder, params.recipientValue)
    .replaceAll("{amount}", String(params.amountRwf));
}

// Rule 7: QR is a tel: payload with # encoded as %23 and * left raw
export function buildUssdQrPayload(rawUssdString: string): string {
  const encodedHash = rawUssdString.replaceAll("#", "%23");
  return `tel:${encodedHash}`;
}
