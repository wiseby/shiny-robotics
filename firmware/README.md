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
