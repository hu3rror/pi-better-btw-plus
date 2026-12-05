import { describe, expect, test } from "bun:test";
import type { Agent, AgentOptions } from "@earendil-works/pi-agent-core";
import { ForkTurnRunner, type ForkUsageRecord, type TurnPhase } from "../srcs/fork-turn.ts";
import type { PromptPack } from "../srcs/prompt-pack.ts";
import type { RetryPolicy } from "../srcs/retry.ts";


type AgentBehavior =
  | { kind: "fail"; errorMessage: string; partialText?: string }
  | { kind: "succeed"; text?: string }
  | { kind: "abort" }
  | { kind: "throw"; error: Error };

interface AgentCall {
  kind: "prompt" | "continue";
  messagesAtStart: unknown[];
}

function makeFakeAgent(behaviors: AgentBehavior[]) {
  const listeners: Array<(event: any) => void> = [];
  const state: any = {
    messages: [],
    model: { id: "test-model", contextWindow: 128000 },
  };
  const calls: AgentCall[] = [];
  const held: Array<() => void> = [];
  let next = 0;
  let holdNextAttempt = false;
  let aborted = false;
  let transformContext: ((messages: any[]) => Promise<any[]>) | undefined;
  let lastContext: any[] | null = null;

  const emit = (event: any) => {
    for (const listener of listeners) listener(event);
  };

  const pushAssistant = (message: any) => {
    state.messages.push(message);
    emit({ type: "message_end", message });
  };

  const runBehavior = async (kind: "prompt" | "continue") => {
    calls.push({ kind, messagesAtStart: state.messages.slice() });
    if (holdNextAttempt) {
      holdNextAttempt = false;
      await new Promise<void>((resolve) => held.push(resolve));
    }
    if (transformContext) lastContext = await transformContext(state.messages.slice());
    const behavior = behaviors[Math.min(next, behaviors.length - 1)];
    next++;
    switch (behavior.kind) {
      case "fail": {
        const partialText = behavior.partialText ?? "";
        if (partialText) {
          emit({
            type: "message_update",
            assistantMessageEvent: { type: "text_delta", delta: partialText },
          });
        }
        pushAssistant({
          role: "assistant",
          content: partialText ? [{ type: "text", text: partialText }] : [],
          stopReason: "error",
          errorMessage: behavior.errorMessage,
        });
        break;
      }
      case "succeed":
        pushAssistant({
          role: "assistant",
          content: [{ type: "text", text: behavior.text ?? "ok" }],
          stopReason: "stop",
        });
        break;
      case "abort":
        pushAssistant({
          role: "assistant",
          content: [],
          stopReason: "aborted",
          errorMessage: "cancelled",
        });
        break;
      case "throw":
        throw behavior.error;
    }
  };

  return {
    state,
    calls,
    emit,
    holdNext: () => {
      holdNextAttempt = true;
    },
    releaseHeld: () => held.shift()?.(),
    get aborted() {
      return aborted;
    },
    get lastContext() {
      return lastContext;
    },
    setTransformContext: (fn?: (messages: any[]) => Promise<any[]>) => {
      transformContext = fn;
    },
    prompt: async (text: string) => {
      state.messages.push({ role: "user", content: text, timestamp: 1 });
      await runBehavior("prompt");
    },
    continue: () => runBehavior("continue"),
    subscribe: (listener: any) => {
      listeners.push(listener);
      return () => {};
    },
    abort: () => {
      aborted = true;
    },
  };
}

type FakeAgent = ReturnType<typeof makeFakeAgent>;


const DEFAULT_RETRY: RetryPolicy = { enabled: true, maxRetries: 3, baseDelayMs: 10 };
const PROMPT_PACK: PromptPack = {
  framing: "",
  focusAnchor: "focus: answer the latest user message only",
  laneReminders: {
    base: "base reminder for {{tool}}",
    escalated: "escalated reminder for {{tool}} ({{count}} attempts)",
    failedNote: "[btw] that call failed; read-only tools only",
    preamble: "read-only lane preamble",
  },
};

interface HarnessOptions {
  retryPolicy?: RetryPolicy;
  isReadOnlyLane?: () => boolean;
  isReadOnlyTool?: (name: string) => boolean;
  onUsage?: (record: ForkUsageRecord) => void;
}

function makeHarness(fake: FakeAgent, options: HarnessOptions = {}) {
  const phases: TurnPhase[] = [];
  const runner = new ForkTurnRunner({
    agentOptions: {
      streamFn: (() => {
        throw new Error("fake agent never streams");
      }) as any,
    },
    retryPolicy: options.retryPolicy ?? DEFAULT_RETRY,
    promptPack: PROMPT_PACK,
    isReadOnlyLane: options.isReadOnlyLane ?? (() => false),
    isReadOnlyTool: options.isReadOnlyTool ?? (() => true),
    onPhase: (phase) => phases.push(phase),
    onUsage: options.onUsage,
    agentFactory: (agentOptions: AgentOptions) => {
      fake.setTransformContext(agentOptions.transformContext);
      return fake as unknown as Agent;
    },
  });
  return { runner, phases, fake };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const phaseKinds = (phases: TurnPhase[]) => phases.map((p) => p.kind);
const retryWaits = (phases: TurnPhase[]) =>
  phases.filter(
    (p): p is Extract<TurnPhase, { kind: "retry-wait" }> => p.kind === "retry-wait",
  );
const lanes = (phases: TurnPhase[]) =>
  phases.filter((p): p is Extract<TurnPhase, { kind: "lane" }> => p.kind === "lane");
const streams = (phases: TurnPhase[]) =>
  phases.filter((p): p is Extract<TurnPhase, { kind: "stream" }> => p.kind === "stream");


describe("fork-turn: retry matrix (T1)", () => {
  test("a transient error retries via continue; retry-wait carries attempt/maxAttempts/delayMs", async () => {
    const fake = makeFakeAgent([
      { kind: "fail", errorMessage: "model overloaded" },
      { kind: "succeed", text: "recovered" },
    ]);
    const { runner, phases, fake: f } = makeHarness(fake);

    await runner.run("hello");

    expect(f.calls.map((c) => c.kind)).toEqual(["prompt", "continue"]);
    expect(phaseKinds(phases)).toEqual([
      "messages",
      "retry-wait",
      "messages",
      "messages",
      "turn-end",
    ]);
    const waits = retryWaits(phases);
    expect(waits).toHaveLength(1);
    expect(waits[0]).toMatchObject({
      attempt: 1,
      maxAttempts: 3,
      delayMs: 10,
      errorMessage: "model overloaded",
    });
    expect(f.state.messages.filter((m: any) => m.role === "user")).toHaveLength(1);
    expect(f.state.messages[f.state.messages.length - 1].stopReason).toBe("stop");
  });

  test("the failed assistant message is stripped before the retry (never re-sent)", async () => {
    const fake = makeFakeAgent([
      { kind: "fail", errorMessage: "503 Service Unavailable" },
      { kind: "succeed" },
    ]);
    fake.state.messages.push(
      { role: "user", content: "earlier", timestamp: 1 },
      {
        role: "assistant",
        content: [{ type: "text", text: "earlier reply" }],
        stopReason: "stop",
      },
    );
    const { runner, fake: f } = makeHarness(fake);

    await runner.run("hi");

    expect(f.calls).toHaveLength(2);
    const atContinue = f.calls[1].messagesAtStart as any[];
    expect(atContinue.some((m) => m.errorMessage === "503 Service Unavailable")).toBe(false);
    expect(atContinue.some((m) => m.role === "assistant" && m.stopReason === "stop")).toBe(true);
    expect(atContinue.filter((m) => m.role === "user")).toHaveLength(2);
  });

  test("budget exhausted: the final error stays in the transcript; waits show 1/2 then 2/2", async () => {
    const fake = makeFakeAgent([
      { kind: "fail", errorMessage: "still overloaded" },
      { kind: "fail", errorMessage: "still overloaded" },
      { kind: "fail", errorMessage: "still overloaded" },
    ]);
    const { runner, phases, fake: f } = makeHarness(fake, {
      retryPolicy: { enabled: true, maxRetries: 2, baseDelayMs: 1 },
    });

    await runner.run("hi");

    expect(f.calls.map((c) => c.kind)).toEqual(["prompt", "continue", "continue"]);
    const waits = retryWaits(phases);
    expect(waits.map((w) => w.attempt)).toEqual([1, 2]);
    expect(waits.map((w) => w.maxAttempts)).toEqual([2, 2]);
    expect(waits.map((w) => w.delayMs)).toEqual([1, 2]);
    const last = f.state.messages[f.state.messages.length - 1];
    expect(last.stopReason).toBe("error");
    expect(last.errorMessage).toBe("still overloaded");
  });

  test("a mid-stream failure streams its partial text, then surfaces the error as the final result", async () => {
    const fake = makeFakeAgent([
      { kind: "fail", errorMessage: "connection lost", partialText: "partial reply" },
      { kind: "fail", errorMessage: "connection lost", partialText: "partial reply 2" },
    ]);
    const { runner, phases, fake: f } = makeHarness(fake, {
      retryPolicy: { enabled: true, maxRetries: 1, baseDelayMs: 1 },
    });

    await runner.run("hi");

    expect(streams(phases).map((p) => p.delta)).toEqual([
      "partial reply",
      "partial reply 2",
    ]);
    expect(phaseKinds(phases)).toEqual([
      "stream",
      "messages",
      "retry-wait",
      "stream",
      "messages",
      "messages",
      "turn-end",
    ]);
    const last = f.state.messages[f.state.messages.length - 1];
    expect(last.stopReason).toBe("error");
    expect(last.errorMessage).toBe("connection lost");
  });

  test("context overflow never retries", async () => {
    const fake = makeFakeAgent([
      {
        kind: "fail",
        errorMessage: "This model's maximum context length is 128000 tokens",
      },
    ]);
    const { runner, phases, fake: f } = makeHarness(fake);

    await runner.run("hi");

    expect(f.calls.map((c) => c.kind)).toEqual(["prompt"]);
    expect(retryWaits(phases)).toEqual([]);
    const last = f.state.messages[f.state.messages.length - 1];
    expect(last.stopReason).toBe("error");
    expect(last.errorMessage).toContain("maximum context length");
  });

  test("an aborted turn never retries", async () => {
    const fake = makeFakeAgent([{ kind: "abort" }]);
    const { runner, phases, fake: f } = makeHarness(fake);

    await runner.run("hi");

    expect(f.calls.map((c) => c.kind)).toEqual(["prompt"]);
    expect(retryWaits(phases)).toEqual([]);
    expect(f.state.messages[f.state.messages.length - 1].stopReason).toBe("aborted");
  });

  test("a thrown attempt (real abort) propagates out of run() without retrying", async () => {
    const fake = makeFakeAgent([{ kind: "throw", error: new Error("Aborted") }]);
    const { runner, phases, fake: f } = makeHarness(fake);

    await expect(runner.run("hi")).rejects.toThrow("Aborted");

    expect(f.calls.map((c) => c.kind)).toEqual(["prompt"]);
    expect(retryWaits(phases)).toEqual([]);
    expect(phaseKinds(phases)).toEqual(["messages", "turn-end"]);
    expect(runner.isRunning).toBe(false);
  });

  test("enabled=false: single attempt, zero backoff (no retry-wait phases)", async () => {
    const fake = makeFakeAgent([{ kind: "fail", errorMessage: "overloaded" }]);
    const { runner, phases, fake: f } = makeHarness(fake, {
      retryPolicy: { enabled: false, maxRetries: 3, baseDelayMs: 100_000 },
    });

    const started = Date.now();
    await runner.run("hi");
    expect(Date.now() - started).toBeLessThan(1000);

    expect(f.calls.map((c) => c.kind)).toEqual(["prompt"]);
    expect(retryWaits(phases)).toEqual([]);
    expect(f.state.messages[f.state.messages.length - 1].errorMessage).toBe("overloaded");
  });

  test("cancel() during the backoff wait cancels it and surfaces the last error immediately", async () => {
    const fake = makeFakeAgent([
      { kind: "fail", errorMessage: "rate limit reached" },
      { kind: "succeed" },
    ]);
    const { runner, phases, fake: f } = makeHarness(fake, {
      retryPolicy: { enabled: true, maxRetries: 3, baseDelayMs: 600 },
    });

    const run = runner.run("hi");
    await tick();
    await tick();
    expect(runner.isRunning).toBe(true);
    const started = Date.now();
    runner.cancel();
    await run;

    expect(Date.now() - started).toBeLessThan(500);
    expect(f.calls.map((c) => c.kind)).toEqual(["prompt"]);
    expect(retryWaits(phases).map((w) => w.attempt)).toEqual([1]);
    const last = f.state.messages[f.state.messages.length - 1];
    expect(last.stopReason).toBe("error");
    expect(last.errorMessage).toBe("rate limit reached");
    expect(runner.isRunning).toBe(false);
  });

  test("features.retry=false arrives as an already-ANDed disabled policy (D11): zero backoff", async () => {
    const fake = makeFakeAgent([{ kind: "fail", errorMessage: "overloaded" }]);
    const { runner, phases, fake: f } = makeHarness(fake, {
      retryPolicy: { enabled: false, maxRetries: 3, baseDelayMs: 100_000 },
    });

    const started = Date.now();
    await runner.run("hi");
    expect(Date.now() - started).toBeLessThan(1000);

    expect(f.calls.map((c) => c.kind)).toEqual(["prompt"]);
    expect(retryWaits(phases)).toEqual([]);
  });
});


describe("fork-turn: lane enforcement (T1)", () => {
  test("violations: base reminder on the first, escalated + abort-after-inject on the second", async () => {
    const fake = makeFakeAgent([{ kind: "succeed", text: "ok" }]);
    fake.holdNext();
    const { runner, phases, fake: f } = makeHarness(fake, {
      isReadOnlyLane: () => true,
      isReadOnlyTool: () => false,
    });

    const run = runner.run("hi");
    await tick();
    f.emit({ type: "tool_execution_end", toolName: "bash", isError: true });
    f.emit({
      type: "message_end",
      message: { role: "assistant", content: [], stopReason: "stop" },
    });
    f.emit({ type: "tool_execution_end", toolName: "bash", isError: true });
    f.releaseHeld();
    await run;
    await tick();

    expect(lanes(phases).map((l) => l.count)).toEqual([1, 2]);
    expect(lanes(phases).map((l) => l.escalated)).toEqual([false, true]);
    expect(lanes(phases).map((l) => l.tool)).toEqual(["bash", "bash"]);
    const injected = (f.lastContext ?? []).filter((m: any) => m.role === "user");
    expect(
      injected.some((m: any) =>
        m.content.includes("escalated reminder for bash (2 attempts)"),
      ),
    ).toBe(true);
    expect(f.aborted).toBe(true);
  });

  test("several out-of-lane calls in one assistant response count once: base reminder, no abort", async () => {
    const fake = makeFakeAgent([{ kind: "succeed", text: "ok" }]);
    fake.holdNext();
    const { runner, phases, fake: f } = makeHarness(fake, {
      isReadOnlyLane: () => true,
      isReadOnlyTool: () => false,
    });

    const run = runner.run("hi");
    await tick();
    f.emit({
      type: "message_end",
      message: { role: "assistant", content: [], stopReason: "stop" },
    });
    f.emit({ type: "tool_execution_end", toolName: "bash", isError: true });
    f.emit({ type: "tool_execution_end", toolName: "bash", isError: true });
    f.releaseHeld();
    await run;
    await tick();

    expect(lanes(phases).map((l) => l.count)).toEqual([1]);
    expect(lanes(phases).map((l) => l.escalated)).toEqual([false]);
    const injected = (f.lastContext ?? []).filter((m: any) => m.role === "user");
    expect(
      injected.some((m: any) => m.content.includes("base reminder for bash")),
    ).toBe(true);
    expect(f.aborted).toBe(false);
  });
  test("per-turn lane state resets at the top of run()", async () => {
    const fake = makeFakeAgent([{ kind: "succeed" }, { kind: "succeed" }]);
    fake.holdNext();
    const { runner, phases, fake: f } = makeHarness(fake, {
      isReadOnlyLane: () => true,
      isReadOnlyTool: () => false,
    });

    const first = runner.run("first");
    await tick();
    f.emit({ type: "tool_execution_end", toolName: "bash", isError: true });
    f.emit({
      type: "message_end",
      message: { role: "assistant", content: [], stopReason: "stop" },
    });
    f.emit({ type: "tool_execution_end", toolName: "bash", isError: true });
    f.releaseHeld();
    await first;

    fake.holdNext();
    const second = runner.run("second");
    await tick();
    f.emit({ type: "tool_execution_end", toolName: "bash", isError: true });
    f.releaseHeld();
    await second;

    expect(lanes(phases).map((l) => l.count)).toEqual([1, 2, 1]);
    expect(lanes(phases).map((l) => l.escalated)).toEqual([false, true, false]);
  });

  test("a read-only tool error is not a lane violation", async () => {
    const fake = makeFakeAgent([{ kind: "succeed" }]);
    const { runner, phases, fake: f } = makeHarness(fake, {
      isReadOnlyLane: () => true,
      isReadOnlyTool: (name) => name === "read",
    });

    await runner.run("hi");
    f.emit({ type: "tool_execution_end", toolName: "read", isError: true });

    expect(lanes(phases)).toEqual([]);
  });
});


describe("fork-turn: run lifecycle (T1)", () => {
  test("isRunning is true while an attempt is in flight, false once the turn settles", async () => {
    const fake = makeFakeAgent([{ kind: "succeed" }]);
    fake.holdNext();
    const { runner, fake: f } = makeHarness(fake);

    const run = runner.run("hi");
    await tick();
    expect(runner.isRunning).toBe(true);
    f.releaseHeld();
    await run;
    expect(runner.isRunning).toBe(false);
  });

  test("cancel() also aborts an in-flight agent run", async () => {
    const fake = makeFakeAgent([{ kind: "succeed" }]);
    fake.holdNext();
    const { runner, fake: f } = makeHarness(fake);

    const run = runner.run("hi");
    await tick();
    runner.cancel();
    expect(f.aborted).toBe(true);
    f.releaseHeld();
    await run;
  });

  test("a run() while a turn is in flight is ignored (submit guard mirror)", async () => {
    const fake = makeFakeAgent([{ kind: "succeed" }]);
    fake.holdNext();
    const { runner, fake: f } = makeHarness(fake);

    const first = runner.run("first");
    await tick();
    await runner.run("second");
    expect(f.calls.map((c) => c.kind)).toEqual(["prompt"]);
    f.releaseHeld();
    await first;
    expect(f.calls.map((c) => c.kind)).toEqual(["prompt"]);
  });

  test("blank text is ignored", async () => {
    const fake = makeFakeAgent([{ kind: "succeed" }]);
    const { runner, fake: f } = makeHarness(fake);

    await runner.run("   ");

    expect(f.calls).toEqual([]);
  });
});

describe("fork-turn: getLastAssistantText", () => {
  test("skips the forked context and reads the side chat's own reply", () => {
    const fake = makeFakeAgent([]);
    fake.state.messages.push(
      { role: "user", content: "main lane question", timestamp: 1 },
      { role: "assistant", content: [{ type: "text", text: "main lane reply" }], stopReason: "stop" },
    );
    const { runner } = makeHarness(fake);
    expect(runner.getLastAssistantText()).toBeUndefined();
    fake.state.messages.push(
      { role: "assistant", content: [{ type: "text", text: "btw reply" }], stopReason: "stop" },
    );
    expect(runner.getLastAssistantText()).toBe("btw reply");
  });


  test("an error-stop assistant message returns its errorMessage", () => {
    const fake = makeFakeAgent([]);
    const { runner } = makeHarness(fake);
    fake.state.messages.push(
      { role: "assistant", content: [], stopReason: "error", errorMessage: "boom" },
    );
    expect(runner.getLastAssistantText()).toBe("boom");
  });
});


describe("fork-turn: usage reporting (pi appendUsage adoption)", () => {
  const makeUsage = (usage: Partial<ForkUsageRecord["usage"]> = {}) => ({
    input: 10,
    output: 20,
    cacheRead: 5,
    cacheWrite: 0,
    totalTokens: 35,
    cost: { input: 0.1, output: 0.2, cacheRead: 0.05, cacheWrite: 0, total: 0.35 },
    ...usage,
  });

  test("assistant message_end reports a usage record", () => {
    const records: ForkUsageRecord[] = [];
    const fake = makeFakeAgent([]);
    const { fake: f } = makeHarness(fake, {
      onUsage: (record) => records.push(record),
    });

    f.emit({
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "hi" }],
        stopReason: "stop",
        provider: "anthropic",
        model: "claude-test",
        usage: makeUsage(),
      },
    });

    expect(records).toEqual([
      {
        provider: "anthropic",
        model: "claude-test",
        usage: makeUsage(),
      },
    ]);
  });

  test("a fallback-served response reports the responseModel, matching pi's cost attribution", () => {
    const records: ForkUsageRecord[] = [];
    const fake = makeFakeAgent([]);
    const { fake: f } = makeHarness(fake, {
      onUsage: (record) => records.push(record),
    });

    f.emit({
      type: "message_end",
      message: {
        role: "assistant",
        content: [],
        stopReason: "stop",
        provider: "openrouter",
        model: "auto",
        responseModel: "anthropic/claude-sonnet-4.5",
        usage: {
          input: 1,
          output: 2,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 3,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      },
    });

    expect(records[0]?.model).toBe("anthropic/claude-sonnet-4.5");
  });

  test("toolResult message_end reports no usage record", () => {
    const records: ForkUsageRecord[] = [];
    const fake = makeFakeAgent([]);
    const { fake: f } = makeHarness(fake, {
      onUsage: (record) => records.push(record),
    });

    f.emit({
      type: "message_end",
      message: {
        role: "toolResult",
        content: [],
        toolCallId: "t1",
        toolName: "read",
        timestamp: 1,
      },
    });

    expect(records).toEqual([]);
  });

  test("an errored assistant message reports usage too, and the messages phase still fires", () => {
    const records: ForkUsageRecord[] = [];
    const fake = makeFakeAgent([]);
    const { phases, fake: f } = makeHarness(fake, {
      onUsage: (record) => records.push(record),
    });

    f.emit({
      type: "message_end",
      message: {
        role: "assistant",
        content: [],
        stopReason: "error",
        errorMessage: "boom",
        provider: "anthropic",
        model: "claude-test",
        usage: makeUsage(),
      },
    });

    expect(records).toHaveLength(1);
    expect(phaseKinds(phases)).toEqual(["messages"]);
  });
});
