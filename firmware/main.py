"""MicroPython entry point for the original Raspberry Pi Pico."""

import time

from machine import PWM, UART, Pin

from motors import Motor
from pico_link import PicoLink
from robot_runtime import Pico

UART_BAUD = 115200
PWM_HZ = 1000
# Example wiring. Match these GPIO numbers to the robot's actual driver inputs.
MOTOR_PINS = {0: (2, 3), 1: (4, 5)}


def motor_pwm(gpio):
    output = PWM(Pin(gpio, Pin.OUT, value=0))
    output.duty_u16(0)
    output.freq(PWM_HZ)
    return output


def run():
    motors = {}
    pico = Pico(motors, time)
    try:
        for motor_id, (forward, backward) in MOTOR_PINS.items():
            motors[motor_id] = Motor(motor_pwm(forward), motor_pwm(backward))
        uart = UART(0, baudrate=UART_BAUD, tx=Pin(0), rx=Pin(1),
                    rxbuf=2048, txbuf=2048, timeout=0, timeout_char=0)
        link = PicoLink(pico)
        pending = None
        reply = None
        offset = 0
        while True:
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
