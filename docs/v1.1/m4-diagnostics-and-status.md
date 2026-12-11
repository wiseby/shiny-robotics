# v1.1 M4 — Diagnostics and Status

This milestone makes it easier to
tell what the robot is doing, what happened during a run, and whether the
displayed status is current. It builds on the
[v1.1 roadmap discussion](https://chatgpt.com/c/6b165c29-c7d0-83ed-bbe0-8398b93a4569)
and [M3 execution control](m3-execution-control.md).

## M3 baseline

The execution panel already polls `GET /api/runs/current` for the hub lifecycle,
verified Pico link, current or most recent run, elapsed time, robot execution
and errors. It reconciles status after reload and reconnect. The hub retains up
to 100 events for the current or most recent run. The browser terminal already
has timestamps, filtering, local Clear, follow-tail scrolling and a 1,000-row cap.
It can display a run failure twice because the run event and structured error
arrive through separate rendering paths. Connection changes are visible in
status but have no shared event history across runs.

## Proposed scope and design

### M4.1 — Hub diagnostic events

- Add a bounded, in-memory diagnostic history to the existing hub status
  snapshot. Use a hub-instance ID and monotonic event sequence so the browser
  can identify repeats, retention gaps and hub restarts. Keep the existing run
  snapshot and API fields compatible.
- Record run lifecycle, Pico link transitions, and Stop, E-stop and Reset
  outcomes, including relevant robot acknowledgments and failures. Record
  link changes while idle as well as during runs. Log transitions once and
  suppress routine successful heartbeats, unchanged polls and raw UART traffic.
- Include a UTC timestamp, severity and event code. Include run ID, robot
  execution ID, hub or robot step path and diagnostic details when available.
  Use info for routine events, warning for degraded states or safety actions,
  and error for failed outcomes. Show the terminal fault once with its full
  context. Preserve distinct failures that occur on separate attempts.
- Start with the existing 100-event hub retention limit for the shared feed.
  Record feed changes under the existing service lock. Reuse polling and the
  existing execution and transport paths.

### M4.2 — Robot status

- Give the execution panel distinct indicators for browser-to-hub connection,
  hub-to-Pico connection and execution state. Show the safety latch, elapsed
  time, current robot execution and latest relevant error when available.
- When the browser loses the hub, label retained run data as last known and
  show Pico reachability as unknown. Restore live indicators from a fresh
  snapshot. Report unavailable robot fields as unknown. Report a task count or
  motor speed only if the existing status data supplies a confirmed value.
- Keep M3 control availability and E-stop priority, including in Focus Mode.
  Display successful recovery and any latch still requiring Reset independently.

### M4.3 — Message terminal

- Use the shared feed for hub events and append local browser connection
  transitions. Reconcile repeated snapshots by event identity. Show a short
  notice when a reconnect misses events beyond the retention window.
- Keep timestamped rows, the browser row cap and filters for All, Info, Warning
  and Error. Translate labels and known event summaries into English and
  Swedish. Keep technical codes and step paths available in both languages.
- Follow new visible messages when the user is at the bottom. Preserve their
  reading position when they scroll up. Clear affects only the current tab and
  keeps its cursor so polling does not restore cleared rows. Reload starts a
  fresh view of the retained hub history.

Persistent log storage, command input, new Pico telemetry and transport or
program format changes are outside M4.

## M4.1 implementation

The existing status and successful control responses include
`diagnostics.hub_instance_id` and `diagnostics.events`. Event identity is the
instance ID plus `seq`. Events arrive in ascending sequence order, starting at
1 for each hub instance. The hub retains the latest 100. A client with a prior
cursor can detect a retention gap if the first available sequence exceeds
that cursor by more than one.

Each event carries `timestamp`, `severity`, `code` and `message`. Context
fields are `run_id`, `robot_execution_id`, `step_path`, `robot_step_path`,
`error_code` and `details`. Unavailable fields are null. The shared feed records
container start after a Pico response establishes that it started, including
recovery from a lost Start reply. The existing per-run events retain their
M3 semantics.

M4.1 exposes the feed to API clients. Rendering the shared events in the
message terminal and reconciling its cursor are planned for M4.3.

## M4.2 implementation

The execution panel shows the browser's Hub connection and the Hub's verified
Pico connection separately. Losing the Hub marks the retained run state,
elapsed time and robot execution as last known and shows the Pico link as
unknown. A fresh snapshot clears the notice. Replies started before a browser
connection transition cannot replace that retained view.

Pico link loss while the Hub remains reachable leaves the Hub run state
current and shows the robot execution state as unknown. A retained Pico
latch is marked last known until the link is verified again. The panel shows
the safety latch, the Reset requirement and the latest relevant error
separately. A verified connection can coexist with a latch that still
requires Reset. The panel uses the existing M3 status data and control rules.

Workspace tests exercise live and last-known status, a delayed status reply,
Pico link loss and recovery, English and Swedish labels, and E-stop priority
while a status request is outstanding in Focus Mode.

## M4.3 implementation

The terminal reads the shared `diagnostics` feed from the current status
snapshot and from successful control responses. It uses the hub instance and
sequence to skip repeated events. Within an instance, a jump after a known
sequence shows a history gap. A new instance shows a restart notice and starts
tracking the new sequence. The terminal records this tab's Hub connection
changes and request failures that only the tab can observe.

The list keeps up to 1,000 timestamped rows and filters by All, Info, Warning
or Error. It follows visible arrivals when scrolled to the bottom. Known
summaries and severity labels are available in English and Swedish. Details
preserve the original Hub message, identifiers, paths and structured
diagnostic data. Clear removes the current tab's rows while retaining its feed
cursor. Reload starts a new view of the Hub's retained history.

## Acceptance checks

| Scenario | Expected result |
| --- | --- |
| Start the simulated Hub and open two tabs | Both show the same verified Pico and execution status. Initial link verification appears once. Repeated polls and healthy heartbeats produce no duplicates. |
| Complete one robot run and stop a second | Both tabs see ordered, timestamped run and robot outcomes, with the corresponding run IDs. Completion and cancellation appear after confirmed actuator shutdown. Elapsed time freezes at termination. |
| Inject a robot failure and attempt a failed control request | Show one entry per failure, with the available code and paths. A later independent repeat of the same error still appears. The execution panel shows the applicable error. |
| Drop the Pico link while idle, then interrupt it during a run | The hub remains reachable. Each link transition appears once. The interrupted run reports its fault, reconnect restores verified Pico status, and the M3 latch still requires Reset. Reset never resumes the run. |
| Drop browser access to the hub during an active run | The tab reports a lost hub connection and unknown Pico status. Retained run details are marked last known. After reconnect, the tab shows the current run snapshot and fills in retained events without duplicates. |
| Clear the terminal in one of two tabs, then poll and produce another event | Cleared rows stay gone in that tab and remain visible in the other. The new event appears in both. |
| Disconnect a tab long enough to exceed retention, then restart the hub | A gap notice marks unavailable history on reconnect. After restart, the new hub's first events appear even when their sequence numbers reuse old values. Both hub and browser histories stay within their bounds. |
| Filter messages, scroll up, and switch between English and Swedish | Filters show only the selected severity. Visible arrivals follow the tail only when already at the bottom. Labels and known summaries translate while technical details remain available. |
| Trigger E-stop in Focus Mode while status polling is in flight | E-stop remains accessible and takes priority. The confirmed safety outcome is visible when returning to the execution panel and terminal. |

Automate the feed, retention and lifecycle cases in `zero/test_v1.py` and the
polling, filtering, clear and status cases in `hub/test/workspace-ui.test.mjs`.
Run the Zero and Hub test suites and the Hub production build. Exercise the
table against the simulated Pico, then repeat run completion, link loss and
E-stop/Reset with the Zero and Pico connected over UART to confirm the displayed
state follows the hardware outcome.
