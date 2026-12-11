import {t} from './i18n/index.js';
import en from './i18n/locales/en.js';

const historyLimit = 1000;
const formatTime = new Intl.DateTimeFormat(undefined, {timeStyle: 'medium'});

function translatedElement(tag, key) {
  const element = document.createElement(tag);
  element.dataset.i18n = key;
  element.textContent = t(key);
  return element;
}

function localEvent(code, severity, context) {
  return {...context, code, severity, timestamp: new Date().toISOString()};
}

function createMessage(event) {
  const item = document.createElement('li');
  item.dataset.level = event.severity;
  const timestamp = Date.parse(event.timestamp);
  if (Number.isFinite(timestamp)) {
    const time = document.createElement('time');
    time.dateTime = event.timestamp;
    time.textContent = formatTime.format(timestamp);
    item.append(time);
  }

  const badge = translatedElement('span', `messages.${event.severity}`);
  badge.className = 'message-level';
  const translated = Object.hasOwn(en.messageEvents, event.code);
  const summary = translated
    ? translatedElement('span', `messageEvents.${event.code}`)
    : document.createElement('span');
  if (!translated) summary.textContent = event.message;
  item.append(badge, summary);

  const technical = [event.error_code, event.step_path, event.robot_step_path].filter(Boolean);
  if (technical.length) item.append(` · ${technical.join(' · ')}`);

  // Keep the original payload available alongside the translated summary.
  if (event.seq !== undefined || event.message) {
    const {seq, code, message, run_id, robot_execution_id, step_path, robot_step_path, error_code, details} = event;
    const context = {seq, code, message, run_id, robot_execution_id, step_path, robot_step_path, error_code, details};
    const disclosure = document.createElement('details');
    const data = document.createElement('pre');
    data.textContent = JSON.stringify(
      Object.fromEntries(Object.entries(context).filter(([, value]) => value != null)), null, 2,
    );
    disclosure.append(translatedElement('summary', 'messages.details'), data);
    item.append(disclosure);
  }
  return item;
}

export function setupMessagesPanel() {
  const list = document.getElementById('run-events');
  const filter = document.getElementById('message-filter');
  const clear = document.getElementById('clear-messages');
  let hubInstance;
  let lastSequence = 0;
  let connected;
  let followLatest = true;

  function applyFilter(item) {
    item.hidden = filter.value !== 'all' && item.dataset.level !== filter.value;
  }

  function rememberScrollPosition() {
    if (list.clientHeight) {
      followLatest = list.scrollHeight - list.clientHeight - list.scrollTop < 4;
    }
  }

  function scrollToLatest() {
    if (followLatest) list.scrollTop = list.scrollHeight;
  }

  list.addEventListener('scroll', rememberScrollPosition);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(scrollToLatest).observe(list);
  }
  filter.addEventListener('change', () => {
    rememberScrollPosition();
    for (const item of list.children) applyFilter(item);
    scrollToLatest();
  });
  clear.addEventListener('click', () => {
    list.replaceChildren();
    clear.disabled = true;
    followLatest = true;
  });

  function append(events) {
    if (!events.length) return;
    rememberScrollPosition();
    const rows = events.map(createMessage);
    for (const row of rows) applyFilter(row);
    list.append(...rows);
    while (list.childElementCount > historyLimit) list.firstElementChild.remove();
    clear.disabled = false;
    if (rows.some(row => !row.hidden)) scrollToLatest();
  }

  return {
    update(feed) {
      if (typeof feed?.hub_instance_id !== 'string' || !Array.isArray(feed.events)) return;
      const arrivals = [];
      if (hubInstance !== feed.hub_instance_id) {
        if (hubInstance !== undefined) arrivals.push(localEvent('hub_restarted', 'warning'));
        hubInstance = feed.hub_instance_id;
        lastSequence = 0;
      }
      for (const event of feed.events) {
        if (!Number.isSafeInteger(event.seq) || event.seq <= lastSequence) continue;
        if (lastSequence && event.seq > lastSequence + 1) {
          arrivals.push(localEvent('history_gap', 'warning'));
        }
        lastSequence = event.seq;
        arrivals.push(event);
      }
      append(arrivals);
    },
    connection(isConnected) {
      if (isConnected === undefined || connected === isConnected) return;
      if (connected !== undefined || !isConnected) {
        append([localEvent(isConnected ? 'hub_reconnected' : 'hub_disconnected', isConnected ? 'info' : 'warning')]);
      }
      connected = isConnected;
    },
    diagnostic(error) {
      append([localEvent('request_failed', 'error', {
        message: error.message,
        error_code: error.code,
        step_path: error.step_path,
        robot_step_path: error.robot_step_path,
      })]);
    },
  };
}
