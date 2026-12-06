Capsule — Product Requirements & Technical Specification

«Working name: Capsule
Tagline: Capture once. Replay anywhere.
Category: Developer Tools / Debugging / Integration Testing
Project type: Open-source, local-first, cross-platform developer application
Status: Initial product specification
Primary objective: Build a reliable integration failure capture and replay system for developers.»

---

1. Instructions for the Coding Agent

You are building Capsule, a developer tool that captures application integration behavior and allows developers to replay recorded scenarios in a local development environment.

This is not a generic API client, HTTP proxy, observability dashboard, or AI coding assistant.

The core product is a portable, self-contained debugging scenario.

A developer should be able to:

1. Start a recording session.
2. Run their application normally.
3. Reproduce a bug.
4. Stop recording.
5. Export the recording as a portable ".capsule" file.
6. Import it on another machine.
7. Replay the recorded integration interactions.
8. Compare the original and replayed behavior.

The most important engineering requirement is replay reliability.

Do not prioritize visual polish over the correctness of recording, event ordering, matching, and replay.

Agent working rules

- Inspect the repository before making architectural decisions.
- If an existing repository contains code, preserve useful conventions and functionality.
- Do not blindly overwrite existing files.
- Implement actual functionality, not placeholder buttons or mocked application data.
- Work incrementally and keep the application runnable.
- Write tests alongside implementation.
- Document architectural decisions in ADR files.
- Do not silently ignore unsupported operations.
- Never claim a replay is deterministic when required state or dependencies were not captured.
- Never expose credentials, tokens, or sensitive payloads in logs.
- Avoid unnecessary abstractions and premature microservices.
- Do not introduce AI dependencies into the core engine.
- Prefer small, independently testable modules.
- Use stable public APIs and pin compatible dependency versions.

Before implementing, produce:

1. Repository assessment.
2. Proposed directory structure.
3. Architecture decisions.
4. Implementation sequence.
5. Identified technical risks.

Then begin Phase 1 without waiting for additional approval unless a genuine blocking decision exists.

---

2. Product Vision

2.1 The problem

Debugging integration failures is difficult because application behavior depends on external systems.

Typical dependencies include:

- HTTP APIs.
- Databases.
- Redis.
- Message queues.
- Background workers.
- Payment gateways.
- Webhooks.
- Third-party services.

Consider this scenario:

Frontend
   |
   v
Backend API
   |
   +----> PostgreSQL
   |
   +----> Redis
   |
   +----> Payment Provider
   |
   +----> Background Worker
                  |
                  v
               Webhook

A checkout operation fails intermittently.

The developer may have logs, traces, and request information, but reproducing the exact sequence locally is difficult.

Existing debugging tools commonly focus on individual concerns:

- Observability.
- Request inspection.
- Session replay.
- API testing.
- Queue monitoring.
- Error tracking.

Capsule focuses on connecting these interactions into a portable debugging scenario.

2.2 Product promise

Capture an integration scenario and replay its recorded dependencies in another environment.

The product must eventually support:

- Recording application interactions.
- Capturing dependency responses.
- Capturing event sequences.
- Preserving timing information.
- Exporting portable scenarios.
- Replaying scenarios.
- Comparing original and replayed execution.
- Explaining incomplete or nondeterministic replay conditions.

2.3 Target users

Primary:

- Backend developers.
- Full-stack developers.
- Node.js developers.
- Developers maintaining distributed applications.
- Engineers debugging third-party API integrations.

Secondary:

- QA engineers.
- Platform engineers.
- Engineering teams maintaining background workers.
- AI coding agents investigating recorded failures.

---

3. Product Principles

These principles must guide all engineering decisions.

3.1 Local-first

Capsule must work without an account, external server, or cloud subscription.

Recordings are stored locally by default.

3.2 Portable

A recording must be exportable and transferable between supported operating systems.

3.3 Framework-independent core

The recording format and replay engine must not depend on one application framework.

3.4 Explicit recording

The user must know when recording is active.

Never silently capture application traffic.

3.5 Privacy by default

Sensitive headers, cookies, tokens, and payload fields must be redacted by default.

3.6 Honest replay

Capsule must distinguish:

- Successfully reproduced interactions.
- Simulated interactions.
- Missing interactions.
- Unsupported interactions.
- Incomplete state reconstruction.

3.7 Extensible

New instrumentation adapters must be implementable without modifying the core recording format.

---

4. Scope and Priorities

MVP scope

The first release targets Node.js applications.

Feature| MVP
CLI| Required
Desktop application| Required
Local recording| Required
HTTP instrumentation| Required
Fetch support| Required
Axios support| Required
Request/response capture| Required
Sensitive-data redaction| Required
SQLite storage| Required
Capsule export/import| Required
HTTP replay| Required
Request matching| Required
Replay timeline| Required
Response comparison| Required
Windows support| Required
macOS support| Required
Linux support| Required

Explicitly out of scope for MVP

Do not implement these initially:

- Full database snapshot and restoration.
- Production database replay.
- Browser session recording.
- Mobile application recording.
- Full distributed tracing backend.
- Automatic production traffic interception.
- Multi-user collaboration.
- Cloud synchronization.
- AI-generated debugging explanations.
- Python, Go, Java instrumentation.
- Kubernetes orchestration.

These may become future extensions.

---

5. Technology Stack

Use a monorepo architecture.

5.1 Core stack

Component| Technology| Reason
Monorepo| pnpm workspaces + Turborepo| Shared packages and build management
Language| TypeScript| Shared types and SDK
Desktop framework| Tauri 2| Native cross-platform shell
Desktop UI| Svelte 5| Interactive, reactive interface
UI styling| Tailwind CSS| Consistent design system
Local engine| Node.js| Reuse instrumentation and replay code
CLI| Commander.js| Command-line interface
Database| SQLite| Local persistent storage
ORM/query layer| Drizzle ORM| Typed database access
Schema validation| Zod| Runtime validation
Logging| Pino| Structured logging
Testing| Vitest| Unit and integration tests
E2E testing| Playwright| Desktop/web interaction tests where applicable
Packaging| Tauri bundler| Native application distribution

Use a supported Node.js LTS version and pin it in the project configuration.

Do not use a browser-only runtime for the engine.

5.2 Architecture decision

Use TypeScript for the initial engine rather than immediately implementing a separate Rust replay engine.

Tauri is responsible for the native desktop shell.

The Node.js engine is responsible for:

- Recording.
- Instrumentation.
- Storage.
- Export/import.
- Replay.
- Event matching.
- Plugin execution.

This avoids duplicating business logic across Rust and TypeScript.

The engine should run as a managed local process or through a well-defined Tauri sidecar integration.

The CLI must use the same engine libraries.

Do not build two independent implementations.

---

6. System Architecture

6.1 High-level architecture

                  CAPSULE DESKTOP
                   Tauri + Svelte
                         |
                         v
                  Local Engine API
                         |
             +-----------+-----------+
             |           |           |
             v           v           v
          Recorder    Storage     Replay Engine
             |           |           |
             v           v           v
       Instrumentation  SQLite    Dependency Mocking
             |
       +-----+------+
       |     |      |
      Fetch Axios  Custom Adapters
       |
       v
   Node.js Application

The desktop application and CLI must communicate with the same engine.

6.2 Architectural packages

capsule/
├── apps/
│   ├── desktop/
│   └── cli/
│
├── packages/
│   ├── core/
│   ├── engine/
│   ├── sdk/
│   ├── instrumentation/
│   ├── recorder/
│   ├── replay/
│   ├── storage/
│   ├── archive/
│   ├── protocol/
│   ├── schema/
│   └── plugin-sdk/
│
├── plugins/
│   ├── node-fetch/
│   ├── axios/
│   └── redis/
│
├── tests/
│   ├── fixtures/
│   ├── integration/
│   ├── replay/
│   └── compatibility/
│
├── docs/
│   ├── architecture/
│   ├── adr/
│   ├── development/
│   └── specifications/
│
├── scripts/
├── package.json
├── pnpm-workspace.yaml
├── turbo.json
└── README.md

The agent may refine package boundaries when implementation details justify it, but must preserve the separation of concerns.

6.3 Responsibilities

"core"

Shared primitives:

- IDs.
- Domain models.
- Error types.
- Event definitions.
- Shared utilities.

"engine"

Application lifecycle:

- Engine startup.
- Recording orchestration.
- Replay orchestration.
- Configuration.
- Local API.

"sdk"

Public API developers integrate into applications.

"instrumentation"

Instrumentation adapters:

- Fetch.
- Axios.
- Future HTTP clients.
- Future queue integrations.

"recorder"

Captures and normalizes events.

"replay"

Replays recorded interactions.

"storage"

SQLite database access and migrations.

"archive"

Portable ".capsule" serialization.

"protocol"

Communication contracts between the engine, CLI, and desktop.

"plugin-sdk"

Public extension interface.

---

7. Recording Architecture

7.1 Recording lifecycle

A recording session follows this lifecycle:

IDLE
  |
  v
RECORDING
  |
  v
STOPPING
  |
  v
FINALIZING
  |
  v
COMPLETED

Failure states:

RECORDING
  |
  v
ERROR
  |
  v
RECOVERABLE / FAILED

Requirements:

- Every recording receives a unique ID.
- Recording state must survive unexpected application termination as far as possible.
- Events must be persisted incrementally.
- The recorder must flush pending events when stopped.
- Incomplete sessions must be identifiable.
- Event ordering must be preserved.

7.2 Recording events

All captured interactions should use a normalized event model.

Example:

{
  "id": "evt_01",
  "sessionId": "session_01",
  "sequence": 1,
  "timestamp": "2026-12-06T10:00:00.000Z",
  "relativeTimeMs": 0,
  "type": "http.request",
  "source": "node-fetch",
  "data": {
    "method": "POST",
    "url": "https://api.example.com/checkout",
    "headers": {
      "content-type": "application/json"
    },
    "body": {
      "orderId": "order_123"
    }
  }
}

Response event:

{
  "id": "evt_02",
  "sessionId": "session_01",
  "sequence": 2,
  "timestamp": "2026-12-06T10:00:00.124Z",
  "relativeTimeMs": 124,
  "type": "http.response",
  "source": "node-fetch",
  "parentEventId": "evt_01",
  "data": {
    "status": 200,
    "headers": {
      "content-type": "application/json"
    },
    "body": {
      "success": true
    },
    "durationMs": 124
  }
}

The actual implementation should support binary bodies through blob references instead of embedding arbitrary binary data in JSON.

7.3 Event requirements

Every event should support:

- Unique ID.
- Session ID.
- Monotonic sequence number.
- Wall-clock timestamp.
- Monotonic relative timestamp.
- Event type.
- Source adapter.
- Parent event ID, when applicable.
- Correlation ID, when available.
- Normalized event data.
- Redaction metadata.

Do not depend exclusively on wall-clock timestamps for ordering.

Use a monotonic clock for durations and sequence ordering.

7.4 HTTP instrumentation

Initial support:

- Native Node.js "fetch".
- Axios.

Support both ESM and CommonJS where practical.

Preferred integration:

import { capsule } from "@capsule/sdk";

await capsule.init({
  project: "./",
  recording: {
    enabled: true
  }
});

The SDK must expose explicit lifecycle methods.

await capsule.startRecording({
  name: "checkout-failure"
});

await capsule.stopRecording();

The SDK should offer automatic instrumentation through adapters.

For projects that cannot safely patch existing clients, provide explicit wrappers or adapter registration.

Do not claim universal instrumentation of every HTTP library.

7.5 Capture information

Capture, subject to configuration:

- HTTP method.
- URL.
- Query parameters.
- Request headers.
- Request body.
- Response status.
- Response headers.
- Response body.
- Request duration.
- Error information.
- Request correlation information.

Do not capture by default:

- Authorization headers.
- Cookies.
- Set-Cookie headers.
- API keys.
- Password fields.
- Known payment credentials.

Redaction must be configurable.

Sensitive information must be redacted before persistent storage, not merely hidden in the UI.

---

8. Replay Architecture

Replay is the most important subsystem.

8.1 Replay modes

Support these modes conceptually:

Mock mode

Recorded dependencies are substituted with their original responses.

The application runs locally.

Strict mode

Every relevant outbound request must match a recorded interaction.

Unexpected or missing interactions fail the replay.

Permissive mode

Unmatched requests can optionally pass through to real services, but only with explicit user authorization.

Default behavior must not silently send traffic to production.

8.2 HTTP matching

A replay request must be matched against a recorded request.

Matching priority:

1. HTTP method.
2. Normalized URL.
3. Relevant query parameters.
4. Configured request headers.
5. Request body.
6. Recorded occurrence order.

Provide configurable matching strategies.

For example:

const matchingConfig = {
  method: "strict",
  url: "normalized",
  query: "strict",
  headers: {
    ignored: [
      "authorization",
      "user-agent",
      "x-request-id"
    ]
  },
  body: "json-semantic",
  occurrence: "ordered"
};

This is an illustrative configuration; define the final public types consistently.

Do not ignore headers or body fields without explicit matching rules.

8.3 Replay behavior

When a request matches:

1. Find the corresponding recorded response.
2. Apply the configured timing behavior.
3. Return the recorded status.
4. Return the recorded headers.
5. Return the recorded response body.
6. Record a replay event.
7. Associate the replay event with the original event.

8.4 Timing

Support:

- Immediate replay.
- Recorded response delay.
- Configurable delay multiplier.
- Manual stepping in a future release.

Example:

capsule replay checkout.capsule --speed 2

A speed of 2 means recorded delays are divided by two.

Do not claim this reproduces real scheduling or concurrency deterministically.

8.5 Replay result classification

Every replayed interaction must receive one of these outcomes:

MATCHED
MISMATCHED
MISSING
UNEXPECTED
SKIPPED
UNSUPPORTED
ERROR

The session summary should report:

- Total recorded interactions.
- Matched interactions.
- Mismatched interactions.
- Missing interactions.
- Unexpected interactions.
- Unsupported interactions.
- Replay errors.

8.6 Response comparison

Provide:

- Status comparison.
- Header comparison.
- JSON structural comparison.
- Text comparison.
- Binary content hash comparison.

JSON comparison should support:

- Ignoring selected JSON paths.
- Object key order independence.
- Strict array ordering by default.
- Numeric tolerance only when configured.

Example:

{
  "ignoredPaths": [
    "$.timestamp",
    "$.requestId"
  ]
}

Never silently ignore mismatches.

---

9. Portable Capsule Format

The ".capsule" format is a core product asset.

It must be:

- Versioned.
- Portable.
- Validatable.
- Extensible.
- Safe to import.
- Independent of the desktop UI.

Use a ZIP-based archive containing a JSON manifest, event records, and blob files.

Example:

checkout-failure.capsule
│
├── manifest.json
├── metadata.json
│
├── events/
│   └── events.ndjson
│
├── blobs/
│   ├── req_001.bin
│   └── res_001.bin
│
└── checksums.json

9.1 Manifest

Example:

{
  "format": "capsule",
  "formatVersion": "1.0",
  "id": "capsule_01",
  "createdAt": "2026-12-06T10:00:00.000Z",
  "producer": {
    "name": "Capsule",
    "version": "0.1.0"
  },
  "runtime": {
    "name": "node",
    "version": "24"
  },
  "events": {
    "count": 2,
    "format": "ndjson"
  },
  "blobs": {
    "count": 2
  },
  "redaction": {
    "applied": true
  }
}

9.2 Archive requirements

- Validate the archive before import.
- Verify checksums.
- Validate the manifest schema.
- Reject unsupported format versions.
- Prevent ZIP path traversal.
- Limit decompressed archive size.
- Prevent decompression bombs.
- Validate blob references.
- Detect incomplete archives.
- Never execute imported scripts automatically.

9.3 Format compatibility

Implement format versioning from day one.

Future releases must support:

- Version validation.
- Migration between supported format versions.
- Clear unsupported-version errors.

Document the format publicly.

---

10. Storage Architecture

Use SQLite for local persistence.

Initial tables:

projects
sessions
events
blobs
replay_runs
replay_events
settings

10.1 Projects

id
name
root_path
created_at
updated_at

10.2 Sessions

id
project_id
name
status
started_at
completed_at
event_count
metadata
created_at

10.3 Events

id
session_id
sequence
timestamp
relative_time_ms
type
source
parent_event_id
correlation_id
payload
created_at

10.4 Blobs

id
session_id
content_type
size
checksum
storage_path
created_at

10.5 Replay runs

id
session_id
status
mode
started_at
completed_at
summary
configuration

Add indexes for:

- Session ID.
- Sequence number.
- Event type.
- Correlation ID.
- Parent event ID.

Large bodies must not be stored directly in SQLite JSON payloads.

Use content-addressed blob storage with checksums.

---

11. Local Engine API

Expose a versioned local API.

The initial API can use HTTP on loopback with WebSocket notifications.

Example endpoints:

GET    /api/v1/health

GET    /api/v1/projects
POST   /api/v1/projects

GET    /api/v1/sessions
POST   /api/v1/sessions
GET    /api/v1/sessions/:id
POST   /api/v1/sessions/:id/start
POST   /api/v1/sessions/:id/stop

GET    /api/v1/sessions/:id/events
GET    /api/v1/sessions/:id/export

POST   /api/v1/import

POST   /api/v1/replays
GET    /api/v1/replays/:id
POST   /api/v1/replays/:id/cancel

GET    /api/v1/replays/:id/events

Use WebSocket events for:

- Recording started.
- Recording stopped.
- New event captured.
- Session finalized.
- Replay started.
- Replay progress.
- Replay completed.
- Replay failed.

Security requirements:

- Bind to loopback by default.
- Authenticate local API clients using a generated session token.
- Never expose the engine on all network interfaces by default.
- Validate WebSocket origin and authentication.
- Do not trust arbitrary local API requests.
- Handle engine process termination gracefully.

The API is an internal application protocol initially. Do not prematurely promise it as a stable public API.

---

12. CLI Specification

The CLI is a first-class interface.

Binary name:

capsule

12.1 Commands

Start engine

capsule daemon start

Check engine

capsule doctor

Create a project

capsule init

Start recording

capsule record start --name checkout-failure

Stop recording

capsule record stop

List sessions

capsule sessions

Inspect a session

capsule inspect <session-id>

Export a recording

capsule export <session-id> --output checkout-failure.capsule

Import a recording

capsule import checkout-failure.capsule

Replay

capsule replay checkout-failure.capsule

Replay with timing multiplier

capsule replay checkout-failure.capsule --speed 2

Compare replay

capsule diff <original-session-id> <replay-id>

Run application with instrumentation

capsule run -- npm run dev

The CLI should have:

- Clear output.
- Meaningful exit codes.
- JSON output mode.
- Shell-friendly errors.
- Help documentation.
- No unnecessary interactive prompts in CI mode.

---

13. Desktop Application Specification

13.1 Design direction

Create a professional developer desktop application.

Visual direction:

- Dark-first interface.
- Neutral backgrounds.
- Subtle borders.
- Compact information density.
- Clear typography.
- Minimal gradients.
- No unnecessary glassmorphism.
- No generic AI-generated dashboard aesthetics.
- No excessive rounded cards.
- No decorative animations.

The interface should feel like a serious engineering tool.

Prioritize information hierarchy and usability over visual decoration.

13.2 Main application layout

+----------------------------------------------------------+
| CAPSULE                                 Settings   Help  |
+------------------+---------------------------------------+
|                  |                                       |
| Projects         | Workspace                             |
|                  |                                       |
|  marki-website   | Recording Sessions                    |
|  api-service     |                                       |
|                  |  Checkout Failure                     |
| Sessions         |  Payment Integration                  |
|                  |  User Registration                    |
|  Recent          |                                       |
|  Imported        |                                       |
|                  |                                       |
| Replay           |                                       |
|                  |                                       |
| Settings         |                                       |
+------------------+---------------------------------------+

13.3 Required screens

A. Home

Display:

- Recent projects.
- Recent recording sessions.
- Imported capsules.
- Recording status.
- Quick actions.

B. Project detail

Display:

- Project name.
- Project path.
- Runtime information.
- Sessions.
- Recent replay results.

C. Recording screen

Display:

- Recording status.
- Elapsed time.
- Event count.
- Captured HTTP requests.
- Errors.
- Stop recording action.

Recording must have an unmistakable visual status indicator.

D. Session inspector

This is one of the most important screens.

Use a three-panel layout:

+----------------+---------------------+------------------+
| EVENT TIMELINE | EVENT DETAILS       | REQUEST / BODY   |
|                |                     |                  |
| POST checkout  | HTTP Request        | Headers          |
|                |                     |                  |
| Payment API    | Method: POST        | Request body     |
|                | Status: 200         |                  |
| Redis queue    | Duration: 850ms      | Response body   |
|                |                     |                  |
| Worker failed  | Parent event: ...   |                  |
+----------------+---------------------+------------------+

Required interactions:

- Select events.
- Search events.
- Filter by event type.
- Sort by sequence.
- Navigate parent/child events.
- Inspect request and response bodies.
- Copy event details.
- Display redaction indicators.

E. Replay screen

Display:

- Original session.
- Replay mode.
- Replay configuration.
- Start replay.
- Cancel replay.
- Replay progress.
- Match results.

F. Replay comparison

Display original and replayed behavior side by side.

Highlight:

- Status changes.
- Header differences.
- JSON differences.
- Missing events.
- Unexpected requests.
- Timing differences.

G. Settings

Include:

- Data storage location.
- Redaction rules.
- Maximum capture size.
- Default replay mode.
- Retention settings.
- Engine configuration.
- Application updates.

13.4 Interaction standards

- Keyboard navigation.
- Search shortcuts.
- Resizable panels.
- Copy-to-clipboard.
- Context menus.
- Empty states.
- Loading states.
- Error states.
- Responsive window layouts.
- Accessible contrast and focus indicators.

Never use fake sample sessions as actual data.

Provide clearly labeled demo fixtures only when useful for onboarding.

---

14. Security and Privacy

This is a critical product requirement.

Capsule may capture sensitive application data.

14.1 Redaction

Default redaction patterns should include:

authorization
proxy-authorization
cookie
set-cookie
x-api-key
api-key
access_token
refresh_token
password
client_secret
secret

Support configurable JSON-path redaction.

Example:

{
  "headers": [
    "authorization",
    "cookie"
  ],
  "jsonPaths": [
    "$.password",
    "$.payment.cardNumber",
    "$.credentials.*"
  ]
}

Redaction must happen before persistence.

Never store the original unredacted value in logs or debug metadata.

14.2 User controls

Users must be able to:

- Disable body capture.
- Exclude hosts.
- Exclude URL paths.
- Exclude selected headers.
- Exclude selected JSON paths.
- Set maximum body size.
- Delete sessions permanently.

14.3 Replay safety

Default replay behavior:

- Do not contact production services.
- Do not execute imported scripts.
- Do not restore database snapshots automatically.
- Do not execute shell commands from imported archives.
- Do not bypass TLS validation.
- Do not automatically forward unmatched requests.

External passthrough must be explicitly enabled.

14.4 Data handling

- All recordings stay local by default.
- No telemetry without opt-in.
- No automatic cloud upload.
- No credential synchronization.
- No hidden network communication.

---

15. Plugin Architecture

Capsule must support additional integration adapters.

Initial adapters:

Node Fetch
Axios

Future adapters:

Redis
BullMQ
PostgreSQL
MySQL
RabbitMQ
Kafka
Python HTTP clients
Go HTTP clients
OpenTelemetry

Define a plugin interface.

Illustrative TypeScript:

export interface CapsulePlugin {
  name: string;
  version: string;

  initialize(
    context: CapsulePluginContext
  ): Promise<void>;

  startRecording?(): Promise<void>;

  stopRecording?(): Promise<void>;

  dispose?(): Promise<void>;
}

The actual interface should include typed event emission, configuration, logging, and lifecycle handling.

Requirements:

- Plugin failures must not crash the entire engine.
- Plugins must be independently testable.
- Plugin versions must be validated.
- Plugins must not bypass redaction.
- Plugin capabilities must be declared.
- Imported archives must never install or execute plugins automatically.

---

16. MCP Integration

MCP is a future integration, not a prerequisite for MVP.

The objective is to allow AI coding agents to inspect captured scenarios and initiate safe local replay.

Potential tools:

capsule_list_sessions
capsule_get_session
capsule_list_events
capsule_get_event
capsule_export_session
capsule_replay_session
capsule_get_replay_result
capsule_compare_replays

Example agent workflow:

Developer:
Investigate checkout-failure.capsule.

Agent:
1. Reads the recorded session.
2. Identifies the failing worker interaction.
3. Inspects request and response data.
4. Runs a local replay.
5. Compares the original and replayed execution.
6. Reports findings with event references.

MCP security:

- Read operations can be exposed separately from execution operations.
- Replay requires explicit permission.
- Arbitrary shell execution is prohibited.
- Imported archives are untrusted.
- Sensitive data remains redacted.
- The agent cannot enable production passthrough without explicit user authorization.

---

17. Testing Strategy

Testing is mandatory.

17.1 Unit tests

Cover:

- Event normalization.
- Event sequencing.
- Request matching.
- URL normalization.
- Header filtering.
- Redaction.
- JSON comparison.
- Archive serialization.
- Archive validation.
- Checksum verification.
- Replay classification.

17.2 Integration tests

Create a local test environment containing:

Test Application
       |
       v
Capsule SDK
       |
       v
Local HTTP Server

Test:

1. Record a successful HTTP request.
2. Record a failed HTTP request.
3. Record an HTTP timeout.
4. Record a request with a binary response.
5. Export a session.
6. Import it.
7. Replay it.
8. Compare results.
9. Verify redaction.
10. Verify that unmatched requests do not silently reach external services.

17.3 Replay correctness tests

Critical cases:

- Same request, same response.
- Same request, different body.
- Different request ordering.
- Duplicate requests.
- Missing recorded response.
- Unexpected outbound request.
- Different response status.
- Different JSON fields.
- Large response bodies.
- Concurrent requests.
- Delayed responses.
- Aborted requests.
- Network errors.

17.4 Cross-platform testing

Required CI targets:

Ubuntu Linux
Windows
macOS

Test:

- Engine startup.
- SQLite access.
- Archive import/export.
- File paths.
- Process management.
- CLI execution.
- Desktop packaging.

---

18. Performance Requirements

Initial engineering targets, to be measured and revised through benchmarks:

Metric| Target
Local event processing| Low overhead
Normal HTTP recording overhead| Less than 10% in representative benchmarks
Event persistence| Incremental
Session export| Streaming where practical
Large body handling| Blob-based
Desktop startup| Under 3 seconds on a typical development machine
Memory usage| Bounded for large recordings

Do not optimize based on assumptions.

Create benchmarks before claiming performance characteristics.

Recording must apply configurable size limits and backpressure.

The application must not buffer unlimited response bodies in memory.

---

19. Documentation Requirements

Create the following documentation:

README.md
CONTRIBUTING.md
LICENSE
SECURITY.md
CHANGELOG.md

docs/
├── getting-started.md
├── installation.md
├── architecture.md
├── recording.md
├── replay.md
├── capsule-format.md
├── security.md
├── configuration.md
├── plugin-development.md
├── cli-reference.md
└── troubleshooting.md

docs/adr/
├── 0001-monorepo-architecture.md
├── 0002-tauri-desktop-framework.md
├── 0003-local-first-storage.md
├── 0004-capsule-archive-format.md
├── 0005-http-replay-strategy.md
└── 0006-security-and-redaction.md

Documentation must match actual implementation.

Do not document unsupported features as available.

---

20. Development Phases

Implement in the following order.

Phase 0 — Repository and architecture setup

Tasks:

- [ ] Inspect repository.
- [ ] Establish monorepo.
- [ ] Configure pnpm.
- [ ] Configure TypeScript.
- [ ] Configure linting and formatting.
- [ ] Configure Vitest.
- [ ] Establish shared types.
- [ ] Create ADR documents.
- [ ] Create minimal CI.

Acceptance criteria:

- All packages install.
- Build succeeds.
- Tests execute.
- CI runs successfully.
- Architecture is documented.

Phase 1 — Recording engine

Tasks:

- [ ] Implement event schema.
- [ ] Implement session lifecycle.
- [ ] Implement SQLite storage.
- [ ] Implement blob storage.
- [ ] Implement redaction.
- [ ] Implement event sequencing.
- [ ] Implement Node.js SDK.
- [ ] Implement Fetch instrumentation.
- [ ] Implement Axios instrumentation.
- [ ] Implement CLI recording commands.

Acceptance criteria:

A developer can instrument a Node.js application and record outbound HTTP interactions.

Recorded events must survive application and engine restarts where recoverable.

Phase 2 — Archive format

Tasks:

- [ ] Define archive schema.
- [ ] Implement ZIP serialization.
- [ ] Implement manifest validation.
- [ ] Implement checksums.
- [ ] Implement blob packaging.
- [ ] Implement import.
- [ ] Implement export.
- [ ] Implement compatibility validation.
- [ ] Implement malicious archive protection.

Acceptance criteria:

A recorded session can be exported and imported on another machine without losing event information.

Phase 3 — Replay engine

Tasks:

- [ ] Implement request matcher.
- [ ] Implement HTTP response mocking.
- [ ] Implement strict mode.
- [ ] Implement permissive mode with explicit opt-in.
- [ ] Implement recorded timing.
- [ ] Implement replay events.
- [ ] Implement replay result classification.
- [ ] Implement response comparison.
- [ ] Implement CLI replay.
- [ ] Add replay correctness tests.

Acceptance criteria:

A captured HTTP scenario can be replayed locally with predictable matching behavior and a detailed result report.

Phase 4 — Desktop application

Tasks:

- [ ] Initialize Tauri application.
- [ ] Implement Svelte application shell.
- [ ] Implement local engine integration.
- [ ] Implement project management.
- [ ] Implement session list.
- [ ] Implement recording screen.
- [ ] Implement event timeline.
- [ ] Implement event inspector.
- [ ] Implement replay screen.
- [ ] Implement response comparison.
- [ ] Implement settings.
- [ ] Implement desktop packaging.

Acceptance criteria:

A developer can complete the recording, export, import, and replay workflow without using the CLI.

Phase 5 — Stabilization

Tasks:

- [ ] Cross-platform tests.
- [ ] Performance benchmarks.
- [ ] Crash recovery.
- [ ] Storage cleanup.
- [ ] Large archive tests.
- [ ] Security review.
- [ ] Installation documentation.
- [ ] Example applications.
- [ ] Release automation.

Acceptance criteria:

A developer can install Capsule on Windows, macOS, or Linux and successfully capture and replay a sample integration failure.

Phase 6 — Ecosystem expansion

Only after MVP is stable:

- [ ] BullMQ integration.
- [ ] Redis integration.
- [ ] PostgreSQL integration.
- [ ] OpenTelemetry ingestion.
- [ ] Python SDK.
- [ ] MCP server.
- [ ] Plugin ecosystem.
- [ ] Team collaboration.

---

21. Definition of Done

The MVP is not complete until all of these are true.

Recording

- [ ] SDK can initialize.
- [ ] Recording can start and stop.
- [ ] Fetch interactions are captured.
- [ ] Axios interactions are captured.
- [ ] Request and response bodies are supported.
- [ ] Sensitive data is redacted before persistence.
- [ ] Events are persisted incrementally.
- [ ] Session metadata is correct.

Portability

- [ ] Export works.
- [ ] Import works.
- [ ] Checksums are validated.
- [ ] Invalid archives are rejected.
- [ ] Unsupported versions are reported clearly.

Replay

- [ ] Recorded requests can be matched.
- [ ] Recorded responses can be returned.
- [ ] Unexpected requests are identified.
- [ ] Missing interactions are identified.
- [ ] Replay timing is configurable.
- [ ] Response differences are visible.
- [ ] Production passthrough is disabled by default.

Desktop

- [ ] Projects can be managed.
- [ ] Sessions can be inspected.
- [ ] Timeline is functional.
- [ ] Request details are accessible.
- [ ] Replay can be started and inspected.
- [ ] Export and import work.

Platform

- [ ] Linux build.
- [ ] macOS build.
- [ ] Windows build.

Quality

- [ ] Unit tests pass.
- [ ] Integration tests pass.
- [ ] Replay tests pass.
- [ ] CI passes.
- [ ] Documentation is updated.

---

22. Example Developer Experience

The final experience should look like this.

Install

npm install -g @capsule/cli

Or use the desktop installer.

Initialize

cd my-project
capsule init

Instrument

import { capsule } from "@capsule/sdk";

await capsule.init({
  project: process.cwd()
});

Record

capsule record start --name checkout-bug
npm run dev

Reproduce the issue.

capsule record stop

Export

capsule export latest \
  --output checkout-bug.capsule

Transfer

Send "checkout-bug.capsule" to another developer.

Import

capsule import checkout-bug.capsule

Replay

capsule replay checkout-bug.capsule

Inspect

capsule inspect latest

The developer should now have a clear explanation of which interactions matched, which failed, and what remains unreproduced.

---

23. Product Differentiation

Capsule must not become another general-purpose observability tool.

Its differentiation is the workflow:

Existing tool category| Capsule's focus
Logging| Portable execution context
Distributed tracing| Reproducible dependency interactions
API testing| Replay captured application behavior
Session replay| Backend integration behavior
Mock servers| Automatically generated interaction fixtures
Queue dashboards| Eventually, replayable async workflows

The product must deliver a useful experience without requiring a hosted platform.

The ".capsule" file is the central product concept.

A developer should be able to share one file and give another developer enough recorded information to investigate the same integration failure locally.

This is the product identity. Protect it.

---

24. Immediate First Task for the Agent

Do not implement the entire specification in one pass.

Start with a small, verifiable vertical slice.

Build:

Node.js Test Application
          |
          v
    @capsule/sdk
          |
          v
    HTTP Recorder
          |
          v
       SQLite
          |
          v
    .capsule Export
          |
          v
    .capsule Import
          |
          v
    HTTP Replay
          |
          v
     Result Report

Use a local HTTP test server with deterministic responses.

The first demonstration must prove:

1. Capsule records an outbound HTTP request.
2. Capsule records its response.
3. Capsule redacts sensitive headers.
4. Capsule exports a valid archive.
5. Another process imports the archive.
6. The original application can run with recorded responses substituted.
7. The replay report identifies matching and unexpected requests.
8. The application does not contact the original external service during strict replay.

Only after this works should the desktop interface become the main development focus.

---

25. Final Engineering Directive

Build Capsule as a serious open-source developer tool.

Avoid building a demo that looks impressive but cannot reliably reproduce a failure.

Prioritize:

1. Correctness.
2. Data integrity.
3. Replay fidelity.
4. Security.
5. Extensibility.
6. Cross-platform compatibility.
7. User experience.

The first release should do one thing exceptionally well:

Turn an integration failure into a portable, replayable debugging scenario.

Everything else is secondary.
