import {t} from './i18n/index.js';

const terminalStates = new Set(['completed', 'cancelled', 'failed']);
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
  let program;
  let snapshot;
  let connected = false;
  let pending = false;
  let changingRun = false;
  let noticeKey;
  let noticeError;
  let reportedFailure;
  let reconcileNeeded = true;
  let timer;

  function render() {
    const run = snapshot?.run;
    const active = run && !terminalStates.has(run.state);
    runButton.disabled = !program || !connected || pending || reconcileNeeded || Boolean(active);
    stopButton.disabled = !connected || pending || reconcileNeeded || !active || run.state === 'stopping';
    setLanguageLocked(Boolean(active) || changingRun);
    get('zero-connection').textContent = status(connected ? 'connected' : snapshot ? 'stale' : 'disconnected');
    get('pico-link').textContent = status(snapshot?.pico_link ?? 'unknown');
    const state = status(run?.state ?? 'noRun');
    const stateNode = get('run-state');
    if (stateNode.textContent !== state) stateNode.textContent = state;
    get('run-position').textContent = run
      ? [run.program_id, run.run_id, run.step_path].filter(Boolean).join(' · ')
      : '';
    get('robot-execution').textContent = run?.robot_execution
      ? `${run.robot_execution.execution_id} · ${status(run.robot_execution.state)}`
      : status('none');
    const failure = run?.error ? errorText(run.error) : '';
    if (get('run-failure').textContent !== failure) get('run-failure').textContent = failure;

    const notice = noticeError ? errorText(noticeError) : noticeKey ? t(noticeKey) : '';
    if (get('run-notice').textContent !== notice) get('run-notice').textContent = notice;

    messages.update(run);
    if (run?.error && reportedFailure !== run.run_id) {
      reportedFailure = run.run_id;
      messages.diagnostic(run.error);
    }
  }

  async function request(path, options) {
    const response = await fetch(path, {
      cache: 'no-store', signal: AbortSignal.timeout(5000), ...options,
    });
    const data = await response.json();
    if (!response.ok) {
      if (data?.error?.code && data.error.message) return data;
      throw new Error('Unexpected error response.');
    }
    if (!data || typeof data.pico_link !== 'string' ||
        (data.run !== null && (!data.run?.run_id || !Array.isArray(data.run.events)))) {
      throw new Error('Invalid run status.');
    }
    snapshot = data;
    connected = navigator.onLine;
    return data;
  }

  async function current() {
    reconcileNeeded = false;
    try {
      const data = await request('/api/runs/current');
      if (data.error) connected = false;
    } catch {
      connected = false;
    }
  }

  async function perform(action) {
    if (pending) return;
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
      if (data.error) {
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
    reconcileNeeded = true;
    render();
    refresh();
  });
  window.addEventListener('offline', () => {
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

  render();
  refresh();
  return {setProgram(nextProgram) {
    program = nextProgram;
    render();
  }};
}
