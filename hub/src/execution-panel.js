import {t} from './i18n/index.js';

const activeStates = new Set(['PREPARING', 'RUNNING', 'STOPPING']);
const runnableStates = new Set(['IDLE', 'COMPLETED']);
const resettableStates = new Set(['FAULT', 'ESTOP']);
function status(value) {
  return t(`execution.${value}`, {}, 'execution.unknown');
}

function errorText(error) {
  return [
    t(`errors.${error.code}`, {}, 'errors.generic'),
    error.step_path && t('execution.hubStep', {path: error.step_path}),
    error.robot_step_path && t('execution.robotStep', {path: error.robot_step_path}),
  ].filter(Boolean).join(' · ');
}

export function setupExecutionPanel(messages, setLanguageLocked) {
  const get = (id) => document.getElementById(id);
  const runButton = get('run-program');
  const stopButton = get('stop-program');
  const resetButton = get('reset-execution');
  const estopButton = get('emergency-stop');
  let program;
  let snapshot;
  let connected = false;
  let pending = false;
  let emergencyPending = false;
  let generation = 0;
  let connectionGeneration = 0;
  let changingRun = false;
  let noticeKey;
  let noticeError;
  let reportedFailure;
  let reportedControlError;
  let reconcileNeeded = true;
  let timer;

  function render() {
    const run = snapshot?.run;
    const stateCode = snapshot?.execution_state;
    const active = activeStates.has(stateCode);
    const picoVerified = connected && snapshot?.robot_connected;
    const needsReset = resettableStates.has(stateCode) || Boolean(snapshot?.safety_latch);
    const available = connected && !pending && !emergencyPending && !reconcileNeeded && !snapshot?.control_pending;
    runButton.disabled = !available || !program || !snapshot?.robot_connected ||
      Boolean(snapshot?.safety_latch) || !runnableStates.has(stateCode);
    stopButton.disabled = !available || !active || stateCode === 'STOPPING';
    resetButton.disabled = !available || !snapshot?.robot_connected || !resettableStates.has(stateCode);
    setLanguageLocked(Boolean(active) || changingRun);
    get('zero-connection').textContent = status(connected ? 'connected' : 'disconnected');
    get('pico-link').textContent = status(
      picoVerified ? 'ok' : connected && snapshot?.pico_link !== 'unknown' ? 'unreachable' : 'unknown'
    );
    const freshness = !connected && snapshot ? status('lastKnown') : '';
    const freshnessNode = get('run-freshness');
    if (freshnessNode.textContent !== freshness) freshnessNode.textContent = freshness;
    const state = status(stateCode ?? 'unknown');
    const stateNode = get('run-state');
    if (stateNode.textContent !== state) stateNode.textContent = state;
    get('run-position').textContent = run
      ? [run.program_id, run.run_id, run.step_path].filter(Boolean).join(' · ')
      : '';
    const latch = snapshot?.safety_latch;
    const canConfirmClear = latch === null && snapshot.robot_connected && !snapshot.control_pending
      && stateCode !== 'ESTOP';
    const latchStatus = status(latch ?? (canConfirmClear ? 'latchClear' : 'unknown'));
    get('safety-latch').textContent = latch && connected && !picoVerified
      ? t('execution.lastKnownValue', {value: latchStatus})
      : latchStatus;
    get('run-reset-required').textContent = needsReset ? status('resetRequired') : '';
    const robot = run?.robot_execution;
    const robotState = connected && !picoVerified ? 'unknown' : robot?.state;
    get('robot-execution').textContent = robot
      ? `${robot.execution_id} · ${status(robotState)}`
      : status(snapshot ? 'none' : 'unknown');
    const seconds = Math.floor(run?.elapsed_ms / 1000);
    get('run-elapsed').textContent = Number.isFinite(seconds)
      ? [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':')
      : status(snapshot && !run ? 'noRun' : 'unknown');
    const error = snapshot?.control_error ?? (stateCode === 'FAULT' ? run?.error : null);
    const failure = error ? t('execution.latestError', {error: errorText(error)}) : '';
    if (get('run-failure').textContent !== failure) get('run-failure').textContent = failure;

    const notice = noticeError ? errorText(noticeError) : noticeKey ? t(noticeKey) : '';
    if (get('run-notice').textContent !== notice) get('run-notice').textContent = notice;

    messages.update(run);
    const controlError = snapshot?.control_error;
    const controlErrorKey = controlError && JSON.stringify(controlError);
    if (controlErrorKey && controlErrorKey !== reportedControlError) messages.diagnostic(controlError);
    reportedControlError = controlErrorKey;
    if (run?.error && reportedFailure !== run.run_id) {
      reportedFailure = run.run_id;
      messages.diagnostic(run.error);
    }
  }

  async function request(path, options) {
    const requestGeneration = generation;
    const requestConnection = connectionGeneration;
    const response = await fetch(path, {
      cache: 'no-store', signal: AbortSignal.timeout(5000), ...options,
    });
    const data = await response.json();
    if (requestGeneration !== generation || requestConnection !== connectionGeneration) return null;
    if (!response.ok) {
      if (data?.error?.code && data.error.message) return data;
      throw new Error('Unexpected error response.');
    }
    if (!data || typeof data.pico_link !== 'string' || typeof data.execution_state !== 'string' ||
        (data.run !== null && (!data.run?.run_id || !Array.isArray(data.run.events)))) {
      throw new Error('Invalid run status.');
    }
    snapshot = data;
    connected = navigator.onLine;
    return data;
  }

  async function current() {
    const requestGeneration = generation;
    reconcileNeeded = false;
    try {
      const data = await request('/api/runs/current');
      if (data?.error) connected = false;
    } catch {
      if (requestGeneration === generation) connected = false;
    }
  }

  async function perform(action) {
    if (pending || emergencyPending) return;
    clearTimeout(timer);
    pending = true;
    render();
    try {
      await action();
    } finally {
      pending = false;
      render();
      timer = setTimeout(refresh, reconcileNeeded ? 0 : 1000);
    }
  }

  function refresh() {
    void perform(current);
  }

  async function change(path, options, lostReplyKey) {
    changingRun = true;
    noticeKey = noticeError = undefined;
    render();
    try {
      const data = await request(path, {method: 'POST', ...options});
      if (data?.error) {
        noticeError = data.error;
        messages.diagnostic(data.error);
        await current();
      }
    } catch (error) {
      noticeKey = lostReplyKey;
      messages.diagnostic({code: error.name, message: error.message});
      await current();
    } finally {
      changingRun = false;
    }
  }

  window.addEventListener('online', () => {
    connectionGeneration += 1;
    connected = false;
    reconcileNeeded = true;
    render();
    refresh();
  });
  window.addEventListener('offline', () => {
    connectionGeneration += 1;
    connected = false;
    render();
  });
  runButton.addEventListener('click', () => {
    if (runButton.disabled) return;
    const body = JSON.stringify(program);
    void perform(() => change('/api/runs', {
      headers: {'Content-Type': 'application/json'}, body,
    }, 'execution.runReplyLost'));
  });
  stopButton.addEventListener('click', () => {
    if (stopButton.disabled) return;
    const id = encodeURIComponent(snapshot.run.run_id);
    void perform(() => change(`/api/runs/${id}/stop`, {}, 'execution.stopReplyLost'));
  });

  resetButton.addEventListener('click', () => {
    if (resetButton.disabled) return;
    void perform(() => change('/api/execution/reset', {}, 'execution.resetReplyLost'));
  });
  estopButton.addEventListener('click', async () => {
    if (emergencyPending) return;
    generation += 1;
    emergencyPending = true;
    clearTimeout(timer);
    try {
      await change('/api/execution/estop', {}, 'execution.estopReplyLost');
    } finally {
      emergencyPending = false;
      render();
      refresh();
    }
  });

  render();
  refresh();
  return {setProgram(nextProgram) {
    program = nextProgram;
    render();
  }};
}
