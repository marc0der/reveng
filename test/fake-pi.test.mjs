import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createFakePi, createTimerSpy } from "./lib/fake-pi.mjs";

const REQUEST_CHANNEL = "subagents:rpc:v1:request";

describe("createFakePi events", () => {
  test("delivers an emitted value to every handler of the channel", () => {
    const pi = createFakePi();
    const seen = [];
    pi.events.on("a", (data) => seen.push(["first", data]));
    pi.events.on("a", (data) => seen.push(["second", data]));
    pi.events.on("b", (data) => seen.push(["other", data]));
    pi.events.emit("a", 1);
    assert.deepEqual(seen, [["first", 1], ["second", 1]]);
  });

  test("stops delivering to a handler that unsubscribed", () => {
    const pi = createFakePi();
    const seen = [];
    const off = pi.events.on("a", (data) => seen.push(data));
    pi.events.emit("a", 1);
    off();
    pi.events.emit("a", 2);
    assert.deepEqual(seen, [1]);
  });

  test("counts the listeners of one channel and of all channels", () => {
    const pi = createFakePi();
    const off = pi.events.on("a", () => {});
    pi.events.on("a", () => {});
    pi.events.on("b", () => {});
    assert.equal(pi.listenerCount("a"), 2);
    assert.equal(pi.listenerCount("none"), 0);
    assert.equal(pi.totalListenerCount(), 3);
    off();
    assert.equal(pi.listenerCount("a"), 1);
    assert.equal(pi.totalListenerCount(), 2);
  });

  test("delivers an emit to the handlers present when it began, even if one removes another", () => {
    const pi = createFakePi();
    const seen = [];
    let offSecond;
    pi.events.on("a", () => {
      seen.push("first");
      offSecond();
    });
    offSecond = pi.events.on("a", () => seen.push("second"));
    pi.events.emit("a", 1);
    pi.events.emit("a", 2);
    assert.deepEqual(seen, ["first", "second", "first"]);
  });
});

describe("createFakePi rpc", () => {
  test("records a request emitted on the request channel and no other emit", () => {
    const pi = createFakePi();
    pi.events.emit("other", { method: "ping" });
    pi.events.emit(REQUEST_CHANNEL, { version: 1, requestId: "r1", method: "ping" });
    assert.deepEqual(pi.requests, [{ version: 1, requestId: "r1", method: "ping" }]);
  });

  test("replies to a request with the answer of its method, in the reply envelope", async () => {
    const pi = createFakePi();
    pi.answer("spawn", (request) => ({ success: true, data: { echoed: request.params } }));
    const replies = [];
    pi.events.on("subagents:rpc:v1:reply:r1", (reply) => replies.push(reply));
    pi.events.emit(REQUEST_CHANNEL, { version: 1, requestId: "r1", method: "spawn", params: 7 });
    assert.deepEqual(replies, []);
    await Promise.resolve();
    assert.deepEqual(replies, [
      { version: 1, requestId: "r1", method: "spawn", success: true, data: { echoed: 7 } },
    ]);
  });

  test("sends no reply for a method without an answer or whose answer returns undefined", async () => {
    const pi = createFakePi();
    pi.answer("ping", () => undefined);
    const replies = [];
    for (const requestId of ["r1", "r2"]) {
      pi.events.on(`subagents:rpc:v1:reply:${requestId}`, (reply) => replies.push(reply));
    }
    pi.events.emit(REQUEST_CHANNEL, { version: 1, requestId: "r1", method: "ping" });
    pi.events.emit(REQUEST_CHANNEL, { version: 1, requestId: "r2", method: "stop" });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(replies, []);
  });
});

describe("createFakePi recorders", () => {
  test("records appended entries in order", () => {
    const pi = createFakePi();
    pi.appendEntry("one", { a: 1 });
    pi.appendEntry("two", { b: 2 });
    assert.deepEqual(pi.entries, [
      { type: "one", data: { a: 1 } },
      { type: "two", data: { b: 2 } },
    ]);
  });

  test("records registered commands and entry renderers by name", () => {
    const pi = createFakePi();
    const handler = () => {};
    const renderer = () => {};
    pi.registerCommand("reveng-doctor", { description: "d", handler });
    pi.registerEntryRenderer("reveng-result", renderer);
    assert.deepEqual([...pi.commands], [["reveng-doctor", { description: "d", handler }]]);
    assert.deepEqual([...pi.renderers], [["reveng-result", renderer]]);
  });

  test("records the handlers of each pi event in registration order", () => {
    const pi = createFakePi();
    const first = () => {};
    const second = () => {};
    const other = () => {};
    pi.on("context", first);
    pi.on("agent_start", other);
    pi.on("context", second);
    assert.deepEqual(pi.handlers.get("context"), [first, second]);
    assert.deepEqual(pi.handlers.get("agent_start"), [other]);
  });
});

describe("createTimerSpy", () => {
  test("records each timer with its callback and delay, and keeps it active", () => {
    const spy = createTimerSpy();
    const callback = () => {};
    const timer = spy.setTimeout(callback, 250);
    assert.deepEqual(spy.timers, [{ callback, ms: 250, active: true }]);
    assert.deepEqual(spy.activeTimers(), [timer]);
  });

  test("never runs a callback by itself", () => {
    const spy = createTimerSpy();
    let calls = 0;
    spy.setTimeout(() => (calls += 1), 1);
    assert.equal(calls, 0);
  });

  test("deactivates a cleared timer", () => {
    const spy = createTimerSpy();
    const timer = spy.setTimeout(() => {}, 1);
    spy.clearTimeout(timer);
    assert.deepEqual(spy.activeTimers(), []);
    assert.equal(spy.timers.length, 1);
  });

  test("runs the callback of a fired timer once and deactivates it", () => {
    const spy = createTimerSpy();
    let calls = 0;
    const timer = spy.setTimeout(() => (calls += 1), 1);
    spy.fire(timer);
    assert.equal(calls, 1);
    assert.deepEqual(spy.activeTimers(), []);
  });
});
