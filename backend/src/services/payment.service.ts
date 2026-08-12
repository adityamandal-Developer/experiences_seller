export interface PaymentVerificationResult {
  verified: boolean;
  reason?: string;
}

export async function verifyPayment(): Promise<PaymentVerificationResult> {
  return { verified: true };
}
