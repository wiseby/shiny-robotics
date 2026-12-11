import time
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event

from fastapi.testclient import TestClient

from .app import create_app
from .pico import SimulatedPico, decode_line, encode_line
from .programs import ProgramError, validate_hub
from .service import Run, RunService


def hub_program(*steps):
    return {"format": "shiny-robotics-hub", "version": 1, "program_id": "test", "steps": steps}


def container(*steps):
    return {
        "op": "execute_on_robot",
        "program": {
            "format": "shiny-robotics", "version": 1, "program_id": "robot-test",
            "tasks": [{"id": "main", "steps": list(steps)}],
        },
    }


def function(function_id, *body, parameters=()):
    return {
        "id": function_id, "name": function_id, "body": list(body),
        "parameters": [{"id": name, "name": name} for name in parameters],
    }


def call(function_id, **arguments):
    return {"op": "call", "function_id": function_id, "arguments": arguments}


class FunctionValidationTests(unittest.TestCase):
    def assert_invalid(self, program, path, message, **options):
        with self.assertRaises(ProgramError) as error:
            validate_hub(program, {0, 1}, **options)
        self.assertEqual(error.exception.detail["code"], "INVALID_PROGRAM")
        self.assertEqual(error.exception.detail["step_path"], path)
        self.assertIn(message, str(error.exception))

    def test_forward_calls_and_parameter_scope_in_robot_templates(self):
        robot = container({
            "op": "parallel", "branches": [
                {"steps": [{"op": "motor.set_speed", "motor": 0, "speed": {"parameter": "speed"}}]},
                {"steps": [{"op": "wait", "duration_ms": 10}]},
            ],
        })
        validate_hub({
            **hub_program(), "steps": [call("first", speed={"var": "speed"}), call("first", speed=25)],
            "functions": [
                function("first", call("second", speed={"operator": "add",
                                                       "left": {"parameter": "speed"}, "right": 1}),
                         parameters=("speed",)),
                function("second", robot, parameters=("speed",)),
            ],
        }, {0, 1})

    def test_rejects_bad_declarations_even_when_unused(self):
        cases = [
            (None, "/functions", "array"),
            ([function("a"), function("a")], "/functions/1/id", "unique"),
            ([function("a"), {**function("b"), "name": "a"}], "/functions/1/name", "unique"),
            ([function(" ")], "/functions/0/id", "non-blank"),
            ([function("a", parameters=("p", "p"))], "/functions/0/parameters/1/id", "unique"),
            ([{**function("a"), "parameters": [{"id": "p", "name": ""}]}],
             "/functions/0/parameters/0/name", "non-blank"),
            ([{**function("a"), "parameters": [{"id": "p", "name": "P"}, {"id": "q", "name": "P"}]}],
             "/functions/0/parameters/1/name", "unique"),
            ([function("a", {"op": "unknown"})], "/functions/0/body/0/op", "Unsupported"),
            ([function("a", {"op": "set_variable", "name": {"parameter": "p"}, "value": 1},
                       parameters=("p",))], "/functions/0/body/0/name", "variable name"),
        ]
        for definitions, path, message in cases:
            with self.subTest(path=path, message=message):
                self.assert_invalid({**hub_program(), "steps": [], "functions": definitions}, path, message)

    def test_rejects_bad_calls_in_unselected_branch(self):
        for invocation, field, message in [
            (call("missing"), "function_id", "Unknown function"),
            (call("f"), "arguments/p", "Missing argument"),
            (call("f", p=1, **{"~/": 2}), "arguments/~0~1", "Unknown parameter"),
            (call("f", p=[]), "arguments/p", "Expected a scalar"),
            (call("f", p={"parameter": "p"}), "arguments/p/parameter", "current function"),
            ({"op": "call", "function_id": "f"}, "arguments", "object"),
        ]:
            branch = {"op": "if", "condition": False, "then": [invocation]}
            with self.subTest(invocation=invocation):
                self.assert_invalid({
                    **hub_program(), "steps": [branch],
                    "functions": [function("f", parameters=("p",))],
                }, f"/steps/0/then/0/{field}", message)

    def test_rejects_calls_in_robot_programs_and_references_to_another_frame(self):
        robot = container(call("f"))
        self.assert_invalid({
            **hub_program(), "steps": [], "functions": [function("f", robot)],
        }, "/functions/0/body/0/program/tasks/0/steps/0/op", "Unsupported robot operation")
        self.assert_invalid({
            **hub_program(), "steps": [],
            "functions": [
                function("a", call("b"), parameters=("p",)),
                function("b", {"op": "wait", "duration_ms": {"parameter": "p"}}),
            ],
        }, "/functions/1/body/0/duration_ms/parameter", "current function")

    def test_recursion_and_depth_include_unused_functions(self):
        program = {**hub_program(), "steps": [], "functions": [function("a", call("a"))]}
        self.assert_invalid(program, "/functions/0/body/0/function_id", "Recursive function call")
        program["functions"] = [
            function("a", {"op": "repeat", "count": 0, "steps": [call("b")]}),
            function("b", call("c")),
            function("c", call("a")),
        ]
        with self.assertRaisesRegex(ProgramError, "Recursive function call"):
            validate_hub(program, {0})
        program["functions"][-1] = function("c")
        validate_hub(program, {0}, max_call_depth=3)
        self.assert_invalid(program, "/functions/0/body/0/steps/0/function_id",
                            "Maximum function call depth is 2", max_call_depth=2)
        program["functions"] = [function(str(i), call(str(i + 1))) for i in range(32)]
        program["functions"].append(function("32"))
        self.assert_invalid(program, "/functions/0/body/0/function_id", "Maximum function call depth is 32")


class RunTests(unittest.TestCase):
    def test_function_validation_precedes_run_creation(self):
        client = self.client()
        program = hub_program(container(), call("f"))
        program["functions"] = [function("f", parameters=("p",))]
        response = client.post("/api/runs", json=program)
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["error"]["step_path"], "/steps/1/arguments/p")
        self.assertIsNone(client.get("/api/runs/current").json()["run"])

    def test_function_calls_resolve_robot_templates_and_resume_callers_in_order(self):
        pico = SimulatedPico()
        uploads = []

        class CaptureUploads:
            def exchange(self, line, timeout):
                request = decode_line(line)
                if request["op"] == "upload":
                    uploads.append(request["program"])
                return pico.exchange(line, timeout)

        client = self.client(CaptureUploads())
        robot = container({
            "op": "parallel", "branches": [
                {"steps": [{"op": "wait", "duration_ms": {"parameter": "value"}}]},
                {"steps": [{"op": "wait", "duration_ms": 0}]},
            ],
        })
        program = hub_program(
            {"op": "set_variable", "name": "value", "value": 2},
            {"op": "repeat", "count": 2, "steps": [call("outer", value={"var": "value"})]},
            call("robot", value={"var": "value"}),
        )
        program["functions"] = [
            function("outer",
                     {"op": "if", "condition": {"operator": "gt", "left": {"parameter": "value"}, "right": 0},
                      "then": [call("robot", value={"parameter": "value"})]},
                     {"op": "set_variable", "name": "value",
                      "value": {"operator": "add", "left": {"var": "value"}, "right": 3}},
                     call("robot", value={"parameter": "value"}),
                     parameters=("value",)),
            function("robot", robot, parameters=("value",)),
        ]
        self.assertEqual(client.post("/api/runs", json=program).status_code, 202)
        snapshot = self.await_state(client, "completed", "failed")
        self.assertEqual(snapshot["run"]["state"], "completed", snapshot["run"]["error"])
        expected = [container({
            "op": "parallel", "branches": [
                {"steps": [{"op": "wait", "duration_ms": value}]},
                {"steps": [{"op": "wait", "duration_ms": 0}]},
            ],
        })["program"] for value in (2, 2, 5, 5, 8)]
        self.assertEqual(uploads, expected)

    def test_call_depth_setting_is_used_before_and_during_execution(self):
        program = {**hub_program(), "steps": [call("outer")], "functions": [
            function("outer", call("inner")), function("inner"),
        ]}
        with TestClient(create_app(max_call_depth=1)) as client:
            response = client.post("/api/runs", json=program)
            self.assertEqual(response.status_code, 422)
            self.assertEqual(response.json()["error"]["step_path"], "/functions/0/body/0/function_id")
            self.assertIsNone(client.get("/api/runs/current").json()["run"])
        service = RunService(SimulatedPico(), max_call_depth=1)
        service.heartbeat()
        with self.assertRaises(ProgramError) as caught:
            service.execute_steps(Run(program))
        self.assertEqual(caught.exception.detail["code"], "CALL_DEPTH_EXCEEDED")
        self.assertEqual(caught.exception.detail["step_path"], "/functions/0/body/0")

    def test_function_argument_failure_reports_first_declared_argument(self):
        client = self.client()
        program = hub_program(call("f", second={"var": "missing"}, first={"var": "also_missing"}))
        program["functions"] = [function("f", container(), parameters=("first", "second"))]
        self.assertEqual(client.post("/api/runs", json=program).status_code, 202)
        failed = self.await_state(client, "failed")["run"]
        self.assertEqual(failed["error"]["code"], "UNDEFINED_VARIABLE")
        self.assertEqual(failed["error"]["step_path"], "/steps/0/arguments/first")
        self.assertIsNone(failed["robot_execution"])

    def test_stop_in_nested_call_and_start_fresh(self):
        client = self.client()
        program = hub_program(call("outer", duration=100_000), container())
        program["functions"] = [
            function("outer", call("wait", duration={"parameter": "duration"}), parameters=("duration",)),
            function("wait", {"op": "wait", "duration_ms": {"parameter": "duration"}}, parameters=("duration",)),
        ]
        accepted = client.post("/api/runs", json=program)
        self.assertEqual(accepted.status_code, 202)
        waiting = self.await_state(client, "waiting")
        self.assertEqual(waiting["run"]["step_path"], "/functions/1/body/0")
        run_id = waiting["run"]["run_id"]
        self.assertEqual(client.post(f"/api/runs/{run_id}/stop").status_code, 202)
        cancelled = self.await_state(client, "cancelled")
        self.assertIsNone(cancelled["run"]["robot_execution"])
        program["steps"] = [call("outer", duration=0)]
        self.assertEqual(client.post("/api/runs", json=program).status_code, 202)
        self.assertEqual(self.await_state(client, "completed")["run"]["state"], "completed")

    def test_run_owns_program_snapshot(self):
        service = RunService(SimulatedPico())
        program = {**hub_program(), "steps": [{"op": "wait", "duration_ms": 10}]}
        service.heartbeat()
        first_id = service.submit(program)["run"]["run_id"]
        program["steps"][0]["duration_ms"] = 20
        self.assertEqual(service.run.program["steps"][0]["duration_ms"], 10)
        second_service = RunService(SimulatedPico())
        second_service.heartbeat()
        self.assertNotEqual(second_service.submit(program)["run"]["run_id"], first_id)

    def test_ignores_reply_for_another_run(self):
        pico = SimulatedPico()

        class StaleReply:
            def exchange(self, line, timeout):
                reply, = pico.exchange(line, timeout)
                stale = decode_line(reply)
                stale.update(run_id="0" * 32, ok=False, error={
                    "code": "SESSION_INVALID", "message": "Stale reply", "step_path": None,
                })
                return encode_line(stale), reply

        client = self.client(StaleReply())
        accepted = client.post("/api/runs", json=hub_program(container()))
        self.assertEqual(accepted.status_code, 202)
        snapshot = self.await_state(client, "completed", "failed")
        self.assertEqual(snapshot["execution_state"], "COMPLETED", snapshot)

    def client(self, transport=None):
        factory = (lambda: transport) if transport is not None else None
        return self.enterContext(TestClient(create_app(
            transport_factory=factory, request_timeout=0.1, poll_interval=0.005,
        )))

    def await_state(self, client, *states):
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            snapshot = client.get("/api/runs/current").json()
            if snapshot["run"] and snapshot["run"]["state"] in states:
                return snapshot
            time.sleep(0.005)
        self.fail(f"Timed out waiting for {states!r}: {snapshot!r}")

    def test_serves_blockly_alongside_api(self):
        with TemporaryDirectory() as directory:
            dist = Path(directory)
            (dist / "index.html").write_text('<script src="bundle.js"></script>')
            (dist / "bundle.js").write_text("/* Blockly bundle */")
            with TestClient(create_app(dist_dir=dist)) as client:
                self.assertIn("bundle.js", client.get("/").text)
                self.assertEqual(client.get("/bundle.js").text, "/* Blockly bundle */")
                self.assertIsNone(client.get("/api/runs/current").json()["run"])

    def test_estop_latches_and_reset_allows_new_run(self):
        client = self.client()
        program = hub_program({"op": "wait", "duration_ms": 100_000})
        self.assertEqual(client.post("/api/runs", json=program).status_code, 202)
        self.await_state(client, "waiting")
        response = client.post("/api/execution/estop")
        self.assertEqual(response.json()["execution_state"], "ESTOP")
        self.assertEqual(client.post("/api/runs", json=program).status_code, 409)
        deadline = time.monotonic() + 2
        while client.get("/api/runs/current").json()["control_pending"] and time.monotonic() < deadline:
            time.sleep(0.005)
        snapshot = client.get("/api/runs/current").json()
        self.assertEqual(snapshot["safety_latch"], "ESTOP_ACTIVE")
        self.assertEqual(client.post("/api/execution/reset").status_code, 202)
        while client.get("/api/runs/current").json()["control_pending"] and time.monotonic() < deadline:
            time.sleep(0.005)
        snapshot = client.get("/api/runs/current").json()
        self.assertEqual(snapshot["execution_state"], "IDLE")
        events = {event["code"]: event for event in snapshot["diagnostics"]["events"]}
        self.assertEqual(events["estop"]["severity"], "warning")
        self.assertEqual(events["estop"]["run_id"], response.json()["run"]["run_id"])
        self.assertEqual(events["estop_confirmed"]["details"]["safety_latch"], "ESTOP_ACTIVE")
        self.assertIsNone(events["reset_confirmed"]["details"]["safety_latch"])
        self.assertLess(events["estop"]["seq"], events["estop_confirmed"]["seq"])
        self.assertLess(events["estop_confirmed"]["seq"], events["reset_confirmed"]["seq"])

    def test_heartbeat_loss_during_hub_wait_requires_reset(self):
        pico = SimulatedPico(watchdog_ms=60)
        disconnected = Event()

        class DropLink:
            def exchange(self, line, timeout):
                if disconnected.is_set():
                    raise TimeoutError
                return pico.exchange(line, timeout)

        with TestClient(create_app(
            transport_factory=DropLink, heartbeat_interval=0.01, communication_timeout=0.06,
        )) as client:
            program = hub_program({"op": "wait", "duration_ms": 100_000})
            self.assertEqual(client.post("/api/runs", json=program).status_code, 202)
            self.await_state(client, "waiting")
            disconnected.set()
            snapshot = self.await_state(client, "failed")
            self.assertFalse(snapshot["robot_connected"])
            self.assertEqual(snapshot["run"]["error"]["code"], "COMM_TIMEOUT")
            events = snapshot["diagnostics"]["events"]
            unavailable, = [event for event in events if event["code"] == "pico_unreachable"]
            failed, = [event for event in events if event["severity"] == "error"]
            self.assertEqual(unavailable["run_id"], snapshot["run"]["run_id"])
            self.assertLess(unavailable["seq"], failed["seq"])
            disconnected.clear()
            deadline = time.monotonic() + 2
            while not client.get("/api/runs/current").json()["robot_connected"] and time.monotonic() < deadline:
                time.sleep(0.005)
            snapshot = client.get("/api/runs/current").json()
            self.assertEqual(snapshot["execution_state"], "FAULT")
            self.assertEqual(
                [event["code"] for event in snapshot["diagnostics"]["events"] if event["code"].startswith("pico_")],
                ["pico_connected", "pico_unreachable", "pico_connected"],
            )
            self.assertEqual(client.post("/api/runs", json=program).status_code, 409)
            self.assertEqual(client.post("/api/execution/reset").status_code, 202)

    def test_robot_execution_and_browser_reconnection(self):
        pico = SimulatedPico()
        app = create_app(transport_factory=lambda: pico, poll_interval=0.005)
        drive = [
            {"op": "motor.set_speed", "motor": 0, "speed": 30},
            {"op": "motor.forward", "motor": 0},
        ]
        with TestClient(app) as client:
            start = client.post("/api/runs", json=hub_program(container(
                *drive, {"op": "wait", "duration_ms": 150},
            )))
            self.assertEqual(start.status_code, 202)
            started = self.await_state(client, "waiting_for_robot")
            deadline = time.monotonic() + 1
            while pico.motors[0].direction != "forward" and time.monotonic() < deadline:
                time.sleep(0.005)
            self.assertEqual(pico.motors[0].direction, "forward")
            reconnect = TestClient(app)
            try:
                current = reconnect.get("/api/runs/current").json()
                self.assertEqual(current["run"]["run_id"], started["run"]["run_id"])
                self.assertEqual(current["execution_state"], "RUNNING")
                done = self.await_state(reconnect, "completed")
                self.assertEqual(done["execution_state"], "COMPLETED")
                self.assertGreaterEqual(done["run"]["elapsed_ms"], 140)
                self.assertEqual(pico.motors[0].direction, "stopped")
                self.assertEqual(pico.motors[0].speed, 0)
                events = done["diagnostics"]["events"]
                self.assertEqual(
                    [event["code"] for event in events],
                    ["pico_connected", "accepted", "running", "container_started", "container_finished", "completed"],
                )
                self.assertEqual(events[3]["robot_execution_id"], done["run"]["robot_execution"]["execution_id"])
                self.assertEqual(events[4]["step_path"], "/steps/0")
                self.assertTrue(events[-1]["details"]["shutdown_confirmed"])
                same_run = client.get("/api/runs/current").json()
                self.assertEqual(same_run["diagnostics"], done["diagnostics"])
                self.assertEqual(same_run["run"]["elapsed_ms"], done["run"]["elapsed_ms"])
            finally:
                reconnect.close()

    def test_hub_restart_shuts_down_retained_pico_work(self):
        pico = SimulatedPico()
        run_id = "a" * 32
        program = container({"op": "wait", "duration_ms": 10_000})["program"]
        for op, fields in (("upload", {"program": program}), ("start", {})):
            line = encode_line({
                "version": 1, "request_id": op, "execution_id": 7, "run_id": run_id, "op": op, **fields,
            })
            self.assertTrue(decode_line(pico.exchange(line, 1)[0])["ok"])
        self.assertEqual(pico.state, "running")
        with TestClient(create_app(transport_factory=lambda: pico)) as client:
            self.assertEqual(client.get("/api/runs/current").json()["execution_state"], "FAULT")
            self.assertEqual(pico.state, "cancelled")
            self.assertEqual(client.app.state.runs.execution_id, 7)
            self.assertEqual(client.post("/api/execution/reset").status_code, 202)

    def test_api_errors_and_stop(self):
        client = self.client()
        initial = client.get("/api/runs/current").json()
        diagnostics = initial.pop("diagnostics")
        self.assertEqual([event["code"] for event in diagnostics["events"]], ["pico_connected"])
        self.assertEqual(initial, {
            "execution_state": "IDLE", "pico_link": "ok", "run": None,
            "safety_latch": None, "control_pending": False, "control_error": None, "robot_connected": True,
        })
        self.assertEqual(client.post("/api/runs", content="{}").status_code, 415)
        self.assertEqual(client.post("/api/runs", content="{", headers={"Content-Type": "application/json"}).status_code, 400)
        program = hub_program({"op": "if", "condition": False, "then": [{"op": "wait", "duration_ms": True}]})
        invalid = client.post("/api/runs", json=program)
        self.assertEqual(invalid.status_code, 422)
        self.assertEqual(invalid.json()["error"]["step_path"], "/steps/0/then/0/duration_ms")

        wait = hub_program({"op": "wait", "duration_ms": 100_000})
        accepted = client.post("/api/runs", json=wait)
        self.assertEqual(accepted.status_code, 202)
        self.assertEqual(accepted.json()["execution_state"], "PREPARING")
        run_id = accepted.json()["run"]["run_id"]
        self.assertEqual(self.await_state(client, "waiting")["execution_state"], "RUNNING")
        self.assertEqual(client.post("/api/runs", json=wait).status_code, 409)
        stopped = client.post(f"/api/runs/{run_id}/stop")
        self.assertEqual(stopped.status_code, 202)
        self.assertEqual(stopped.json()["execution_state"], "STOPPING")
        self.assertIn(client.post(f"/api/runs/{run_id}/stop").status_code, (200, 202))
        snapshot = self.await_state(client, "cancelled")
        self.assertEqual(snapshot["execution_state"], "IDLE")
        cancelled = snapshot["run"]
        self.assertEqual([event["kind"] for event in cancelled["events"]], ["accepted", "stop_requested", "cancelled"])
        cancellation = snapshot["diagnostics"]["events"][-1]
        self.assertEqual((cancellation["run_id"], cancellation["code"]), (run_id, "cancelled"))
        self.assertTrue(cancellation["details"]["shutdown_confirmed"])

        client.post("/api/runs", json=hub_program())
        self.assertEqual(client.post(f"/api/runs/{run_id}/stop").status_code, 404)
        self.assertEqual(self.await_state(client, "completed")["execution_state"], "COMPLETED")

    def test_lost_start_replies_and_sequential_executions(self):
        for delivered in (False, True):
            with self.subTest(delivered=delivered):
                pico = SimulatedPico()
                requests = []

                class DropStart:
                    def exchange(self, line, timeout):
                        request = decode_line(line)
                        execution_id, op = request["execution_id"], request["op"]
                        if op != "heartbeat":
                            requests.append((execution_id, op, request.get("program")))
                        if execution_id == 1 and op == "start" and len(requests) == 2:
                            if delivered:
                                pico.exchange(line, timeout)
                            raise TimeoutError
                        return pico.exchange(line, timeout)

                with TestClient(create_app(transport_factory=DropStart, poll_interval=0.005)) as client:
                    speed = {"op": "motor.set_speed", "motor": 0, "speed": {"var": "speed"}}
                    program = hub_program(
                        {"op": "set_variable", "name": "speed", "value": 20}, container(speed),
                        {"op": "set_variable", "name": "speed", "value": 40}, container(speed),
                    )
                    self.assertEqual(client.post("/api/runs", json=program).status_code, 202)
                    snapshot = self.await_state(client, "completed", "failed")
                    self.assertEqual(snapshot["run"]["state"], "completed", snapshot)
                    expected = [(1, "upload"), (1, "start"), (1, "status")]
                    if not delivered:
                        expected.append((1, "start"))
                    self.assertEqual([(i, op) for i, op, _ in requests], expected + [(2, "upload"), (2, "start"), (0, "shutdown")])
                    self.assertEqual(pico.motors[0].speed, 0)
                    self.assertEqual(pico.motors[0].direction, "stopped")

    def test_stop_after_upload_prevents_start(self):
        pico = SimulatedPico()
        uploaded, release = Event(), Event()
        operations = []

        class PauseUpload:
            def exchange(self, line, timeout):
                op = decode_line(line)["op"]
                if op != "heartbeat":
                    operations.append(op)
                response = pico.exchange(line, timeout)
                if op == "upload":
                    uploaded.set()
                    if not release.wait(timeout):
                        raise TimeoutError
                return response

        client = self.client(PauseUpload())
        accepted = client.post("/api/runs", json=hub_program(container(), container()))
        self.assertTrue(uploaded.wait(1))
        run_id = accepted.json()["run"]["run_id"]
        try:
            self.assertEqual(client.post(f"/api/runs/{run_id}/stop").json()["run"]["state"], "stopping")
        finally:
            release.set()
        run = self.await_state(client, "cancelled")["run"]
        self.assertEqual(run["robot_execution"]["state"], "cancelled")
        self.assertEqual(operations, ["upload", "shutdown"])

    def test_unreachable_robot_retries_and_marks_state_unknown(self):
        pico = SimulatedPico()
        requests = []

        class Disconnect:
            def exchange(self, line, timeout):
                request = decode_line(line)
                if request["op"] != "heartbeat":
                    requests.append((request["op"], request["request_id"]))
                if request["op"] in ("status", "shutdown"):
                    raise TimeoutError
                return pico.exchange(line, timeout)

        client = self.client(Disconnect())
        wait = {"op": "wait", "duration_ms": 100_000}
        client.post("/api/runs", json=hub_program(container(wait), container()))
        snapshot = self.await_state(client, "failed")
        self.assertEqual(snapshot["execution_state"], "FAULT")
        self.assertEqual(snapshot["pico_link"], "unreachable")
        self.assertEqual(snapshot["run"]["error"]["code"], "COMMUNICATION_TIMEOUT")
        self.assertEqual(snapshot["run"]["robot_execution"], {"execution_id": 1, "state": "unknown"})
        self.assertEqual([op for op, _ in requests], ["upload", "start", "status", "status", "shutdown", "shutdown"])
        self.assertEqual(requests[2], requests[3])
        self.assertEqual(requests[4], requests[5])

    def test_result_validation_and_runtime_error_path(self):
        client = self.client()
        step = container()
        step["outputs"] = {"distance": "distance"}
        client.post("/api/runs", json=hub_program(step))
        error = self.await_state(client, "failed")["run"]["error"]
        self.assertEqual(error["code"], "MISSING_RESULT")
        self.assertEqual(error["step_path"], "/steps/0/outputs/distance")

        self.assertEqual(client.post("/api/execution/reset").status_code, 202)
        deadline = time.monotonic() + 2
        while client.get("/api/runs/current").json()["control_pending"] and time.monotonic() < deadline:
            time.sleep(0.005)

        step = container({"op": "motor.set_speed", "motor": 0, "speed": {"var": "speed"}})
        client.post("/api/runs", json=hub_program(step))
        snapshot = self.await_state(client, "failed")
        error = snapshot["run"]["error"]
        self.assertEqual(error["code"], "UNDEFINED_VARIABLE")
        self.assertEqual(error["robot_step_path"], "/tasks/0/steps/0/speed")
        failure, = [
            event for event in snapshot["diagnostics"]["events"]
            if event["run_id"] == snapshot["run"]["run_id"] and event["severity"] == "error"
        ]
        self.assertEqual(failure["code"], "failed")
        for field in ("message", "step_path", "robot_step_path"):
            self.assertEqual(failure[field], error[field])
        self.assertEqual(failure["error_code"], error["code"])

    def test_idle_link_events_survive_polling_and_a_subsequent_run(self):
        pico = SimulatedPico()
        disconnected = Event()

        class DropLink:
            def exchange(self, line, timeout):
                if disconnected.is_set():
                    raise TimeoutError
                return pico.exchange(line, timeout)

        service = RunService(DropLink())
        service.heartbeat(force=True)
        service.heartbeat(force=True)
        disconnected.set()
        service.heartbeat(force=True)
        service.heartbeat(force=True)
        disconnected.clear()
        service.heartbeat(force=True)
        service.submit({**hub_program(), "steps": []})
        service.execute(service.run)
        feed = service.snapshot()["diagnostics"]
        events = feed["events"]
        self.assertEqual(feed, service.snapshot()["diagnostics"])
        self.assertEqual([event["code"] for event in events], [
            "pico_connected", "pico_unreachable", "pico_connected", "accepted", "running", "completed",
        ])
        self.assertIsNone(events[1]["run_id"])
        self.assertEqual(events[1]["severity"], "warning")
        self.assertEqual([event["seq"] for event in events], list(range(1, 7)))
        self.assertTrue(all(datetime.fromisoformat(event["timestamp"]).utcoffset() == timedelta(0)
                            for event in events))

    def test_diagnostics_retention_and_hub_restart(self):
        client = self.client()
        for _ in range(101):
            self.assertEqual(client.post("/api/execution/reset").status_code, 409)
        feed = client.get("/api/runs/current").json()["diagnostics"]
        self.assertEqual([event["seq"] for event in feed["events"]], list(range(3, 103)))
        self.assertTrue(all(event["code"] == "reset_rejected" and event["error_code"] == "RESET_FAILED"
                            for event in feed["events"]))

        restart = self.client()
        new_feed = restart.get("/api/runs/current").json()["diagnostics"]
        self.assertNotEqual(new_feed["hub_instance_id"], feed["hub_instance_id"])
        self.assertEqual([event["seq"] for event in new_feed["events"]], [1])

    def test_repeated_pico_control_failures_are_distinct(self):
        pico = SimulatedPico()

        class NoReset:
            def exchange(self, line, timeout):
                request = decode_line(line)
                if request["op"] == "reset":
                    # Return the current latched state without applying Reset.
                    line = encode_line({**request, "op": "heartbeat"})
                return pico.exchange(line, timeout)

        service = RunService(NoReset())
        service.heartbeat()
        service.emergency_stop()
        service.perform_control("estop")
        for _ in range(2):
            service.reset()
            service.perform_control("reset")

        events = service.snapshot()["diagnostics"]["events"]
        first, second = [event for event in events if event["severity"] == "error"]
        self.assertEqual((first["code"], first["error_code"]), ("reset_failed", "RESET_FAILED"))
        self.assertEqual((second["code"], second["error_code"]), ("reset_failed", "RESET_FAILED"))
        self.assertLess(first["seq"], second["seq"])
        self.assertEqual(service.snapshot()["execution_state"], "ESTOP")


class SimulatorTests(unittest.TestCase):
    def test_parallel_waits_join_and_duplicate_start_does_not_restart(self):
        now = 0
        pico = SimulatedPico(clock=lambda: now)

        def send(op, **fields):
            line = encode_line({"version": 1, "request_id": op, "execution_id": 1, "op": op, **fields})
            return decode_line(pico.exchange(line, 1)[0])["state"]

        def wait(ms):
            return {"op": "wait", "duration_ms": ms}

        program = container({
            "op": "parallel", "branches": [{"steps": [wait(20)]}, {"steps": [wait(30)]}],
        }, wait(10))["program"]
        self.assertEqual(send("upload", program=program), "ready")
        self.assertEqual(send("start"), "running")
        now = 35_000_000
        self.assertEqual(send("start"), "running")
        now = 40_000_000
        self.assertEqual(send("status"), "completed")
        self.assertEqual(send("upload", program=program), "completed")


if __name__ == "__main__":
    unittest.main()
