import {t} from './i18n/index.js';

const historyLimit = 1000;
const eventLevels = {container_started: 'debug', container_finished: 'debug', failed: 'error'};
const localizedEvents = new Set(['accepted', 'stop_requested', 'cancelled', 'completed', 'estop']);
const formatTime = new Intl.DateTimeFormat(undefined, {timeStyle: 'medium'});

function createMessage(event) {
  const level = eventLevels[event.kind] ?? 'system';
  const item = document.createElement('li');
  item.dataset.level = level;

  const timestamp = Date.parse(event.timestamp);
  if (Number.isFinite(timestamp)) {
    const time = document.createElement('time');
    time.dateTime = event.timestamp;
    time.textContent = formatTime.format(timestamp);
    item.append(time);
  }

  const badge = document.createElement('span');
  badge.className = 'message-level';
  badge.dataset.i18n = `messages.${level}`;
  badge.textContent = t(badge.dataset.i18n);
  const detail = document.createElement('span');
  if (localizedEvents.has(event.kind) && !event.step_path) {
    detail.dataset.i18n = `messages.events.${event.kind}`;
    detail.textContent = t(detail.dataset.i18n);
  } else {
    detail.textContent = event.step_path ? `${event.message} · ${event.step_path}` : event.message;
  }
  item.append(badge, detail);
  return item;
}

export function setupMessagesPanel() {
  const list = document.getElementById('run-events');
  const filter = document.getElementById('message-filter');
  const clear = document.getElementById('clear-messages');
  let runId;
  let lastSequence = 0;

  function applyFilter(item) {
    item.hidden = filter.value !== 'all' && item.dataset.level !== filter.value;
  }

  filter.addEventListener('change', () => {
    for (const item of list.children) applyFilter(item);
    list.scrollTop = list.scrollHeight;
  });
  clear.addEventListener('click', () => {
    list.replaceChildren();
    clear.disabled = true;
  });

  function append(event) {
    const followLatest = list.scrollHeight - list.clientHeight - list.scrollTop < 4;
    const item = createMessage(event);
    applyFilter(item);
    list.append(item);
    if (list.childElementCount > historyLimit) list.firstElementChild.remove();
    clear.disabled = false;
    if (followLatest) list.scrollTop = list.scrollHeight;
  }

  return {
    update(run) {
      if (!run) return;
      if (runId !== run.run_id) {
        runId = run.run_id;
        lastSequence = 0;
      }

      for (const event of run.events) {
        if (event.seq <= lastSequence) continue;
        lastSequence = event.seq;
        append(event);
      }
    },
    diagnostic(error) {
      append({
        timestamp: new Date().toISOString(),
        kind: 'failed',
        message: [`${error.code}: ${error.message}`, error.step_path, error.robot_step_path]
          .filter(Boolean).join(' · '),
      });
    },
  };
}
