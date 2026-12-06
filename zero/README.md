# FastAPI hub v1

The Zero serves the built Blockly app and interprets Hub Program JSON v1. A single background worker manages each run and sends concrete Robot Program JSON v1 containers over JSON Lines. By default it uses the in-process Pico simulator, which supports motors 0 and 1, waits, concurrent tasks, and parallel branches.

## Start the full chain for development

From the repository root, install the Zero dependencies once.

```sh
python3 -m venv zero/.venv
zero/.venv/bin/pip install -r zero/requirements.txt
```

Use the Blockly Hub v1 build with the Run drawer. On this firmware branch the Hub v1 sources live in a separate checkout of `codex/blockly-hub-v1`. Build them in development mode for browser debugging.

```sh
cd /path/to/blockly-hub-v1/hub
npm ci
npm exec -- webpack --mode development
```

In the Zero checkout, export `SHINY_ROBOTICS_BLOCKLY_DIST=/path/to/blockly-hub-v1/hub/build`. The launcher also picks up an existing `hub/dist` in the Zero checkout. If Hub v1 sources are in that checkout, run `npm --prefix hub ci` once and the launcher will rebuild them at startup.

```sh
bash zero/dev.sh --simulator
bash zero/dev.sh --serial /dev/ttyUSB0
```

Run either command and open the [Blockly editor](http://127.0.0.1:8000/). The Run drawer shows the browser connection, Pico link, execution state, and errors. The launcher prints the chosen build and connection and runs a single FastAPI worker without automatic reload so code changes do not silently reset the Zero's execution IDs. To visit from another computer, start with `UVICORN_HOST=0.0.0.0` and open port 8000 on the Zero's IP address.

## Connect a physical Pico

Close CuteCom or Minicom, then restart the Pico before starting a fresh Zero server. The Zero starts its execution IDs at 1, and the Pico retains its latest execution ID until reboot.

```sh
SHINY_ROBOTICS_SERIAL_DEVICE=/dev/ttyUSB0 zero/.venv/bin/python -m uvicorn zero.app:app --workers 1
```

Pass the adapter's device path to `--serial`, or set `SHINY_ROBOTICS_SERIAL_DEVICE` when launching Uvicorn directly. A USB-to-UART adapter can connect to the Pico without using the Zero's GPIO UART. Use a 3.3 V adapter, cross TX and RX, and connect ground. On Linux, a path under `/dev/serial/by-id/` can keep the selection stable across USB reconnects. An onboard UART device such as `/dev/serial0` also works when configured as a serial port. The server opens the chosen port at 115200 baud, 8N1, with flow control off, and releases it on shutdown. Leave the variable unset to use the simulator.

## Run, inspect, and stop

```sh
curl -i -H 'Content-Type: application/json' --data '{
  "format":"shiny-robotics-hub",
  "version":1,
  "program_id":"simulator-demo",
  "steps":[{
    "op":"execute_on_robot",
    "program":{
      "format":"shiny-robotics",
      "version":1,
      "program_id":"demo-container",
      "tasks":[{"id":"main","steps":[{"op":"wait","duration_ms":1000}]}]
    }
  }]
}' http://127.0.0.1:8000/api/runs
curl http://127.0.0.1:8000/api/runs/current
curl -X POST http://127.0.0.1:8000/api/runs/RUN_ID/stop
```

Use the returned `run.run_id` for Stop. The service retains the active or latest terminal run in memory.

For a UART smoke test, submit the wait-only program above first. Poll `GET /api/runs/current` until `pico_link` is `ok` and both `run.state` and `run.robot_execution.state` are `completed`. Then submit this motor program in the same server session.

```sh
curl -i -H 'Content-Type: application/json' --data '{
  "format":"shiny-robotics-hub",
  "version":1,
  "program_id":"uart-motor-test",
  "steps":[{
    "op":"execute_on_robot",
    "program":{
      "format":"shiny-robotics",
      "version":1,
      "program_id":"uart-motor-container",
      "tasks":[{"id":"main","steps":[
        {"op":"motor.set_speed","motor":0,"speed":30},
        {"op":"motor.forward","motor":0},
        {"op":"wait","duration_ms":500},
        {"op":"motor.stop","motor":0}
      ]}]
    }
  }]
}' http://127.0.0.1:8000/api/runs
curl http://127.0.0.1:8000/api/runs/current
```

With the temporary wiring, motor 0 uses GP14 and GP15 (physical pins 19 and 20) into the H-bridge. Confirm the motor runs briefly, stops, and the API reports completion for execution ID 2. See the [firmware UART tests](../firmware/README.md#paste-ready-minicom-tests).

## Tests

```sh
zero/.venv/bin/pip install httpx
zero/.venv/bin/python -m unittest zero.test_v1 -v
```
