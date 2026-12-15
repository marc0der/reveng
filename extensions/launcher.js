import { randomUUID } from "node:crypto";

const RPC_VERSION = 1;
const RPC_REQUEST_CHANNEL = "subagents:rpc:v1:request";
const RPC_REPLY_CHANNEL_PREFIX = "subagents:rpc:v1:reply:";

const GLOBAL_TIMERS = { setTimeout, clearTimeout };
const PING_TIMEOUT_MS = 5000;
const STOP_TIMEOUT_MS = 10000;
const RELEASE_MS = 2000;

export function createRpc(pi, timers = GLOBAL_TIMERS) {
  return function rpc(method, params, timeLimitMs) {
    return new Promise((resolve) => {
      const requestId = randomUUID();
      let timer;
      let stopListening;
      const settle = (reply) => {
        stopListening();
        timers.clearTimeout(timer);
        resolve(reply);
      };
      stopListening = pi.events.on(`${RPC_REPLY_CHANNEL_PREFIX}${requestId}`, settle);
      timer = timers.setTimeout(() => settle(undefined), timeLimitMs);
      pi.events.emit(RPC_REQUEST_CHANNEL, { version: RPC_VERSION, requestId, method, params });
    });
  };
}

export function createLauncher(pi, options = {}) {
  const resolved = {
    timers: options.timers ?? GLOBAL_TIMERS,
    pingTimeoutMs: options.pingTimeoutMs ?? PING_TIMEOUT_MS,
    stopTimeoutMs: options.stopTimeoutMs ?? STOP_TIMEOUT_MS,
    releaseMs: options.releaseMs ?? RELEASE_MS,
  };
  return { options: resolved, rpc: createRpc(pi, resolved.timers) };
}
