# FastAPI hub v1

The Zero serves the built Blockly app and interprets Hub Program JSON v1. A single background worker manages each run and sends concrete Robot Program JSON v1 containers to the in-process Pico simulator over JSON Lines. The simulator supports motors 0 and 1, waits, concurrent tasks, and parallel branches.

## Start the server

From the repository root, build the Blockly app available on this branch and start Uvicorn with one worker.

```sh
npm --prefix blockly-app ci
npm --prefix blockly-app run build
python3 -m venv zero/.venv
zero/.venv/bin/pip install -r zero/requirements.txt
zero/.venv/bin/python -m uvicorn zero.app:app --workers 1
```

Open [the Blockly editor](http://127.0.0.1:8000/). The editor on main is the Blockly starter. To use the Run drawer, set `SHINY_ROBOTICS_BLOCKLY_DIST` to the absolute path of a built Blockly Hub v1 app before starting Uvicorn. A built `hub/dist` in the same checkout is picked up automatically.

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

Use the returned `run.run_id` for Stop. The service retains the active or latest terminal run in memory. Robot commands affect simulated motor state. This milestone uses a simulated connection and has no physical Pico transport.

## Tests

```sh
zero/.venv/bin/pip install httpx
zero/.venv/bin/python -m unittest zero.test_v1 -v
```
