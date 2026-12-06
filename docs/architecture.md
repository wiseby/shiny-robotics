# Shiny Robotics architecture v1

Each robot has a dedicated Raspberry Pi Zero paired with one Raspberry Pi Pico. The Zero hosts the Blockly web application and runs the high-level program. The Pico executes self-contained robot programs and controls local hardware. Each Zero–Pico pair runs independently.

## Responsibilities

| Component | Responsibility |
| --- | --- |
| Browser | Edit and restore the Blockly workspace, generate the hub program, and provide run, stop and status controls through the Zero. |
| Zero web server and program manager | Serve the editor, accept and validate hub programs, enforce a single active run, and expose run status and results. |
| Zero execution worker | Run hub operations sequentially on a background thread, own run variables and cancellation state, and manage its paired Pico's program lifecycle and connection. |
| Pico | Validate and execute each robot program, schedule local tasks and branches, and control motors and other hardware through local drivers. |

The web server remains responsive while the worker runs. The browser communicates with the Zero, and execution continues if the browser disconnects or closes. The Zero is authoritative for the overall run. The Pico is authoritative for local execution and hardware state.

## Program representations

| Representation | Role |
| --- | --- |
| Blockly workspace data | Stores blocks, connections and layout for editing. |
| [Hub Program JSON v1](hub-program-format-v1.md) | Describes the complete behavior, including variables, conditions, loops, waits and explicit inline robot containers. The Zero interprets it. |
| [Robot Program JSON v1](program-format-v1.md) | Describes one self-contained local execution. The Pico receives a validated program with concrete values. |

An inline container is an explicit execution boundary selected by the program author. The Zero reaches it in sequence, resolves its inputs from the current run, validates the resulting robot program and uploads it. The Pico validates the program and holds it in RAM. Starting the accepted program is a separate action from uploading it. The Zero waits for the invocation to finish and processes any explicit result bindings before it advances. Hub waits and branch decisions run on the Zero between container invocations.

Within an invocation, the Pico retains the robot format's cooperative concurrency, sequential task steps, fork-and-join parallel branches and non-blocking waits. Motor operations and global robot runtime error handling follow the robot specification. The hub's sequential execution applies to container invocations and other hub operations.

## Failure and cancellation

A runtime error aborts the entire hub run, including errors inside nested steps and failures reported by the Pico. The worker stops advancing the program, requests cancellation of any active robot invocation and makes a best-effort attempt to bring the robot to a safe state. An explicit stop is an external control action. The worker handles it cooperatively, including during waits, loops and robot communication. Communication waits must be bounded so a stalled connection cannot block cancellation indefinitely.

Loss of the Zero–Pico link leaves the robot's actual state uncertain. A stop request or a terminal hub status alone does not establish that the robot has physically stopped.

## Open decisions

- **Sensor and result extension.** The hub format defines how successful named results bind to variables. Sensor operations and how the Pico produces named results require a separate robot-side specification.
- **Motor state at container boundaries.** The policy for motor output and configured speed across successful container completion and subsequent starts is open. Robot v1 already defines individual motor commands and best-effort shutdown on runtime error. Programs that need a motor to stop on successful completion should issue an explicit `motor.stop`.
- **Communication-loss watchdog.** The Pico needs a local watchdog policy. Link-loss detection, timing and the local response remain open.
- **Physical transport.** The planned direction is USB serial/UART for development and nRF24L01+ radio for wireless use. Physical reconnect and radio framing remain open.

The [v1 communication protocol](communication-protocol-v1.md) defines the approved browser API and simulated Pico exchanges for the first implementation milestone.
