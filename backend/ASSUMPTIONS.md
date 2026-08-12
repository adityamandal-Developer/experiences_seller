# Implementation Assumptions

- Catalog provider, category, location, fulfillment, and item documents are managed by the CMS or seller back office. The BPP only reads published catalog data.
- Signature verification is controlled by `REQUIRE_SIGNATURE`. With no ONDC registry keys or signing profile supplied, the backend requires a signature header when enabled but does not cryptographically validate it. Add a network-specific verifier before production registration.
- Payment verification is intentionally represented by a deterministic adapter because the task excludes payment-gateway integration. Replace `payment.service.ts` with the seller's gateway verifier before accepting live payments.
- Callback payloads are persisted before dispatch and retried by BullMQ. In development, `CALLBACK_DISPATCH_ENABLED=false` marks them delivered without making HTTP requests.
- Order IDs are deterministic (`ORD-` plus a transaction hash), making confirm retries stable while keeping them independent of MongoDB object IDs.
