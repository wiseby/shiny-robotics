"""MicroPython entry point for the original Raspberry Pi Pico."""

import time

from machine import PWM, UART, Pin

from motors import Motor
from pin_config import load_pin_config
from pico_link import PicoLink
from robot_runtime import Pico

UART_BAUD = 115200
PWM_HZ = 1000
COMMUNICATION_TIMEOUT_MS = 1000


def motor_pwm(gpio):
    output = PWM(Pin(gpio, Pin.OUT, value=0))
    output.duty_u16(0)
    output.freq(PWM_HZ)
    return output


def run():
    (uart_id, tx, rx), motor_pins = load_pin_config()
    motors = {}
    pico = Pico(motors, time, watchdog_ms=COMMUNICATION_TIMEOUT_MS)
    try:
        uart = UART(uart_id, baudrate=UART_BAUD, tx=Pin(tx), rx=Pin(rx),
                    rxbuf=2048, txbuf=2048, timeout=0, timeout_char=0)
        for motor_id, (forward, backward) in enumerate(motor_pins):
            motors[motor_id] = Motor(motor_pwm(forward), motor_pwm(backward))
        link = PicoLink(pico)
        pending = None
        reply = None
        offset = 0
        while True:
            pico.check_watchdog()
            if pending is None:
                available = uart.any()
                if available:
                    chunk = uart.read(256)
                    if chunk:
                        pending = link.feed(chunk)
            if pending is not None:
                # Keep the generator alive until all replies for this chunk are sent.
                if reply is None:
                    reply = next(pending, None)
                if reply is None:
                    pending = None
                else:
                    offset += uart.write(reply[offset:]) or 0
                    if offset == len(reply):
                        reply = None
                        offset = 0
            pico.advance()
            time.sleep_ms(1)
    finally:
        pico.stop_outputs()


if __name__ == "__main__":
    run()
