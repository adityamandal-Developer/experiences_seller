# Master Implementation Prompt — Seller-Side BPP Server

You are a senior/staff-level backend engineer.

Your task is to **fully implement the seller-side BPP backend described in the attached system design document**.

## IMPORTANT: SOURCE OF TRUTH

The attached file:

**`Seller-Side (BPP) Server — System Design.md`**

is the **single source of truth for the system architecture and technical design**.

It defines:

* system architecture
* request lifecycle
* ACK/NACK behavior
* action-specific behavior
* search processing
* search pagination/chunking
* select/init/confirm/status flows
* xinput/form flow
* transaction handling
* MongoDB collections
* Mongoose schemas
* MongoDB indexes
* Redis caching
* BullMQ queues
* worker architecture
* callback dispatcher
* retries
* idempotency
* rate limiting
* project structure
* ownership boundaries
* scaling strategy

**Do not recreate, reinterpret, replace, or independently redesign these parts unless the design document explicitly leaves something unspecified.**

Do not write a second architecture inside this prompt.

When there is any uncertainty, first consult the system design document.

The implementation must follow the design document rather than assumptions made by you.

---

# 1. IMPLEMENT THE BACKEND, NOT JUST THE ARCHITECTURE

Your job is to turn the system design into a **complete, runnable, production-quality backend**.

Do not stop after:

* creating folder structures
* creating empty services
* creating interfaces
* creating placeholder workers
* writing pseudocode
* creating mock controllers
* creating TODOs

The final repository must contain working implementation for the complete seller-side flow described by the design document.

---

# 2. PROTOCOL EXAMPLES ARE ALSO SOURCE MATERIAL

The project includes protocol request/response examples for:

* `search`
* `on_search`
* `select`
* `on_select`
* `init`
* `on_init`
* `confirm`
* `on_confirm`
* `status`
* `on_status`

Use those examples together with the system design document.

The examples are the reference for:

* exact payload structure
* nesting
* field names
* tags
* fulfillment structures
* payments
* quote structure
* xinput
* pagination
* statuses
* response construction

Do not invent a different API structure.

Do not simplify away protocol fields merely because they are inconvenient to model.

---

# 3. VERY IMPORTANT: DO NOT CREATE A SECOND DESIGN

Do not rewrite the architecture from the `.md` file into your own interpretation.

Do not decide that:

> "I think Kafka would be better."

Do not replace BullMQ with another queue.

Do not replace MongoDB with another database.

Do not create additional microservices merely because they appear architecturally attractive.

Do not change the MongoDB schema design without a strong technical reason.

Do not change queue boundaries without a strong technical reason.

The purpose of this task is to **implement the supplied design**, not redesign it.

If you believe something in the design must change to make the implementation correct, document the issue explicitly in:

`ASSUMPTIONS.md`

and explain why the change is necessary.

Do not silently change the design.

---

# 4. TECHNOLOGY

Use the technologies specified by the system design.

Primary backend stack:

* Node.js
* TypeScript
* Express
* MongoDB
* Mongoose
* Redis
* BullMQ
* Zod (for validating requests)

Use modern stable versions compatible with one another.

Use strict TypeScript configuration.

Avoid unnecessary dependencies.

Every dependency added must have a clear purpose.

---

# 5. CODE QUALITY REQUIREMENTS

The implementation must be written to a **professional production code standard**.

The code should look like it was written by a strong senior/staff backend engineering team.

Follow these principles:

* strict TypeScript
* strong typing
* clean architecture
* clear separation of concerns
* small focused functions
* meaningful naming
* reusable utilities
* centralized configuration
* centralized error handling
* structured logging
* testable services
* no unnecessary duplication
* no hidden global state
* no circular dependencies
* no giant controllers
* no giant service files
* no business logic inside routes
* no unnecessary `any`
* no unexplained magic numbers
* no swallowed exceptions
* no empty `catch` blocks
* no commented-out dead code
* no TODOs for core functionality

Prefer maintainability and correctness over cleverness.

---

# 6. DO NOT INVENT BUSINESS LOGIC

The system design and protocol examples define the intended behavior.

Do not invent business behavior when the source material does not define it.

For example, do not arbitrarily decide:

* new order states
* new payment states
* new inventory rules
* new protocol fields
* new callback formats
* new pagination structures
* new error codes
* new transaction semantics

When something is genuinely unspecified, choose the safest implementation that does not conflict with the supplied design and document the assumption.

---

# 7. ONDC ERROR HANDLING

Implement ONDC/Beckn error handling using the protocol's `error` structure.

The error object must follow the protocol contract supplied with the ONDC specification.

The supplied protocol schema defines the error object with:

* `code`
* `paths`
* `message`

where:

* `code` is the standard error code
* `paths` is used for schema-validation errors
* `message` is a human-readable/logging-oriented description

Use the actual protocol response examples to determine where the error object belongs in ACK responses or callback responses.

Do not invent a proprietary error response structure.

---

# 8. REQUIRED BPP ERROR CODES

Implement the following BPP error codes as part of the application's centralized error-code registry.

| Code    | From | Event                                  | Description                                                    |
| ------- | ---- | -------------------------------------- | -------------------------------------------------------------- |
| `93201` | BPP  | Temporarily unavailable                | Service temporarily unavailable from seller side               |
| `93202` | BPP  | Experience not available               | Selected experience is no longer available for booking         |
| `93203` | BPP  | Maximum order qty exceeded             | Maximum order qty exceeded                                     |
| `93204` | BPP  | Out-of-operational hours               | Ticketing not allowed during un-operational hours              |
| `93205` | BPP  | Error in retrieving the ticket details | Unable to retrieve ticket details                              |
| `93206` | BPP  | Cancellation Window Closed             | Cancellation Window Closed                                     |
| `93207` | BPP  | Cancellation not allowed               | The seller application does not allow user to cancel of ticket |
| `93208` | BPP  | Invalid order id                       | Invalid order id                                               |

Source: supplied ONDC error specification.

Create a centralized error mapping rather than scattering numeric error codes throughout the codebase.

For example, conceptually:

```typescript
BPP_ERROR_CODES = {
  TEMPORARILY_UNAVAILABLE: "93201",
  EXPERIENCE_NOT_AVAILABLE: "93202",
  MAX_ORDER_QTY_EXCEEDED: "93203",
  OUT_OF_OPERATIONAL_HOURS: "93204",
  TICKET_DETAILS_RETRIEVAL_ERROR: "93205",
  CANCELLATION_WINDOW_CLOSED: "93206",
  CANCELLATION_NOT_ALLOWED: "93207",
  INVALID_ORDER_ID: "93208",
};
```

Use the exact naming convention that fits the project, but keep the numeric codes unchanged.

Map actual business failures to these errors appropriately.

Do not return generic `500`-style application errors where one of these protocol error codes is required.

---

# 9. REQUEST VALIDATION

Every inbound action must be validated according to the supplied protocol examples and design.

Validation must include the relevant:

* `context`
* `message`
* `action`
* `transaction_id`
* `message_id`
* domain/version
* callback URI
* action-specific payload

Ensure the endpoint/action agrees with `context.action`.

For example:

```text
POST /search
```

must not silently accept:

```text
context.action = "confirm"
```

Return the appropriate protocol-level NACK/error behavior.

---

# 10. ACK/NACK VS CALLBACK

Preserve the fundamental behavior defined by the system design.

The incoming HTTP request receives the synchronous ACK/NACK.

The actual business response is generated asynchronously and sent through the appropriate callback:

```text
on_search
on_select
on_init
on_confirm
on_status
```

Do not accidentally return the full business response from the original HTTP request.

Do not perform expensive processing before the ACK.

Do not block the HTTP request while waiting for workers.

---

# 11. ASYNCHRONOUS PROCESSING

All expensive work must happen through the worker/queue architecture defined in the design document.

The HTTP layer should remain lightweight.

Examples of work that must not block the ingestion request:

* large search queries
* catalog assembly
* pagination
* payload chunking
* booking business logic
* payment verification
* QR generation
* callback delivery

---

# 12. SEARCH

Implement the search behavior exactly as described in the system design and protocol examples.

Pay particular attention to:

* catalog filtering
* item hierarchy
* published state
* sellable items
* parent/group items
* ancestors
* category filtering
* location filtering
* date/validity handling
* inventory
* pagination
* chunking
* callback generation
* Redis caching

Do not replace the specified search strategy with a generic MongoDB query.

The search path is a hot path and must be implemented with the indexes and denormalized fields defined by the design.

---

# 13. MULTIPLE ON_SEARCH CALLBACKS

A single `search` may result in multiple `on_search` callbacks.

Implement the exact fan-out behavior defined in the system design.

The implementation must support:

```text
search
  ↓
matching catalog
  ↓
chunking
  ↓
on_search page 1
on_search page 2
on_search page 3
...
```

Do not assume one search equals one callback.

Ensure:

* correct pagination information
* correct message IDs
* correct transaction ID behavior
* correct callback URL
* controlled callback ordering
* retry safety

---

# 14. SELECT / XINPUT FLOW

Implement both possible select flows described by the design.

### Normal flow

```text
select
→ on_select
```

### Form-required flow

```text
select
→ on_select
→ buyer completes form
→ second select
→ on_select
```

Implement the supplied `submission_id` behavior.

Validate:

* transaction ID
* item ID
* form ID
* submission ID

Use the `FormSubmission` state model defined by the system design.

Do not assume that every select requires two requests.

---

# 15. SELECT → INIT → CONFIRM → STATUS

Preserve the transaction semantics defined by the system design.

The booking flow is stateful.

The same booking `transaction_id` is used across:

```text
select
init
confirm
status
```

where applicable.

Do not confuse:

* search transaction identity
* booking transaction identity
* payment gateway transaction identity
* seller-side order ID

The database design in the supplied `.md` file already defines these distinctions.

Follow it.

---

# 16. ORDER STATE TRANSITIONS

Implement the order state machine defined by the system design.

Do not allow arbitrary state transitions.

Centralize state-transition validation.

Examples of invalid behavior that must be handled:

```text
confirm before init
init without select
duplicate confirm
status for unknown order
invalid order transition
```

Use protocol-level errors where appropriate.

---

# 17. INVENTORY AND CONCURRENCY

Search results are not guaranteed to represent the latest availability.

The transactional flow must revalidate inventory and relevant item state.

Protect the system against concurrent booking attempts.

Do not implement unsafe logic such as:

```text
read inventory
check inventory
later decrement inventory
```

without protecting against concurrent requests.

Use appropriate MongoDB atomic operations and/or transaction/locking techniques as required by the system design.

Do not create overselling race conditions.

---

# 18. CONFIRM

Treat `confirm` as a highly sensitive transactional operation.

Ensure:

* duplicate confirmation is safe
* payment verification is handled correctly (we do not accept any payment but make sure this is handled correctly for example payments.id must not be duplicate)
* the order is persisted correctly
* order ID generation is safe
* fulfillment authorization/QR information is generated as required
* state transition is atomic/safe
* callback generation is correct

Do not conflate:

```text
Beckn transaction_id
payment gateway transaction_id
order_id
```

---

# 19. PAYMENT

we do not process any payments, payments and money related things are handled by the buyer not us (seller)
---

# 20. STATUS

Implement status according to the exact protocol examples and system design.

Status is primarily a read operation.

Use the correct identifier defined by the protocol.

Validate invalid/unknown order IDs using the appropriate BPP error code:

```text
93208 — Invalid order id
```

where appropriate.

---

# 21. CALLBACK DISPATCHER

Implement the callback dispatcher as a reliable subsystem.

It must:

* construct the callback
* sign where required
* POST to the buyer callback URI
* enforce timeout
* retry according to the design
* respect protocol TTL
* record delivery attempts
* handle failures
* mark exhausted callbacks appropriately
* provide enough logging/metrics for debugging

Do not silently drop callback failures.

---

# 22. IDEMPOTENCY

Implement the idempotency strategy exactly as defined in the design document.

The system must be safe when buyers retry requests.

The implementation must protect against:

* duplicate HTTP delivery
* duplicate queue jobs
* worker restarts
* worker crashes
* repeated confirm
* duplicate callback processing

Do not assume the buyer will only send each request once.

---

# 23. REDIS

Use Redis only for the purposes defined by the system design.

Examples include:

* BullMQ
* search caching
* idempotency locks
* rate limiting
* short-lived operational state

Do not turn Redis into the primary source of truth for order state.

MongoDB remains the durable source of truth.

---

# 24. MONGODB

Implement the Mongoose schemas and indexes specified by the supplied design document.

Do not redesign them in the implementation.

Use:

* strict schemas
* appropriate indexes
* lean reads where useful
* projection where useful
* efficient queries
* atomic updates
* appropriate connection pooling

The catalog and transaction workloads must remain appropriately isolated.

---

# 25. QUEUES AND WORKERS

Implement the exact queues and worker responsibilities specified in the design.

Workers must be independently runnable/scalable where the design requires it.

Do not combine search processing with order-flow processing simply because it is easier.

Search must not be able to consume all processing capacity needed by booking operations.

---

# 26. RETRIES

Retries must be deliberate.

Do not blindly retry every error.

For each retryable operation determine whether retrying is safe.

Special care is required for:

* confirm
* payment operations
* inventory updates
* callbacks

A retry must not accidentally create:

* duplicate orders
* duplicate payments
* duplicate tickets
* duplicate inventory decrements

---

# 27. CALLBACK TTL

Do not deliver callbacks after their effective protocol TTL has expired.

Before retrying a callback, check whether delivery is still valid.

If it is no longer valid:

* stop retrying
* record the failure/dead state
* log it
* expose it to monitoring

---

# 28. RATE LIMITING

Implement rate limiting according to the system design.

Rate limiting must distinguish between action types where required.

Search and confirm do not necessarily need identical rate limits.

Make rate limiting distributed and suitable for horizontally scaled API instances.

---

# 29. LOGGING

Implement structured logging.

Every important request/job/callback should be traceable using relevant identifiers such as:

* request ID
* transaction ID
* message ID
* action
* BAP ID
* order ID
* BullMQ job ID

Do not log secrets.

Do not expose sensitive personal/payment information unnecessarily.

---

# 30. SECURITY

Implement the security controls defined by the system design.

Pay particular attention to:

* signature/authentication validation
* request validation
* request body size limits
* rate limiting
* secure configuration
* secrets
* PII-safe logging
* callback URL validation
* SSRF protections where applicable
* safe error handling

Do not expose internal stack traces through protocol responses.

---

# 31. CONFIGURATION

All environment-dependent configuration must be centralized.

Do not scatter:

```typescript
process.env.SOMETHING
```

throughout the application.

Create a typed/validated configuration module.

Provide:

```text
.env.example
```

Never commit real secrets.

---

# 32. TESTING

Testing is part of the implementation, not an optional step.

Create meaningful tests for:

### Unit tests

* validation
* query construction
* chunking
* state transitions
* form state
* error mapping
* retry logic
* cache key generation

### Integration tests

* search
* select
* init
* confirm
* status
* MongoDB interactions
* Redis/BullMQ interactions

### End-to-end tests

At minimum test:

```text
search → multiple on_search
```

```text
select → on_select
```

```text
select → xinput → second select → on_select
```

```text
select → init → confirm → status
```

and failure scenarios including:

* invalid requests
* duplicate requests
* invalid order ID
* unavailable experience
* out-of-operational-hours
* maximum quantity exceeded
* callback failure
* callback retry
* callback TTL expiry
* duplicate confirm
* unavailable inventory

---

# 33. DEVELOPMENT ENVIRONMENT

The repository must be easy to run locally.

Provide appropriate:

* Dockerfile
* Docker Compose configuration where useful
* MongoDB setup
* Redis setup
* worker startup configuration
* environment example
* seed scripts

The README must explain exactly how to start:

1. API
2. workers
3. MongoDB
4. Redis

---

# 34. HEALTH AND READINESS

Implement appropriate health/readiness endpoints.

At minimum:

```text
/health
/ready
```

Readiness should verify the required infrastructure dependencies without performing expensive operations.

---

# 35. GRACEFUL SHUTDOWN

Implement graceful shutdown for:

* API
* workers
* MongoDB connections
* Redis connections
* BullMQ workers

Handle:

```text
SIGTERM
SIGINT
```

properly.

Do not abruptly terminate processes while important work is being lost.

---

# 36. DOCUMENTATION

The final project must include a useful:

`README.md`

It should explain:

* project purpose
* architecture reference
* prerequisites
* environment variables
* installation
* local setup
* MongoDB setup
* Redis setup
* API startup
* worker startup
* testing
* linting
* formatting
* seed data
* production considerations

Do not duplicate the entire system design into README.

Reference the system design document instead.

---

# 37. ASSUMPTIONS

Create:

`ASSUMPTIONS.md`

Only document assumptions that were genuinely necessary because the supplied design or protocol examples did not fully specify something.

For each assumption explain:

* what was unclear
* what implementation decision was made
* why it was chosen

Do not silently change the architecture.

---

# 38. FINAL CODE REVIEW

Before considering the work complete, perform a full code review of your own implementation.

Look specifically for:

* race conditions
* duplicate processing
* incorrect retries
* unsafe confirm behavior
* inventory race conditions
* incorrect state transitions
* callback duplication
* callback TTL violations
* MongoDB slow queries
* incorrect indexes
* connection leaks
* Redis leaks
* worker crashes
* unhandled promise rejections
* protocol mismatches
* incorrect error codes
* security issues
* unnecessary complexity
* poor naming
* duplicated logic
* insufficient tests

Fix the problems you find.

---

# 39. DEFINITION OF DONE

The task is complete only when the repository contains a **fully working seller-side BPP backend**, not merely scaffolding.

The final implementation must:

* compile successfully
* pass type checking
* pass linting
* start successfully
* connect to MongoDB
* connect to Redis
* start all required workers
* validate requests
* return ACK/NACK correctly
* process search asynchronously
* produce multiple `on_search` callbacks when necessary
* support search caching
* support select
* support xinput/form flow
* support init
* support confirm
* support status
* enforce order state transitions
* handle inventory safely
* handle idempotency
* handle retries
* deliver callbacks reliably
* use the specified ONDC BPP error codes
* provide structured logging
* provide health/readiness
* support graceful shutdown
* include automated tests
* include Docker/local setup
* include documentation

---

# 40. MOST IMPORTANT RULE

When implementing this project, always remember:

**The attached `seller-side-server-system-design.md` is the architecture and technical specification.**

**This prompt is only the implementation instruction set.**

Do not allow the prompt to override the `.md` file.

Do not allow your own assumptions to override the `.md` file.

Do not redesign the `.md` file.

Read the complete design first, then implement it carefully and completely.

The expected result is **production-quality, organized, strongly typed, maintainable backend code that faithfully implements the supplied seller-side BPP system design and protocol examples.**
