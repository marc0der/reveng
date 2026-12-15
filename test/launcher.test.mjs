import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createLauncher, createRpc } from "../extensions/launcher.js";
import { createFakePi, createTimerSpy } from "./lib/fake-pi.mjs";

const REQUEST_CHANNEL = "subagents:rpc:v1:request";
const replyChannel = (requestId) => `subagents:rpc:v1:reply:${requestId}`;

const PENDING = Symbol("pending");

async function isPending(promise) {
  await new Promise((resolve) => setImmediate(resolve));
  return (await Promise.race([promise, Promise.resolve(PENDING)])) === PENDING;
}

function rpcWithSpiedTimers() {
  const pi = createFakePi();
  const timers = createTimerSpy();
  return { pi, timers, rpc: createRpc(pi, timers) };
}

describe("createLauncher options", () => {
  test("defaults the timers to the global timers", () => {
    const { timers } = createLauncher(createFakePi()).options;
    assert.equal(timers.setTimeout, setTimeout);
    assert.equal(timers.clearTimeout, clearTimeout);
  });

  test("defaults the time limits to 5000, 10000 and 2000 ms", () => {
    const { pingTimeoutMs, stopTimeoutMs, releaseMs } = createLauncher(createFakePi()).options;
    assert.deepEqual({ pingTimeoutMs, stopTimeoutMs, releaseMs }, {
      pingTimeoutMs: 5000,
      stopTimeoutMs: 10000,
      releaseMs: 2000,
    });
  });

  test("keeps every option it is given", () => {
    const timers = createTimerSpy();
    const given = { timers, pingTimeoutMs: 1, stopTimeoutMs: 2, releaseMs: 3 };
    assert.deepEqual(createLauncher(createFakePi(), given).options, given);
  });

  test("defaults an option that is undefined", () => {
    const given = { timers: undefined, pingTimeoutMs: undefined, stopTimeoutMs: undefined, releaseMs: undefined };
    assert.deepEqual(createLauncher(createFakePi(), given).options, createLauncher(createFakePi()).options);
  });

  test("keeps a time limit of 0", () => {
    const given = { pingTimeoutMs: 0, stopTimeoutMs: 0, releaseMs: 0 };
    const { pingTimeoutMs, stopTimeoutMs, releaseMs } = createLauncher(createFakePi(), given).options;
    assert.deepEqual({ pingTimeoutMs, stopTimeoutMs, releaseMs }, given);
  });

  test("makes its rpc use the timers it is given", async () => {
    const pi = createFakePi();
    const timers = createTimerSpy();
    const { rpc } = createLauncher(pi, { timers });
    const pending = rpc("ping", undefined, 123);
    assert.deepEqual(timers.timers.map((timer) => timer.ms), [123]);
    timers.fire(timers.timers[0]);
    assert.equal(await pending, undefined);
  });
});

describe("rpc request", () => {
  test("emits one version 1 request with its method and params on the request channel", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    const pending = rpc("spawn", { workflow: "/package/workflows/stage.js" }, 1000);
    assert.equal(pi.requests.length, 1);
    const [request] = pi.requests;
    assert.equal(request.version, 1);
    assert.equal(request.method, "spawn");
    assert.deepEqual(request.params, { workflow: "/package/workflows/stage.js" });
    assert.equal(typeof request.requestId, "string");
    assert.notEqual(request.requestId, "");
    timers.fire(timers.timers[0]);
    await pending;
  });

  test("gives each call its own request id", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    const pending = [rpc("ping", undefined, 1000), rpc("ping", undefined, 1000)];
    const [first, second] = pi.requests;
    assert.notEqual(first.requestId, second.requestId);
    for (const timer of timers.timers) timers.fire(timer);
    await Promise.all(pending);
  });

  test("arms its timer with the time limit it is given", async () => {
    const { timers, rpc } = rpcWithSpiedTimers();
    const pending = rpc("ping", undefined, 4321);
    assert.deepEqual(timers.timers.map((timer) => timer.ms), [4321]);
    timers.fire(timers.timers[0]);
    await pending;
  });
});

describe("rpc reply", () => {
  test("resolves with the reply to its request", async () => {
    const { pi, rpc } = rpcWithSpiedTimers();
    pi.answer("ping", () => ({ success: true, data: { methods: ["ping"] } }));
    const reply = await rpc("ping", undefined, 1000);
    assert.deepEqual(reply, {
      version: 1,
      requestId: pi.requests[0].requestId,
      method: "ping",
      success: true,
      data: { methods: ["ping"] },
    });
  });

  test("resolves a refusal as the reply, without throwing", async () => {
    const { pi, rpc } = rpcWithSpiedTimers();
    pi.answer("spawn", () => ({ success: false, error: { code: "invalid_params", message: "no" } }));
    const reply = await rpc("spawn", {}, 1000);
    assert.equal(reply.success, false);
    assert.deepEqual(reply.error, { code: "invalid_params", message: "no" });
  });

  test("resolves each concurrent call with the reply to its own request", async () => {
    const { pi, rpc } = rpcWithSpiedTimers();
    pi.answer("ping", () => ({ success: true, data: "pong" }));
    pi.answer("status", () => ({ success: true, data: "idle" }));
    const [ping, status] = await Promise.all([rpc("ping", undefined, 1000), rpc("status", undefined, 1000)]);
    assert.equal(ping.data, "pong");
    assert.equal(status.data, "idle");
  });

  test("resolves a reply that arrives while the request is still being emitted", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    pi.events.on(REQUEST_CHANNEL, ({ requestId }) => {
      pi.events.emit(replyChannel(requestId), { version: 1, requestId, success: true, data: "sync" });
    });
    const reply = await rpc("ping", undefined, 1000);
    assert.equal(reply.data, "sync");
    assert.equal(pi.listenerCount(replyChannel(reply.requestId)), 0);
    assert.deepEqual(timers.activeTimers(), []);
  });

  test("stays pending while no reply arrives and its time limit has not passed", async () => {
    const { timers, rpc } = rpcWithSpiedTimers();
    const pending = rpc("ping", undefined, 1000);
    assert.equal(await isPending(pending), true);
    timers.fire(timers.timers[0]);
    await pending;
  });

  test("resolves undefined at its time limit", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    const pending = rpc("ping", undefined, 1000);
    assert.equal(pi.requests.length, 1);
    timers.fire(timers.timers[0]);
    assert.equal(await pending, undefined);
  });

  test("ignores a reply that arrives after its time limit", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    const pending = rpc("ping", undefined, 1000);
    const { requestId } = pi.requests[0];
    timers.fire(timers.timers[0]);
    pi.events.emit(replyChannel(requestId), { version: 1, requestId, success: true });
    assert.equal(await pending, undefined);
  });
});

describe("rpc cleanup", () => {
  test("listens for the reply to its request only while it waits", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    pi.answer("ping", () => ({ success: true }));
    const pending = rpc("ping", undefined, 1000);
    const channel = replyChannel(pi.requests[0].requestId);
    assert.equal(pi.listenerCount(channel), 1);
    await pending;
    assert.equal(pi.listenerCount(channel), 0);
    assert.equal(pi.totalListenerCount(), 0);
    assert.deepEqual(timers.activeTimers(), []);
  });

  test("leaves no reply listener after its time limit", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    const pending = rpc("ping", undefined, 1000);
    const channel = replyChannel(pi.requests[0].requestId);
    assert.equal(pi.listenerCount(channel), 1);
    timers.fire(timers.timers[0]);
    await pending;
    assert.equal(pi.listenerCount(channel), 0);
    assert.equal(pi.totalListenerCount(), 0);
  });

  test("clears its timer when a reply arrives", async () => {
    const { pi, timers, rpc } = rpcWithSpiedTimers();
    pi.answer("ping", () => ({ success: true }));
    const pending = rpc("ping", undefined, 60000);
    assert.equal(timers.activeTimers().length, 1);
    await pending;
    assert.equal(timers.activeTimers().length, 0);
  });

  test("leaves no timer of the global timers pending after a reply", async () => {
    const pi = createFakePi();
    pi.answer("ping", () => ({ success: true }));
    const before = process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
    await createRpc(pi)("ping", undefined, 60000);
    const after = process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
    assert.equal(after, before);
  });

  test("resolves undefined at its time limit with the global timers", async () => {
    const pi = createFakePi();
    assert.equal(await createRpc(pi)("ping", undefined, 20), undefined);
    assert.equal(pi.totalListenerCount(), 0);
  });
});
