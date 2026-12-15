const RPC_REQUEST_CHANNEL = "subagents:rpc:v1:request";
const RPC_REPLY_CHANNEL_PREFIX = "subagents:rpc:v1:reply:";

export function createFakePi() {
  const listeners = new Map();
  const answers = new Map();

  function replyTo(request) {
    const answer = answers.get(request.method);
    const reply = answer?.(request);
    if (reply === undefined) return;
    const { requestId, method } = request;
    queueMicrotask(() => {
      pi.events.emit(`${RPC_REPLY_CHANNEL_PREFIX}${requestId}`, { version: 1, requestId, method, ...reply });
    });
  }

  const pi = {
    requests: [],
    entries: [],
    commands: new Map(),
    renderers: new Map(),
    handlers: new Map(),

    events: {
      on(channel, handler) {
        const handlers = listeners.get(channel) ?? new Set();
        handlers.add(handler);
        listeners.set(channel, handlers);
        return () => handlers.delete(handler);
      },
      emit(channel, data) {
        if (channel === RPC_REQUEST_CHANNEL) {
          pi.requests.push(data);
          replyTo(data);
        }
        for (const handler of [...(listeners.get(channel) ?? [])]) handler(data);
      },
    },

    on(event, handler) {
      pi.handlers.set(event, [...(pi.handlers.get(event) ?? []), handler]);
    },
    registerCommand(name, options) {
      pi.commands.set(name, options);
    },
    registerEntryRenderer(type, renderer) {
      pi.renderers.set(type, renderer);
    },
    appendEntry(type, data) {
      pi.entries.push({ type, data });
    },

    answer(method, respond) {
      answers.set(method, respond);
    },
    listenerCount(channel) {
      return listeners.get(channel)?.size ?? 0;
    },
    totalListenerCount() {
      return [...listeners.values()].reduce((total, handlers) => total + handlers.size, 0);
    },
  };
  return pi;
}

export function createTimerSpy() {
  const timers = [];
  return {
    timers,
    setTimeout(callback, ms) {
      const timer = { callback, ms, active: true };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      timer.active = false;
    },
    fire(timer) {
      timer.active = false;
      timer.callback();
    },
    activeTimers() {
      return timers.filter((timer) => timer.active);
    },
  };
}
