# Shiny Robotics communication protocol v1

**Status** — Approved v1 contract for the simulator milestone

Blockly talks to FastAPI on the Zero, which can use a simulated Pico or connect to a physical Pico over UART. One server process runs one dedicated interpreter thread. The thread owns the active run and the Pico connection. See the [Zero setup](../zero/README.md), [architecture](architecture.md), [hub program specification](hub-program-format-v1.md), and [robot program specification](program-format-v1.md).

## Browser to Zero

All bodies are JSON with media type `application/json`. State returned by the API is a snapshot of the Zero's stored view.

| Request | Request body | Response |
| --- | --- | --- |
| `POST /api/runs` | Complete Hub Program JSON v1 document | `202` with the status snapshot after validation and acceptance. `400` for malformed JSON, `415` for unsupported media type, `422` for an invalid hub program, or `409` if a run is already active. |
| `GET /api/runs/current` | None | `200` with the active run, the latest terminal run, or `run: null` if neither exists. |
| `POST /api/runs/{run_id}/stop` | None | `202` with the snapshot when cancellation is requested or already pending. `200` with the snapshot if that run is already terminal. `404` if the ID does not match the retained run. |

The Zero assigns an opaque string `run_id` and atomically claims the single run slot when it accepts a submission. It replaces the retained run only when it accepts another one. Repeat Stop requests for the same run are safe. If the Run reply is lost, the drawer fetches current status before offering another Run. It does not automatically resubmit. The Zero keeps status in memory for the lifetime of the service.

### Status and errors

```json
{
  "pico_link": "ok",
  "run": {
    "run_id": "run-a",
    "program_id": "drive-test",
    "state": "waiting_for_robot",
    "step_path": "/steps/0",
    "robot_execution": { "execution_id": 1, "state": "running" },
    "error": null,
    "events": [
      { "seq": 1, "kind": "accepted", "message": "Program accepted", "step_path": null },
      { "seq": 2, "kind": "container_started", "message": "Robot container started", "step_path": "/steps/0" }
    ]
  }
}
```

All snapshot fields shown are required. `pico_link` is `unknown` before an exchange, `ok` after a valid correlated response, and `unreachable` after a communication failure. It is the last observed link state. `step_path` is a JSON Pointer into the hub program, or null when no step applies. `robot_execution` is null until a container is assigned an ID, then records the most recent invocation. Its state uses the Pico states below plus `unknown` when the Zero cannot establish its state. A terminal hub state can coexist with an unknown robot state.

HTTP errors have the shape `{"error":{"code":"INVALID_PROGRAM","message":"Expected an integer","step_path":"/steps/0/duration_ms","robot_step_path":null}}`. Runtime failures use the same error object in `run.error`. Both paths are nullable. The robot path, when available, points into the resolved robot program. HTTP error codes are `INVALID_JSON` (400), `UNSUPPORTED_MEDIA_TYPE` (415), `INVALID_PROGRAM` (422), `RUN_ACTIVE` (409), and `RUN_NOT_FOUND` (404). Runtime error codes include `UNDEFINED_VARIABLE`, `TYPE_ERROR`, `INVALID_VALUE`, `DIVISION_BY_ZERO`, `MISSING_RESULT`, `INVALID_RESULT`, `ROBOT_REJECTED`, `ROBOT_RUNTIME_ERROR`, `COMMUNICATION_TIMEOUT`, and `PROTOCOL_ERROR`.

### Run states and execution controls

| State | Meaning and transitions |
| --- | --- |
| `accepted` | The run owns the slot. The worker enters `running`, or handles an early Stop. |
| `running` | The worker interprets hub steps. It can enter `waiting` for a hub timer, `waiting_for_robot` for a container, or `completed` at the end of the sequence. |
| `waiting` | A hub timer is active. Return to `running` when it expires. |
| `waiting_for_robot` | Upload, start, monitoring, or result validation is in progress. Return to `running` only after successful completion and binding. |
| `stopping` | Stop was accepted for an active run. The worker stops advancing and attempts remote Stop if a container could have started. |
| `completed`, `cancelled`, `failed` | Terminal. The run releases the slot. |

A runtime failure leads to `failed` after best-effort cleanup. A Stop accepted before a terminal transition takes the run through `stopping` to `cancelled`, including when remote cancellation cannot be confirmed. In that case the robot state is `unknown`. Status and terminal transitions are synchronized with Stop. After Stop is accepted the worker neither authorizes a new Start nor binds robot outputs. A Start already authorized for transmission is treated as possibly started and requires a remote Stop attempt.

The browser fetches current status on load or reconnect and polls about once per second. Browser polls read the Zero's snapshot without causing Pico requests. Display browser connection independently from Pico link status, label stale snapshots on browser disconnect, and show **Stopping…** while cancellation is pending. The server retains the latest 100 events for the run, with increasing `seq` values starting at 1. The Messages panel deduplicates events by run ID and sequence, and Execution keeps the terminal error visible. Event kinds are `accepted`, `container_started`, `container_finished`, `stop_requested`, `completed`, `cancelled`, and `failed`. Events are recorded on the Zero so short transitions can still appear after a poll. Newer Zero builds include an optional ISO 8601 UTC `timestamp` on each event. Block highlighting can follow when the generator supports mapping paths to blocks.

## Zero to Pico

Use UTF-8 JSON Lines, one JSON object per line terminated with LF. Accept CRLF on input. Request and response messages contain integer `version: 1`, a non-empty string `request_id`, and a positive integer `execution_id`. The Zero sends one logical request at a time and assigns increasing execution IDs for its connection to the simulator. Retransmitting the same logical request reuses its request ID and payload. The simulator echoes both IDs in every response. The Zero ignores late responses for other requests.

Starting in v1.1 M3.2, the Zero also sends `run_id` as a 32-character
lowercase hexadecimal UUID on each container request. The Pico echoes the run
ID in the response and binds it to the execution ID at upload. Both IDs must
match on subsequent commands. Mismatched runs and Start after cancellation
return `SESSION_INVALID` for tagged invocations. The Zero correlates replies
using all three identifiers. Existing untagged examples apply to v1 clients and
untagged invocations.

| Request `op` | Extra request fields | Behavior |
| --- | --- | --- |
| `upload` | `program` | Validate a complete, concrete Robot Program JSON document. Hold the accepted program in memory and return `ready`. Reject replacement while an invocation is running. |
| `start` | None | For the matching `ready` invocation, start it once. For an already started or terminal invocation with the same ID, return its current state. |
| `status` | None | Return the matching invocation's current state. |
| `stop` | None | Cancel the matching `ready` or `running` invocation and return `cancelled`. If already terminal, return the existing outcome. |

Successful replies include `ok: true`, `state` (`ready`, `running`, `completed`, `failed`, or `cancelled`), `results` and `error`. `results` is null except on completion, when it is a named scalar map, empty for an unextended robot v1 program. `error` is null except for `failed`, when it contains `code`, `message`, and nullable `step_path` into the robot program. Request rejections instead include `ok: false` and that error object. Use `INVALID_REQUEST`, `UNSUPPORTED_VERSION`, `INVALID_PROGRAM`, `UNKNOWN_EXECUTION`, `EXECUTION_CONFLICT`, or `BUSY` as applicable. Reject a parseable malformed request when both IDs can be recovered. Discard lines that cannot be correlated.

The simulator retains the most recently accepted invocation and its outcome. An identical upload for that ID returns its current state without resetting it. Reusing the ID with a different program returns `EXECUTION_CONFLICT`. Older IDs cannot replace the retained invocation or start or stop it. A new accepted upload replaces a ready or terminal invocation. The Zero and simulator share an ID sequence for the lifetime of a paired simulation session. Restarting that session resets both endpoints, including pending messages and simulated execution.

For simulation, default to a 1-second per-request timeout, one retry for upload, status and stop, and a 250-millisecond delay between successful running-status replies and the next poll. These are configurable defaults. Use monotonic time and check cancellation between attempts and polls. If Start times out, send Status for the same invocation. If Status returns `running` or a terminal state, handle that state directly. If Status returns `ready`, retry Start once for the same invocation. If that reply is lost, use Status again and fail the run if execution still cannot be established. An explicit Stop takes precedence over further Start retries. An exhausted communication timeout fails the run unless Stop is already pending. Attempt Stop for an invocation that might still be executing, using the same bounded request rules.

## Example exchanges

The browser submits this complete hub program with `POST /api/runs`, receives `202` with a run snapshot, then polls `GET /api/runs/current`.

```json
{
  "format": "shiny-robotics-hub",
  "version": 1,
  "program_id": "drive-test",
  "steps": [
    {
      "op": "execute_on_robot",
      "program": {
        "format": "shiny-robotics",
        "version": 1,
        "program_id": "segment-01",
        "tasks": [{ "id": "main", "steps": [{ "op": "wait", "duration_ms": 1000 }] }]
      }
    },
    { "op": "wait", "duration_ms": 500 }
  ]
}
```

The first robot invocation uses the following wire messages. Each line is a separate request or response, in order.

```jsonl
{"version":1,"request_id":"q1","execution_id":1,"op":"upload","program":{"format":"shiny-robotics","version":1,"program_id":"segment-01","tasks":[{"id":"main","steps":[{"op":"wait","duration_ms":1000}]}]}}
{"version":1,"request_id":"q1","execution_id":1,"ok":true,"state":"ready","results":null,"error":null}
{"version":1,"request_id":"q2","execution_id":1,"op":"start"}
{"version":1,"request_id":"q2","execution_id":1,"ok":true,"state":"running","results":null,"error":null}
{"version":1,"request_id":"q3","execution_id":1,"op":"status"}
{"version":1,"request_id":"q3","execution_id":1,"ok":true,"state":"completed","results":{},"error":null}
```

On completion, the Zero validates any required bindings, records `container_finished` and advances. The next container uses execution ID 2. Completion of one container does not complete the hub run if more hub steps remain.

**Lost Start reply.** In a separate run, the simulator applies Start but drops its reply. Status for the same invocation shows completion, so the Zero advances with one execution.

```jsonl
{"version":1,"request_id":"q2","execution_id":1,"op":"start"}
{"version":1,"request_id":"q3","execution_id":1,"op":"status"}
{"version":1,"request_id":"q3","execution_id":1,"ok":true,"state":"completed","results":{},"error":null}
```

**Stop during execution.** With invocation 1 running, the browser sends `POST /api/runs/run-a/stop` and receives `202` with state `stopping`. The next status snapshot after the exchange below shows `cancelled`. The worker dispatches no next container.

```jsonl
{"version":1,"request_id":"q4","execution_id":1,"op":"stop"}
{"version":1,"request_id":"q4","execution_id":1,"ok":true,"state":"cancelled","results":null,"error":null}
```

## Simulator acceptance

- Execute two containers in sequence and verify distinct IDs and separate Upload and Start for each.
- Reject an invalid upload and abort the hub run before sending Start.
- Exercise lost Start replies where the simulator applied Start and where it never received Start. Verify each invocation executes at most once.
- Stop during a hub wait, after upload, and during a running container. Verify no later step or binding is applied, duplicate Stop is safe, and a stale Stop cannot affect a newer run or invocation.
- Drop contact during a possibly running invocation. Verify bounded cleanup and an unknown robot state even after the hub reaches a terminal state.
- Reload the browser during a run and recover its state and recent events. Verify the browser can see terminal events even when the run finishes between polls.

## Deferred hardware work

nRF24L01+ framing, automatic reconnect and restart behavior, sensor operations and named result production, motor state at container boundaries, and a Pico-local communication-loss watchdog remain open.

M3.3 adds the `shutdown` operation at execution ID zero. It cancels the
retained container and clears all actuator outputs and stored motor speeds.
A terminal success response confirms the Pico processed shutdown. The hub
uses this operation before publishing completion or successful cancellation.

M3.4 adds `estop` and `reset` at execution ID zero. System replies include
`safety_latch`. E-stop returns `ESTOP_ACTIVE` and inhibits uploads and Start.
Reset clears the latch after successful output shutdown. HTTP clients use
`POST /api/execution/estop` and `POST /api/execution/reset` and observe
confirmation through the current run snapshot.

M3.5 adds `heartbeat` at execution ID zero. System replies include
`retained_execution_id` so the Zero can resume allocation above the Pico's
retained container ID after a hub restart. The heartbeat is independent of
any run. The Pico requires a recent heartbeat before clearing a safety latch.
