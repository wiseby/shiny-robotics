"""Host-side tests for the Pico protocol, scheduler and motor outputs."""

import json
import unittest

from motors import Motor
from pico_link import PicoLink
from robot_runtime import Pico


class Clock:
    period = 1 << 20

    def __init__(self):
        self.now = self.period - 10

    def ticks_ms(self):
        return self.now % self.period

    def ticks_add(self, ticks, delta):
        return (ticks + delta) % self.period

    def ticks_diff(self, a, b):
        half = self.period // 2
        return (a - b + half) % self.period - half


class Output:
    def __init__(self):
        self.duty = 0
        self.fail = False

    def duty_u16(self, duty):
        if self.fail:
            raise OSError("PWM failed")
        self.duty = duty


def drive(motor, direction="forward"):
    return [{"op": "motor.set_speed", "motor": motor, "speed": 50},
            {"op": "motor." + direction, "motor": motor}]


def wait(ms):
    return {"op": "wait", "duration_ms": ms}


class FirmwareTest(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.outputs = [[Output(), Output()], [Output(), Output()]]
        self.pico = Pico({i: Motor(*pair) for i, pair in enumerate(self.outputs)}, self.clock)
        self.link = PicoLink(self.pico)

    def send(self, op, execution_id=1, **fields):
        request = dict(version=1, request_id=op, execution_id=execution_id, op=op)
        request.update(fields)
        line = json.dumps(request).encode() + b"\r\n"
        self.assertEqual(list(self.link.feed(line[:10])), [])
        reply, = self.link.feed(line[10:])
        response = json.loads(reply)
        self.assertEqual(response["request_id"], request["request_id"])
        self.assertEqual(response["execution_id"], execution_id)
        return response

    def program(self, *sequences):
        return {"format": "shiny-robotics", "version": 1, "program_id": "test",
                "tasks": [{"id": str(i), "steps": steps} for i, steps in enumerate(sequences)]}

    def advance(self, count=20):
        for _ in range(count):
            self.pico.advance()

    def duties(self):
        return [[output.duty for output in pair] for pair in self.outputs]

    def test_concurrent_tasks_and_fork_join_across_tick_wrap(self):
        parallel = {"op": "parallel", "branches": [
            {"steps": drive(0) + [wait(30), {"op": "motor.stop", "motor": 0}]},
            {"steps": [wait(15)]},
        ]}
        program = self.program([parallel, {"op": "motor.stop", "motor": 1}], drive(1, "backward"))
        self.assertEqual(self.send("upload", program=program)["state"], "ready")
        self.assertEqual(self.duties(), [[0, 0], [0, 0]])
        self.send("start")
        self.advance()
        self.assertEqual(self.duties(), [[32767, 0], [0, 32767]])
        self.clock.now += 16
        self.advance()
        self.assertEqual(self.send("status")["state"], "running")
        self.assertEqual(self.duties(), [[32767, 0], [0, 32767]])
        self.clock.now += 14
        self.advance()
        self.assertEqual(self.send("status")["results"], {})
        self.assertEqual(self.duties(), [[0, 0], [0, 0]])

    def test_retries_conflicts_busy_and_stale_stop(self):
        program = self.program(drive(0) + [wait(100)])
        self.send("upload", program=program)
        self.send("start")
        self.advance()
        self.assertEqual(self.send("upload", program=dict(reversed(list(program.items()))))["state"], "running")
        self.assertEqual(self.send("upload", program=self.program([]))["error"]["code"], "EXECUTION_CONFLICT")
        self.assertEqual(self.send("upload", 2, program=program)["error"]["code"], "BUSY")
        self.assertEqual(self.send("start")["state"], "running")
        for _ in range(2):
            self.assertEqual(self.send("stop")["state"], "cancelled")
        self.advance()
        self.assertEqual(self.duties(), [[0, 0], [0, 0]])
        self.send("upload", 2, program=self.program([]))
        self.assertEqual(self.send("stop")["error"]["code"], "UNKNOWN_EXECUTION")
        self.assertEqual(self.send("status", 2)["state"], "ready")

    def test_run_tag_rejects_mismatched_and_cancelled_starts(self):
        run_id = "a" * 32
        other_run = "b" * 32
        program = self.program(drive(0))
        uploaded = self.send("upload", run_id=run_id, program=program)
        self.assertEqual(uploaded["run_id"], run_id)
        self.assertEqual(uploaded["state"], "ready")
        self.assertEqual(self.send("start", run_id=other_run)["error"]["code"], "SESSION_INVALID")
        self.assertEqual(self.send("start")["error"]["code"], "SESSION_INVALID")
        self.assertEqual(
            self.send("upload", run_id=other_run, program=program)["error"]["code"], "SESSION_INVALID",
        )
        self.assertEqual(self.send("stop", run_id=run_id)["state"], "cancelled")
        self.assertEqual(self.send("start", run_id=run_id)["error"]["code"], "SESSION_INVALID")
        self.assertEqual(self.duties(), [[0, 0], [0, 0]])
        self.assertEqual(self.send("upload", 2, run_id=other_run, program=program)["state"], "ready")
        self.assertEqual(self.send("start", run_id=run_id)["error"]["code"], "UNKNOWN_EXECUTION")

    def test_watchdog_stops_outputs_until_heartbeat_and_reset(self):
        self.pico.watchdog_ms = 1000
        self.send("heartbeat", 0)
        self.send("upload", program=self.program(drive(0) + [wait(3000)]))
        self.send("start")
        self.advance()
        self.assertEqual(self.duties()[0], [32767, 0])
        self.clock.now += 1000
        self.advance()
        self.assertEqual(self.duties(), [[0, 0], [0, 0]])
        self.assertEqual(self.send("start")["error"]["code"], "COMM_TIMEOUT")
        self.assertFalse(self.send("reset", 0)["ok"])
        self.assertEqual(self.send("heartbeat", 0)["safety_latch"], "COMM_TIMEOUT")
        self.assertIsNone(self.send("reset", 0)["safety_latch"])
        self.assertEqual(self.send("status")["state"], "cancelled")

    def test_runtime_failure_stops_other_outputs_and_reports_branch_path(self):
        parallel = {"op": "parallel", "branches": [{"steps": drive(0)}, {"steps": [wait(20)]}]}
        program = self.program(drive(1) + [parallel])
        self.outputs[0][0].fail = True
        self.send("upload", program=program)
        self.send("start")
        self.advance()
        result = self.send("status")
        self.assertEqual(result["state"], "failed")
        self.assertEqual(result["error"]["step_path"], "/tasks/0/steps/2/branches/0/steps/0")
        self.assertEqual(self.duties(), [[0, 0], [0, 0]])

    def test_invalid_upload_rejected_without_replacing_ready_program(self):
        self.send("upload", program=self.program([]))
        result = self.send("upload", 2, program=self.program(drive(True)))
        self.assertEqual(result["error"]["step_path"], "/tasks/0/steps/0/motor")
        self.assertEqual(self.send("status")["state"], "ready")
        self.assertEqual(self.send("status", version=True)["error"]["code"], "INVALID_REQUEST")
        self.assertEqual(self.send("status", version=2)["error"]["code"], "UNSUPPORTED_VERSION")

    def test_oversized_and_uncorrelatable_lines_resynchronize(self):
        self.assertEqual(list(self.link.feed(b"x" * 8193)), [])
        self.assertEqual(list(self.link.feed(b"{}\n[1]\n")), [])
        self.assertEqual(self.send("upload", program=self.program([]))["state"], "ready")

    def test_long_wait_is_sliced_and_completion_preserves_motor_state(self):
        program = self.program(drive(0) + [wait(65000)])
        self.send("upload", program=program)
        self.send("start")
        self.advance()
        self.clock.now += 61000
        self.advance()
        self.assertEqual(self.send("status")["state"], "running")
        self.clock.now += 4000
        self.advance()
        self.assertEqual(self.send("status")["state"], "completed")
        self.assertEqual(self.duties()[0], [32767, 0])

    def test_motor_speed_and_direction(self):
        motor = self.pico.motors[0]
        motor.command({"op": "motor.forward"})
        self.assertEqual(self.duties()[0], [0, 0])
        for step in drive(0):
            motor.command(step)
        motor.command({"op": "motor.set_speed", "speed": 100})
        self.assertEqual(self.duties()[0], [65535, 0])
        motor.command({"op": "motor.stop"})
        self.assertEqual(self.duties()[0], [0, 0])
        motor.command({"op": "motor.backward"})
        self.assertEqual(self.duties()[0], [0, 65535])
        motor.command({"op": "motor.set_speed", "speed": 0})
        motor.command({"op": "motor.set_speed", "speed": 50})
        self.assertEqual(self.duties()[0], [0, 0])


if __name__ == "__main__":
    unittest.main()
