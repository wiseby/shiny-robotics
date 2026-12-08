const terminalStates = new Set(['completed', 'cancelled', 'failed']);
const labels = {
  accepted: 'Accepted', running: 'Running', waiting: 'Waiting on hub',
  waiting_for_robot: 'Waiting for robot', stopping: 'Stopping…',
  completed: 'Completed', cancelled: 'Cancelled', failed: 'Failed',
};

function errorText(error) {
  return [
    `${error.code}: ${error.message}`,
    error.step_path && `Hub step ${error.step_path}`,
    error.robot_step_path && `Robot step ${error.robot_step_path}`,
  ].filter(Boolean).join(' · ');
}

export function setupRunDrawer() {
  const drawer = document.getElementById('run-drawer');
  const get = (id) => document.getElementById(id);
  const runButton = get('run-program');
  const stopButton = get('stop-program');
  const events = get('run-events');
  let program;
  let snapshot;
  let connected = false;
  let pending = false;
  let reconcileOnOpen = true;
  let timer;
  let renderedRunId;
  const eventNodes = new Map();

  function render() {
    const run = snapshot?.run;
    const active = run && !terminalStates.has(run.state);
    runButton.disabled = !program || !connected || pending || reconcileOnOpen || Boolean(active);
    stopButton.disabled = !connected || pending || reconcileOnOpen || !active || run.state === 'stopping';
    get('zero-connection').textContent = connected ? 'Connected' : snapshot ? 'Disconnected (stale status)' : 'Disconnected';
    get('pico-link').textContent = snapshot?.pico_link ?? 'unknown';
    get('run-state').textContent = run ? labels[run.state] ?? run.state : 'No run';
    get('run-position').textContent = run
      ? [run.program_id, run.run_id, run.step_path].filter(Boolean).join(' · ')
      : '';
    get('robot-execution').textContent = run?.robot_execution
      ? `${run.robot_execution.execution_id} · ${run.robot_execution.state}`
      : 'None';
    const failure = run?.error ? errorText(run.error) : '';
    if (get('run-failure').textContent !== failure) get('run-failure').textContent = failure;

    if (renderedRunId !== run?.run_id) {
      events.replaceChildren();
      eventNodes.clear();
      renderedRunId = run?.run_id;
    }
    const currentEvents = run?.events ?? [];
    const sequence = new Set(currentEvents.map(({seq}) => seq));
    for (const [seq, node] of eventNodes) {
      if (!sequence.has(seq)) {
        node.remove();
        eventNodes.delete(seq);
      }
    }
    for (const event of currentEvents) {
      if (eventNodes.has(event.seq)) continue;
      const item = document.createElement('li');
      item.value = event.seq;
      item.textContent = event.step_path ? `${event.message} · ${event.step_path}` : event.message;
      events.append(item);
      eventNodes.set(event.seq, item);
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
    reconcileOnOpen = false;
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
      if (drawer.open) timer = setTimeout(refresh, reconcileOnOpen ? 0 : 1000);
    }
  }

  function refresh() {
    if (drawer.open) void perform(current);
  }

  async function change(path, options, lostReplyMessage) {
    const notice = get('run-notice');
    notice.textContent = '';
    try {
      const data = await request(path, {method: 'POST', ...options});
      if (data.error) {
        notice.textContent = errorText(data.error);
        await current();
      }
    } catch {
      notice.textContent = lostReplyMessage;
      await current();
    }
  }

  drawer.addEventListener('toggle', () => {
    reconcileOnOpen = true;
    clearTimeout(timer);
    render();
    refresh();
  });
  window.addEventListener('online', () => {
    reconcileOnOpen = true;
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
    }, 'Run reply was lost. Check current status before trying again.'));
  });
  stopButton.addEventListener('click', () => {
    if (stopButton.disabled) return;
    const id = encodeURIComponent(snapshot.run.run_id);
    void perform(() => change(`/api/runs/${id}/stop`, {}, 'Stop reply was lost. Check current status.'));
  });

  render();
  refresh();
  return (nextProgram) => {
    program = nextProgram;
    render();
  };
}
