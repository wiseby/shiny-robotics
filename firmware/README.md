# Pico firmware v1.1

The original Raspberry Pi Pico runs this firmware on MicroPython. It implements the [Robot Program JSON v1](../docs/program-format-v1.md) motor, wait and parallel operations and the [v1 JSON Lines protocol](../docs/communication-protocol-v1.md#zero-to-simulated-pico). Upload validates and retains one program in RAM. Start puts its tasks on a round-robin queue. Waits suspend individual contexts, and a task resumes after all of its parallel branches finish. The main loop processes serial input and advances the queue independently of Status requests.

## Wiring and deployment

### Default pinout for the original Pico (RP2040)

| Use | Pico GPIO by signal | Physical header pins | Status |
| --- | --- | --- | --- |
| Zero link, UART0 | TX GP0, RX GP1 | 1, 2 | Active |
| Motor 0 | Forward GP14, reverse GP15 | 19, 20 | Active |
| Motor 1 | Forward GP4, reverse GP5 | 6, 7 | Active |
| Sensor bus, I²C1 | SDA GP2, SCL GP3 | 4, 5 | Reserved |
| Quadrature encoders | A/B GP6/GP7 and GP10/GP11 | 9/10 and 14/15 | Reserved |
| Auxiliary serial, UART1 | TX GP8, RX GP9 | 11, 12 | Reserved |
| General expansion or second sensor bus, I²C0 | SDA GP12, SCL GP13 when used for I²C | 16, 17 | Reserved |
| Radio or shared SPI0 | MISO GP16, CSN GP17, SCK GP18, MOSI GP19 | 21, 22, 24, 25 | Reserved |
| nRF24L01+ control | CE GP20, optional IRQ GP21 | 26, 27 | Reserved |
| Servo PWM or general-purpose I/O | GP22 | 29 | Reserved |
| Analog inputs | ADC0 GP26, ADC1 GP27, ADC2 GP28 | 31, 32, 34 | Reserved |

This layout follows the current bench wiring and groups SPI0 on one side of the Pico. Either I²C bus can host multiple sensors with distinct addresses. Use pull-ups to 3.3 V and check which ones are already fitted to the sensor boards. SPI devices can share MISO, MOSI and SCK with a separate chip select per device, subject to bus and device compatibility. The adjacent encoder pairs also leave open the option of using PIO.

Motor 0 uses PWM slice 7 and motor 1 uses slice 2. GP22 uses slice 3, so a servo there can set its own frequency. GP20/GP21 mirror the motor 1 PWM channels on GP4/GP5. They can still be used as ordinary GPIO for the radio. Keep GP26–GP28 available for analog signals where possible. See the [official Pico pinout](https://pip-assets.raspberrypi.com/categories/610-raspberry-pi-pico/documents/RP-008309-DS-1-Pico-R3-A4-Pinout.pdf) and the [MicroPython RP2 PWM reference](https://docs.micropython.org/en/v1.28.0/rp2/quickref.html#pwm-pulse-width-modulation).

UART0 uses 115200 baud, 8N1. Cross TX and RX to the Zero or a 3.3 V USB-to-UART adapter and connect the grounds. The USB port is available for MicroPython deployment and the REPL.

Each motor pair drives the logic inputs of a two-input H-bridge that accepts PWM and stops with both inputs low. Use 3.3 V-compatible signals, power the motors through the driver and connect the driver logic ground to Pico ground. Driver boards with separate direction and enable inputs, or servo or stepper interfaces, require firmware driver support for their signaling.

### Per-robot overrides

Put a `pins.json` in the root of the Pico filesystem and reboot to apply it. The optional `uart` field is `[controller, TX GPIO, RX GPIO]`. The optional `motors` field replaces the whole list of `[forward GPIO, reverse GPIO]` pairs, in logical motor ID order starting at 0. Use an empty list for a UART-only build. Omitted fields use the defaults from [pin_config.py](pin_config.py). Example for a one-motor robot that uses UART1:

```json
{
  "uart": [1, 8, 9],
  "motors": [[14, 15]]
}
```

For the earlier motor 0 wiring on GP2/GP3, use `{"motors": [[2, 3], [4, 5]]}` and choose another I²C pair if adding sensors. The firmware rejects invalid UART pin selections, duplicate GPIO assignments and motor inputs sharing a PWM channel before initializing the hardware. The reserved expansion assignments are wiring suggestions and are available for custom configurations until used by an attached peripheral.

### Deploy over USB

The [alternate-pin example](pins.example.json) moves motor 0 forward from
GP14 (physical pin 19) to GP13 (physical pin 17). See the
[English and Swedish pinout table](pins.example.md) for all test connections.
With the test wiring in
place, copy it with
`mpremote connect /dev/ttyACM0 fs cp firmware/pins.example.json :/pins.json`
and reset the Pico.

From the repository root, with the Pico connected over USB and running MicroPython:

```sh
mpremote connect /dev/ttyACM0 fs cp firmware/robot_program.py firmware/robot_runtime.py firmware/pico_link.py firmware/motors.py firmware/pin_config.py firmware/main.py :
mpremote connect /dev/ttyACM0 reset
```

To apply a local override, run `mpremote connect /dev/ttyACM0 fs cp pins.json :pins.json` before resetting. To restore the defaults, remove `:pins.json` with `mpremote connect /dev/ttyACM0 fs rm :pins.json` and reset.

For M3 testing, connect the matching Zero service over UART. The Pico
watchdog requires a heartbeat stream, and the Zero sends it automatically.
A Pico that boots without heartbeats can latch a communication fault. Once
the Zero reports a verified connection, use Reset in the Blockly execution
panel before starting a program.


## Session behavior

- Requests accept LF or CRLF and up to 8192 bytes before LF. Oversized lines are discarded through the next LF. Keep one request outstanding and reuse its IDs on retry.
- Motor speed and direction can persist between containers in one hub run.
  The hub sends robot-wide shutdown at run termination and waits for
  acknowledgment. Shutdown clears all outputs and stored speeds.
- The Pico monitors heartbeats independently of its task queue. A missed
  communication deadline stops outputs and latches a fault until Reset.
- Execution IDs increase during a paired session. The hub reads the retained
  Pico ID on startup and shuts down work left by a previous hub process.
  See [Zero setup](../zero/README.md#connect-a-physical-pico).

Run the host-side checks with `python -m unittest discover -s firmware`. They exercise the protocol, task queue and PWM command logic with a fake clock and outputs.

## Legacy v1 Minicom examples

Open `minicom -D /dev/ttyUSB0 -b 115200` with 8N1 and both flow-control settings off. Paste **one JSON line at a time**, then send LF with **Ctrl+J** if the paste did not include a newline. **Ctrl+A**, then **E**, toggles local echo. Wait for each reply before sending the next line.

The IDs below assume a freshly restarted Pico. If you've already run a program since reboot, pick a higher execution ID for each new upload and use it in the associated requests. Keep both IDs and the payload identical when retrying a request. For motor tests, secure the robot with its wheels clear, connect the motor through its driver, and check the default pinout or the Pico's `pins.json` if present.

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
