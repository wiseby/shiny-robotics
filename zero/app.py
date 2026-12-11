"""FastAPI entry point for one Blockly hub and its paired Pico."""

import json
import os
from contextlib import ExitStack, asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from .pico import SimulatedPico, reject_constant
from .programs import MAX_CALL_DEPTH, ProgramError
from .service import RunService

MAX_PROGRAM_BYTES = 256 * 1024
ERROR_STATUS = {
    "INVALID_JSON": 400, "UNSUPPORTED_MEDIA_TYPE": 415, "INVALID_PROGRAM": 422,
    "RUN_ACTIVE": 409, "RUN_NOT_FOUND": 404, "RESET_REQUIRED": 409,
    "ESTOP_ACTIVE": 409, "RESET_FAILED": 409, "ROBOT_UNAVAILABLE": 503,
}
ROOT = Path(__file__).resolve().parents[1]


def default_dist():
    configured = os.environ.get("SHINY_ROBOTICS_BLOCKLY_DIST")
    if configured:
        return Path(configured)
    for project in ("hub", "blockly-app"):
        dist = ROOT / project / "dist"
        if (dist / "index.html").is_file():
            return dist
    return ROOT / "blockly-app" / "dist"


def create_app(*, dist_dir=None, transport_factory=None, motor_ids=(0, 1),
               request_timeout=1.0, retries=1, poll_interval=0.25,
               heartbeat_interval=None, communication_timeout=None, max_call_depth=None):
    heartbeat_interval = (
        heartbeat_interval if heartbeat_interval is not None
        else float(os.environ.get("SHINY_ROBOTICS_HEARTBEAT_MS", "250")) / 1000
    )
    communication_timeout = (
        communication_timeout if communication_timeout is not None
        else float(os.environ.get("SHINY_ROBOTICS_COMMUNICATION_TIMEOUT_MS", "1000")) / 1000
    )
    if max_call_depth is None:
        max_call_depth = int(os.environ.get("SHINY_ROBOTICS_MAX_CALL_DEPTH", MAX_CALL_DEPTH))
    motor_ids = tuple(motor_ids)
    dist = Path(dist_dir) if dist_dir is not None else default_dist()

    @asynccontextmanager
    async def lifespan(app):
        with ExitStack() as stack:
            device = os.environ.get("SHINY_ROBOTICS_SERIAL_DEVICE")
            if transport_factory is not None:
                transport = transport_factory()
            elif device:
                from .serial_transport import SerialPico

                transport = SerialPico(device)
                stack.callback(transport.close)
            else:
                transport = SimulatedPico(motor_ids, watchdog_ms=communication_timeout * 1000)
            service = RunService(transport, motor_ids, request_timeout=request_timeout,
                                 retries=retries, poll_interval=poll_interval,
                                 heartbeat_interval=heartbeat_interval, communication_timeout=communication_timeout,
                                 max_call_depth=max_call_depth)
            app.state.runs = service
            await run_in_threadpool(service.heartbeat)
            service.start()
            try:
                yield
            finally:
                await run_in_threadpool(service.close)

    app = FastAPI(title="Shiny Robotics Zero", version="1", lifespan=lifespan)

    @app.exception_handler(ProgramError)
    async def program_error(request, exc):
        return JSONResponse({"error": exc.detail}, status_code=ERROR_STATUS[exc.detail["code"]])

    @app.post("/api/runs", status_code=202)
    async def submit_run(request: Request):
        media_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
        if media_type != "application/json":
            raise ProgramError("UNSUPPORTED_MEDIA_TYPE", "Expected application/json")

        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > MAX_PROGRAM_BYTES:
                raise ProgramError("INVALID_PROGRAM", f"Program exceeds {MAX_PROGRAM_BYTES} bytes")
            body.extend(chunk)
        try:
            program = json.loads(body.decode("utf-8"), parse_constant=reject_constant)
        except RecursionError as exc:
            raise ProgramError("INVALID_PROGRAM", "Program exceeds the allowed nesting depth") from exc
        except ValueError as exc:
            raise ProgramError("INVALID_JSON", "Expected a valid UTF-8 JSON document") from exc
        # Reject unpaired surrogate escapes before values can enter UTF-8 snapshots.
        try:
            json.dumps(program, ensure_ascii=False).encode("utf-8")
        except UnicodeError as exc:
            raise ProgramError("INVALID_JSON", "Expected valid Unicode text") from exc

        return await run_in_threadpool(request.app.state.runs.submit, program)

    @app.get("/api/runs/current")
    def current_run(request: Request):
        return request.app.state.runs.snapshot()

    @app.post("/api/runs/{run_id}/stop", status_code=202, responses={200: {"description": "Already terminal"}})
    def stop_run(run_id: str, request: Request):
        status, snapshot = request.app.state.runs.stop_run(run_id)
        return JSONResponse(snapshot, status_code=status)

    @app.post("/api/execution/estop", status_code=202)
    def emergency_stop(request: Request):
        return request.app.state.runs.emergency_stop()

    @app.post("/api/execution/reset", status_code=202)
    def reset(request: Request):
        return request.app.state.runs.reset()

    if (dist / "index.html").is_file():
        app.mount("/", StaticFiles(directory=dist, html=True), name="blockly")
    else:
        @app.get("/", include_in_schema=False)
        def missing_build():
            return JSONResponse({
                "error": "Blockly build missing. Run npm run build or set SHINY_ROBOTICS_BLOCKLY_DIST."
            }, status_code=503)

    return app


app = create_app()
