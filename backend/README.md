# Seller BPP Backend

## Run locally

1. Start MongoDB and Redis with `npm run infra:up`, then configure `backend/.env` from `.env.example`. The compose Redis instance maps to host port `6380`; retain `REDIS_PORT=6379` only when using an existing local Redis service.
2. Install dependencies with `npm install`.
3. Start the API and the three worker processes:

```bash
npm run dev
npm run worker:search
npm run worker:order
npm run worker:callback
```

The API exposes `POST /search`, `/select`, `/init`, `/confirm`, and `/status`. Each endpoint validates the Beckn envelope, records the request, places an idempotent BullMQ job, and immediately returns ACK. The workers emit the corresponding `on_*` callback to `context.bap_uri`.

Seed the local Culture & Heritage catalog with `npm run seed:catalog`. It creates three Mumbai (`std:040`) sites valid from 12 August through 12 September 2026, including Taj Mahal, Gateway of India, and the nested Nehru Science Centre ticket tree.

`CALLBACK_DISPATCH_ENABLED=false` is useful for local protocol processing without a BAP callback endpoint. Production setup requires a real ONDC signature verifier and payment adapter; see `ASSUMPTIONS.md`.
