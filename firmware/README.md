# Pico firmware v1

The original Raspberry Pi Pico runs this firmware on MicroPython. It implements the [Robot Program JSON v1](../docs/program-format-v1.md) motor, wait and parallel operations and the [v1 JSON Lines protocol](../docs/communication-protocol-v1.md#zero-to-simulated-pico). Upload validates and retains one program in RAM. Start puts its tasks on a round-robin queue. Waits suspend individual contexts, and a task resumes after all of its parallel branches finish. The main loop processes serial input and advances the queue independently of Status requests.

## Wiring and deployment

UART0 uses 115200 baud, 8N1, with Pico GP0 as TX and GP1 as RX. Cross TX and RX to the Zero or a 3.3 V USB-to-UART adapter and connect the grounds. The Pico's USB port remains available for MicroPython deployment and the REPL.

The example `MOTOR_PINS` in `main.py` maps logical motor 0 to GP2/GP3 and motor 1 to GP4/GP5. Set the map to match the actual driver before connecting motor power. Each pair drives the forward and reverse inputs of a two-input H-bridge that supports PWM and stops when both inputs are low. Connect the GPIOs to the driver logic inputs and power the motors through the driver.

From the repository root, with the Pico connected over USB and running MicroPython:

```sh
mpremote connect /dev/ttyACM0 fs cp firmware/robot_program.py firmware/robot_runtime.py firmware/pico_link.py firmware/motors.py firmware/main.py :
mpremote connect /dev/ttyACM0 reset
```

Upload a small program and check for `ready`, then send Start and poll Status for `completed`. For a motor test, use set speed, forward, a short wait and an explicit motor stop. Send Stop during the wait to test cancellation.

## Session behavior

- Requests accept LF or CRLF and up to 8192 bytes before LF. Oversized lines are discarded through the next LF. Keep one request outstanding and reuse its IDs on retry.
- A successful completion preserves motor output and configured speed across invocations, matching the simulator. Include `motor.stop` in the program when output should stop on completion. Cancellation and runtime failure attempt to stop every output. Configured speeds start at zero on boot.
- Execution IDs increase during a paired session. Reset both endpoints together to begin a fresh ID sequence. The current FastAPI implementation uses its in-process simulator. A host serial bridge is needed to connect it to this UART endpoint.
- Physical reconnect, a link-loss watchdog, radio framing and sensor results remain open under the [architecture](../docs/architecture.md#open-decisions).

Run the host-side checks with `python -m unittest discover -s firmware`. They exercise the protocol, task queue and PWM command logic with a fake clock and outputs.

## Paste-ready Minicom tests

Open `minicom -D /dev/ttyUSB0 -b 115200` with 8N1 and both flow-control settings off. Paste **one JSON line at a time**, then send LF with **Ctrl+J** if the paste did not include a newline. **Ctrl+A**, then **E**, toggles local echo. Wait for each reply before sending the next line.

The IDs below assume a freshly restarted Pico. If you've already run a program since reboot, pick a higher execution ID for each new upload and use it in the associated requests. Keep both IDs and the payload identical when retrying a request. For motor tests, secure the robot with its wheels clear, connect the motor through its driver, and check the active `MOTOR_PINS` mapping in `main.py`.

### 1. Wait, status, and safe retries

Upload a two-second wait. Try Status before and after Start. Paste the Start line again after completion to verify it returns `completed` without restarting the task. Repeating the Upload line also returns the retained state.

```jsonl
{"version":1,"request_id":"wait-upload","execution_id":1,"op":"upload","program":{"format":"shiny-robotics","version":1,"program_id":"wait-and-retry","tasks":[{"id":"main","steps":[{"op":"wait","duration_ms":2000}]}]}}
{"version":1,"request_id":"wait-status","execution_id":1,"op":"status"}
{"version":1,"request_id":"wait-start","execution_id":1,"op":"start"}
```

Upload and the first Status return `ready`. Start returns `running`. Send Status again after two seconds for `completed` and `"results":{}`.

### 2. Motor direction, speed changes, and Stop

Motor 0 runs forward at 30%, changes to 55% while moving, stops, then runs backward at the retained 55%. Setting speed to zero stops it again. The last step explicitly leaves it stopped. Wait about three seconds before checking Status.

```jsonl
{"version":1,"request_id":"motor-upload","execution_id":2,"op":"upload","program":{"format":"shiny-robotics","version":1,"program_id":"motor-controls","tasks":[{"id":"main","steps":[{"op":"motor.set_speed","motor":0,"speed":30},{"op":"motor.forward","motor":0},{"op":"wait","duration_ms":500},{"op":"motor.set_speed","motor":0,"speed":55},{"op":"wait","duration_ms":500},{"op":"motor.stop","motor":0},{"op":"wait","duration_ms":500},{"op":"motor.backward","motor":0},{"op":"wait","duration_ms":500},{"op":"motor.set_speed","motor":0,"speed":0},{"op":"motor.stop","motor":0}]}]}}
{"version":1,"request_id":"motor-start","execution_id":2,"op":"start"}
{"version":1,"request_id":"motor-status","execution_id":2,"op":"status"}
```

### 3. Concurrent tasks and parallel join

Only motor 0 is needed. It should spin forward for about half a second, pause until the other branch finishes its two-second wait, then briefly spin backward and stop. An independent six-second task keeps Status at `running` after the motor has stopped. Status should report `completed` after six seconds.

```jsonl
{"version":1,"request_id":"parallel-upload","execution_id":3,"op":"upload","program":{"format":"shiny-robotics","version":1,"program_id":"parallel-join","tasks":[{"id":"drive","steps":[{"op":"motor.set_speed","motor":0,"speed":35},{"op":"parallel","branches":[{"steps":[{"op":"motor.forward","motor":0},{"op":"wait","duration_ms":500},{"op":"motor.stop","motor":0}]},{"steps":[{"op":"wait","duration_ms":2000}]}]},{"op":"motor.backward","motor":0},{"op":"wait","duration_ms":500},{"op":"motor.stop","motor":0}]},{"id":"independent","steps":[{"op":"wait","duration_ms":6000}]}]}}
{"version":1,"request_id":"parallel-start","execution_id":3,"op":"start"}
{"version":1,"request_id":"parallel-status","execution_id":3,"op":"status"}
```

### 4. Cancel a running invocation and reject stale commands

This test uses no motor motion. Send Stop within the 30-second wait. Expect `cancelled` from Stop, repeated Stop, and Status. Then send the final line, which targets the previous execution and should return `UNKNOWN_EXECUTION`.

```jsonl
{"version":1,"request_id":"cancel-upload","execution_id":4,"op":"upload","program":{"format":"shiny-robotics","version":1,"program_id":"cancel-wait","tasks":[{"id":"main","steps":[{"op":"wait","duration_ms":30000}]}]}}
{"version":1,"request_id":"cancel-start","execution_id":4,"op":"start"}
{"version":1,"request_id":"cancel-stop","execution_id":4,"op":"stop"}
{"version":1,"request_id":"cancel-status","execution_id":4,"op":"status"}
{"version":1,"request_id":"cancel-stale","execution_id":3,"op":"stop"}
```

To test cancellation before any instructions run, repeat with a fresh execution ID and send Stop right after Upload, skipping Start. If you send Start afterward, it should still return `cancelled`.

### 5. Reject invalid requests without replacing the retained invocation

The first line uses an invalid speed. Expect `INVALID_PROGRAM` and `/tasks/0/steps/0/speed` in the error. The second line should confirm execution 4 still reports `cancelled`. The third line tries to replace the retained program using its existing ID and should return `EXECUTION_CONFLICT`. The last line should return `UNSUPPORTED_VERSION`.

```jsonl
{"version":1,"request_id":"bad-speed","execution_id":5,"op":"upload","program":{"format":"shiny-robotics","version":1,"program_id":"bad-speed","tasks":[{"id":"main","steps":[{"op":"motor.set_speed","motor":0,"speed":101}]}]}}
{"version":1,"request_id":"retained-status","execution_id":4,"op":"status"}
{"version":1,"request_id":"conflict","execution_id":4,"op":"upload","program":{"format":"shiny-robotics","version":1,"program_id":"different","tasks":[{"id":"main","steps":[]}]}}
{"version":2,"request_id":"bad-version","execution_id":4,"op":"status"}
```

For a simulated PWM failure and verification that the firmware attempts to stop every output, run the host suite. The Minicom examples use normal program and protocol commands.
