# v1.1 M3 — Execution Control

The hub owns the execution lifecycle and admits one program at a time. The Pico
independently enforces actuator shutdown and safety latches. The browser sends
control requests and displays hub status. Closing or refreshing the browser
does not interrupt execution.

## Approved scope

- Run validates and executes a program snapshot with a unique run ID. Workspace
  edits affect future runs. Session IDs travel with applicable runtime messages
  and stay outside canonical program JSON.
- Stop cancels work and waits for confirmed actuator shutdown. Program
  completion and runtime errors also shut down all actuators.
- E-stop takes precedence over other controls and latches the safety state.
  Reset verifies recovery conditions and clears recoverable faults and latches
  without resuming a program.
- The hub and Pico supervise communication independently of the browser. The
  default heartbeat interval is 250 ms and the default watchdog timeout is
  1,000 ms. Both are system settings. Communication loss requires explicit reset.
- The Blockly panel uses the M1 layout and M2 translations. E-stop remains
  accessible in Focus Mode. The message terminal shows execution diagnostics.
- Pause, resume, stepping, and breakpoints are outside this milestone.

## M3.1 — Hub lifecycle

The run API exposes an authoritative `execution_state` alongside `pico_link`
and retained run details. Hub wait steps and robot container waits are both
`RUNNING`. The interpreter uses the lifecycle to admit and cancel work under
the same lock that protects published snapshots.

A run moves from `IDLE` or `COMPLETED` through `PREPARING` to `RUNNING`.
A stop during preparation or execution moves through `STOPPING` to `IDLE`
after interpreter cancellation. Successful execution moves to `COMPLETED`.
Interpreter failures move to `FAULT`. Request validation still occurs before
admission, and `FAULT` still allows legacy resubmission until Reset is
available. M3.3 adds shutdown confirmation to terminal transitions. The
`ESTOP` transition depends on the Pico safety work in M3.4.

### Acceptance checks

- The hub reports `IDLE` before the first run, `PREPARING` on acceptance, and
  `RUNNING` during an interpreter wait. A second run is rejected while active.
- Stop reports `STOPPING` immediately and returns to `IDLE` after interpreter
  cancellation. Successful runs report `COMPLETED`.
- A robot communication timeout reports `FAULT` and an unreachable Pico link.

## M3.2 — Execution sessions

The hub validates and interprets an owned copy of each submitted program.
Each run receives a fresh UUID, and interpreter variables are created per run.
The hub adds `run_id` to each container command and matches it alongside the
request and execution IDs in replies. The firmware and simulator bind a
container to its run at upload, reject mismatched IDs, and reject Start after
cancellation for tagged containers.

Deploy the updated firmware with the hub. The firmware accepts untagged v1
commands for untagged containers, while the updated hub requires tagged replies.
M3.5 synchronizes the hub's container sequence with the Pico's retained
execution ID on heartbeat, including after a hub restart.

### Acceptance checks

- Mutating a submitted program leaves the accepted snapshot intact. A new
  service instance allocates a different run ID.
- A response carrying another run's ID is ignored even when its request and
  container IDs match.
- Firmware rejects mismatched or untagged commands for a tagged container and
  rejects another Start after cancellation without energizing outputs.

## M3.3 — Cancellation and completion

Run termination sends a robot-wide shutdown. The hub waits for Pico
confirmation before reporting completion or successful cancellation. A
failed confirmation during normal completion or Stop enters `FAULT`. The
Pico cancels queued work and clears outputs and stored motor speeds.

## M3.4 — Emergency stop and reset

The hub immediately latches `ESTOP` and cancels interpreter work. The
interpreter worker prioritizes the Pico E-stop request over further program
commands. The Pico clears outputs and blocks upload and Start until Reset.
Reset requires a verified link and a successful Pico acknowledgment.

## M3.5 — Communication watchdog

The worker sends heartbeats during idle time, interpreter waits, loops, and
UART execution. The Pico checks its watchdog independently of its command
queue. Communication loss latches a fault and shuts down outputs. Upon
reconnection, Reset requires a recent heartbeat and a successful Pico
shutdown acknowledgment. The default heartbeat and timeout are 250 ms and
1,000 ms. Configure the hub with `SHINY_ROBOTICS_HEARTBEAT_MS` and
`SHINY_ROBOTICS_COMMUNICATION_TIMEOUT_MS`. Configure the physical Pico timeout
with `COMMUNICATION_TIMEOUT_MS` in its firmware entry point.

## M3.6 — Blockly controls

Run, Stop, and Reset availability follows the hub's lifecycle, verified
connection, and safety state. Emergency stop remains in the toolbar in all
workspace layouts, including Focus Mode. It sends its request immediately,
even while a status poll or another control request is in flight.

## M3.7 — Status synchronization

The browser retrieves the current hub snapshot on reload and reconnect.
Elapsed time is measured by the hub and freezes at termination. A lost
browser connection hides the Pico connection claim and disables controls
that require a current snapshot. Status and event labels use the selected
language. The message terminal retains diagnostic codes and details.

## M3.8 — Integration checks

Host-side checks cover motor shutdown on completion, normal cancellation,
E-stop and Reset, stale messages, heartbeat loss and recovery, retained Pico
work after hub restart, and reconnecting a browser to an active run.

### Physical acceptance

1. Deploy matching hub and Pico versions, start the Zero service on the UART
   device, and confirm the execution panel reports a verified connection.
   If a boot-time communication fault is shown, use Reset.
2. Run a low-speed motor program with a short wait and no explicit motor stop.
   Verify that the motor stops when the hub reports completion.
3. Run a longer wait. Use Stop and verify that the motor stops, the hub returns
   to Ready, and another run can start.
4. Trigger E-stop in Focus Mode. Verify that the motor stops and Run stays
   unavailable until Reset. Verify that Reset causes no movement.
5. Interrupt UART during a run. Verify local motor shutdown within the
   configured watchdog window. Reconnect and verify that explicit Reset is
   needed and that the interrupted run stays cancelled.
6. Reload the browser during a healthy run. Verify that execution continues
   and the panel recovers the same run and elapsed time.
