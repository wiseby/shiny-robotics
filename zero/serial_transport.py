"""UART transport for the Zero's single interpreter worker."""

import time

import serial


class SerialPico:
    def __init__(self, device):
        self.port = serial.Serial(
            port=device, baudrate=115200, bytesize=serial.EIGHTBITS,
            parity=serial.PARITY_NONE, stopbits=serial.STOPBITS_ONE,
            xonxoff=False, rtscts=False, dsrdtr=False, exclusive=True,
        )
        self.received = bytearray()
        self.write_interrupted = False

    def close(self):
        self.port.close()

    def exchange(self, line, timeout):
        """Send one request and yield complete replies within a shared deadline."""
        deadline = time.monotonic() + timeout
        if timeout <= 0:
            raise TimeoutError("Serial exchange timed out")
        # End a potentially truncated request before sending the next one.
        outgoing = b"\n" + line if self.write_interrupted else line
        self.write_interrupted = True
        self.port.write_timeout = timeout
        if self.port.write(outgoing) != len(outgoing):
            raise TimeoutError("Incomplete serial write")
        self.write_interrupted = False

        while (remaining := deadline - time.monotonic()) > 0:
            end = self.received.find(b"\n") + 1
            if end:
                reply = bytes(self.received[:end])
                del self.received[:end]
                yield reply
                continue
            self.port.timeout = remaining
            chunk = self.port.read(min(self.port.in_waiting or 1, 4096))
            self.received.extend(chunk)
            if len(self.received) > 256 * 1024:
                self.received.clear()
                raise ValueError("Serial response exceeds 256 KiB")
        raise TimeoutError("Serial exchange timed out")
