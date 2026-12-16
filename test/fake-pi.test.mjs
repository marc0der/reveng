import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { describe, test } from "node:test";
import { createFakePi, createTimerSpy, customEntry, fakeContext } from "./lib/fake-pi.mjs";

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

describe("customEntry", () => {
  test("builds a custom session entry with a custom type and data", () => {
    assert.deepEqual(customEntry("reveng-result", { runId: "run-1" }), {
      type: "custom",
      customType: "reveng-result",
      data: { runId: "run-1" },
    });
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

  test("counts the handlers of every pi event, and no event bus listener", () => {
    const pi = createFakePi();
    assert.equal(pi.totalHandlerCount(), 0);
    pi.on("context", () => {});
    pi.on("agent_start", () => {});
    pi.on("context", () => {});
    pi.events.on("context", () => {});
    assert.equal(pi.totalHandlerCount(), 3);
  });
});

describe("createTimerSpy", () => {
  test("records each timer with its callback and delay, and keeps it active", () => {
    const spy = createTimerSpy();
    const callback = () => {};
    const timer = spy.setTimeout(callback, 250);
    assert.equal(spy.timers.length, 1);
    assert.equal(timer, spy.timers[0]);
    assert.equal(timer.callback, callback);
    assert.equal(timer.ms, 250);
    assert.equal(timer.active, true);
    assert.deepEqual(spy.activeTimers(), [timer]);
  });

  test("records that a timer was unreferenced, and returns the timer like node does", () => {
    const spy = createTimerSpy();
    const timer = spy.setTimeout(() => {}, 1);
    assert.equal(timer.unrefCalled, false);
    assert.equal(timer.unref(), timer);
    assert.equal(timer.unrefCalled, true);
    assert.equal(spy.timers[0].unrefCalled, true);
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

describe("fakeContext", () => {
  test("has no UI by default, and a UI when asked for one", () => {
    assert.equal(fakeContext().hasUI, false);
    assert.equal(fakeContext({ hasUI: true }).hasUI, true);
  });

  test("gives each context its own absolute working directory that holds a .git directory", () => {
    const first = fakeContext();
    const second = fakeContext();
    assert.notEqual(first.cwd, second.cwd);
    assert.ok(isAbsolute(first.cwd));
    assert.ok(statSync(join(first.cwd, ".git")).isDirectory());
  });

  test("gives each context its own session manager", () => {
    const first = fakeContext();
    assert.equal(typeof first.sessionManager, "object");
    assert.notEqual(first.sessionManager, fakeContext().sessionManager);
  });

  test("gives each session manager its own stable session id", () => {
    const first = fakeContext().sessionManager;
    const second = fakeContext().sessionManager;
    assert.equal(typeof first.getSessionId(), "string");
    assert.equal(first.getSessionId(), first.getSessionId());
    assert.notEqual(first.getSessionId(), second.getSessionId());
  });

  test("lists no session entries by default, and the entries it is given when asked", () => {
    const entries = [customEntry("reveng-result", { runId: "run-1" })];
    assert.deepEqual(fakeContext().sessionManager.getEntries(), []);
    assert.equal(fakeContext({ entries }).sessionManager.getEntries(), entries);
  });

  test("gives each context its own default list of session entries", () => {
    const first = fakeContext().sessionManager.getEntries();
    first.push(customEntry("x", {}));
    assert.deepEqual(fakeContext().sessionManager.getEntries(), []);
  });

  test("counts its abort calls, even when abort is called without the context", () => {
    const context = fakeContext();
    assert.equal(context.abortCount, 0);
    context.abort();
    const { abort } = context;
    abort();
    assert.equal(context.abortCount, 2);
  });

  test("counts the aborts of each context apart", () => {
    const first = fakeContext();
    const second = fakeContext();
    first.abort();
    assert.equal(second.abortCount, 0);
  });

  test("removes the working directories when the process exits", () => {
    const probe = `
      import { fakeContext } from ${JSON.stringify(new URL("./lib/fake-pi.mjs", import.meta.url).href)};
      process.stdout.write(fakeContext().cwd);
    `;
    const { stdout } = spawnSync(process.execPath, ["--input-type=module", "-e", probe], { encoding: "utf8" });
    assert.notEqual(stdout, "");
    assert.equal(existsSync(stdout), false);
  });
});
