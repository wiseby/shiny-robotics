"""Incremental, bounded JSON Lines framing for a binary serial stream."""

import json

from robot_program import ProtocolError

MAX_LINE_BYTES = 8192


class PicoLink:
    def __init__(self, pico, max_line_bytes=MAX_LINE_BYTES):
        self.pico = pico
        self.buffer = bytearray()
        self.discarding = False
        self.max_line_bytes = max_line_bytes

    def exchange(self, line):
        try:
            request = json.loads(line.decode("utf-8"))
        except (ValueError, RuntimeError):
            return None
        if not isinstance(request, dict):
            return None
        request_id = request.get("request_id")
        execution_id = request.get("execution_id")
        if not isinstance(request_id, str) or not request_id or type(execution_id) is not int:
            return None

        response = {"version": 1, "request_id": request_id, "execution_id": execution_id}
        if isinstance(request.get("run_id"), str):
            response["run_id"] = request["run_id"]
        try:
            self.pico.handle(request)
        except ProtocolError as exc:
            response.update({"ok": False, "error": exc.detail})
        else:
            state = "cancelled" if execution_id == 0 else self.pico.state
            response.update({
                "ok": True, "state": state, "error": self.pico.error if execution_id != 0 else None,
                "results": {} if state == "completed" else None,
            })
        if execution_id == 0:
            response["safety_latch"] = self.pico.safety_latch
            response["retained_execution_id"] = self.pico.execution_id
            response["retained_state"] = self.pico.state
        return (json.dumps(response) + "\n").encode("utf-8")

    def feed(self, chunk):
        for byte in chunk:
            if byte == 10:
                if not self.discarding:
                    line = bytes(self.buffer)
                    self.buffer = bytearray()
                    response = self.exchange(line)
                    if response is not None:
                        yield response
                self.discarding = False
            elif not self.discarding:
                if len(self.buffer) == self.max_line_bytes:
                    self.buffer = bytearray()
                    self.discarding = True
                else:
                    self.buffer.append(byte)
