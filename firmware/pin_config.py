"""Default Pico wiring and optional per-robot JSON overrides."""

import errno
import json

DEFAULT_UART = (0, 0, 1)
DEFAULT_MOTORS = ((14, 15), (4, 5))

# RP2040 UART TX choices exposed on the Pico header. RX is TX + 1
# for each mux choice, and can come from a different pair on the same UART.
UART_TX_PINS = ((0, 12, 16, 28), (4, 8, 20))
UART_RX_PINS = ((1, 13, 17), (5, 9, 21))


def load_pin_config(path="/pins.json"):
    try:
        config_file = open(path)
    except OSError as error:
        if error.args[0] != errno.ENOENT:
            raise
        return DEFAULT_UART, DEFAULT_MOTORS

    with config_file:
        config = json.load(config_file)
    if not isinstance(config, dict) or set(config) - {"uart", "motors"}:
        raise ValueError("pins.json must be an object with optional uart and motors keys")

    uart = config.get("uart", DEFAULT_UART)
    if (not isinstance(uart, (list, tuple)) or len(uart) != 3
            or any(type(value) is not int for value in uart)):
        raise ValueError("uart must contain controller, TX GPIO and RX GPIO")
    controller, tx, rx = uart
    if (controller not in (0, 1) or tx not in UART_TX_PINS[controller]
            or rx not in UART_RX_PINS[controller]):
        raise ValueError("uart TX and RX must match the RP2040 UART controller")

    motors = config.get("motors", DEFAULT_MOTORS)
    if not isinstance(motors, (list, tuple)):
        raise ValueError("motors must be a list of forward/reverse GPIO pairs")
    used_gpio = {tx, rx}
    pwm_channels = set()
    for motor_id, pair in enumerate(motors):
        if not isinstance(pair, (list, tuple)) or len(pair) != 2:
            raise ValueError("motor %d needs two GPIOs" % motor_id)
        for gpio in pair:
            if type(gpio) is not int or not (0 <= gpio <= 22 or 26 <= gpio <= 28):
                raise ValueError("motor %d must use exposed Pico GPIOs" % motor_id)
            if gpio in used_gpio:
                raise ValueError("GP%d is assigned more than once" % gpio)
            channel = gpio % 16
            if channel in pwm_channels:
                raise ValueError("GP%d shares a PWM channel with another motor input" % gpio)
            used_gpio.add(gpio)
            pwm_channels.add(channel)
    return uart, motors
