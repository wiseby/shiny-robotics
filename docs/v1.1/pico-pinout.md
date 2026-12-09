# v1.1 Pico pin configuration

Each Pico can load its wiring from `/pins.json` at boot. The optional
`uart` field selects a UART controller and its TX and RX GPIOs. The optional
`motors` field replaces the list of forward and reverse GPIO pairs. Each
pair's list index defines its logical motor ID. Missing fields use the
firmware defaults, and an empty motor list supports a UART-only robot.

The firmware validates the complete mapping before opening UART or
configuring motor outputs. It rejects invalid UART assignments, reused GPIOs,
unexposed GPIOs, and motor inputs that share a PWM channel. The existing M3
startup path uses the configured wiring and runs the communication watchdog
on the selected UART.

The wiring implementation from the original pinout branch is already on
`main` through the UART integration. This review adds regression coverage
and records the acceptance checks. See the [firmware configuration and deployment guide](../../firmware/README.md#per-robot-overrides).

## Acceptance checks

- Boot without `pins.json` and check that UART and motor pins use the defaults.
- Override only UART or only motor pins and check that the other field keeps
  its default. Check full overrides and the empty motor list.
- Check that malformed JSON, unknown fields, invalid UART pins, duplicate GPIO
  assignments and shared PWM channels are rejected.
- On the target robot, apply the alternate wiring and matching `pins.json`.
  Reboot, verify a hub heartbeat on the configured UART, and exercise each
  configured motor. Check that the selected motor responds and stops on
  completion. Restore the original wiring and configuration after the check.

The physical bench test passed with motor 0 forward moved from GP14
(physical pin 19) to GP13 (physical pin 17), as mapped in the
[example pinout](../../firmware/pins.example.md).
