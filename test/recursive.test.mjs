import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { main } from "../skills/recursive/scripts/recursive.mjs";

const key = "test-key-for-local-fixtures";
const id = "rc-0123456789abcdef";
const turn = "tt_0123456789abcdef0123";
const session = { id, turn, link: "https://allocate.network/test/session", openRequests: 0 };
const targets = { targets: [{ agent: "code" }], recursiveDB: { required: true } };
const loaded = { status: "loaded", lessons: [{ id: "lrn_123", revision: 4 }] };
const empty = { status: "empty", lessons: [] };
const settled = { type: "turn.settled", seq: 8, turn, state: "completed", recursiveDB: loaded };
const end = { events: [settled], next: 8, more: false };

function setup(t, route) {
  const sent = [];
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, "https://api.allocate.network");
    assert.equal(init.headers.authorization, "Bearer " + key);
    assert.equal(init.redirect, "error");
    assert.ok(!url.includes(key) && !init.body?.includes(key));
    const req = { path: parsed.pathname.slice(3), method: init.method, query: parsed.searchParams, body: init.body && JSON.parse(init.body), headers: init.headers };
    sent.push(req);
    const result = await route(req, sent.length);
    return result instanceof Response ? result : Response.json(result);
  });
  const run = (args, message = "Decide how to meet this goal", secret = key) =>
    main(args, Readable.from([message]), secret, line => {
      assert.ok(!line.includes(key));
      seen.push(JSON.parse(line));
    });
  return { sent, seen, run };
}

function stream(pages, segmented = false) {
  const bytes = new TextEncoder().encode(pages.map(page => JSON.stringify(page) + "\n").join(""));
  const body = new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += segmented ? 7 : bytes.length) controller.enqueue(bytes.slice(i, i + (segmented ? 7 : bytes.length)));
      controller.close();
    }
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson; charset=utf-8" } });
}

test("1,200 simulated interactions preserve the brief, isolate turns and report the real outcome", async t => {
  const clients = ["editor", "terminal", "headless CI", "trusted chat backend", "project assistant", "automation"];
  const briefs = [
    "Compare the bids, weighting delivery date above cost.",
    "Trace this regression. Keep the working tree unchanged.",
    "Which product decision explains this change? Cite the evidence.",
    "Suggest two experiments under the budget.",
    "Organize these notes for a bilingual audience. Caffè ☕"
  ];
  const modes = ["stream", "split UTF-8", "poll", "replay"];
  const cases = ["new", "guided", "question", "answered", "error", "interrupted", "unavailable", "missing receipt", "quota", "denied"];
  let scenario, mode, brief, calls;
  const { run, seen, sent } = setup(t, req => {
    if (req.path === "/remote/targets") return scenario === "denied" ? Response.json({}, { status: 403 }) : targets;
    if (req.path === "/remote/sessions") {
      assert.equal(req.body.message, brief);
      assert.ok(req.headers["idempotency-key"]);
      return scenario === "quota" ? Response.json({ limit: { code: "key_live_limit" } }, { status: 429 }) : { session, replayed: mode === "replay" };
    }
    if (req.path === "/remote/sessions/" + id) return { session: { ...session, openRequests: scenario === "question" ? 1 : 0 } };
    assert.equal(req.path, "/remote/sessions/" + id + "/events");
    const after = Number(req.query.get("after"));
    const first = { events: [
      { ...settled, seq: 1, turn: "older" },
      { type: "message.user", seq: 2, turn, text: "do not echo" },
      { type: "answer.delta", seq: 3, turn, text: "Working ☕" }
    ], next: 4, more: false };
    const last = { ...settled };
    if (scenario === "new") last.recursiveDB = empty;
    if (scenario === "missing receipt") delete last.recursiveDB;
    if (scenario === "unavailable") last.recursiveDB = { status: "unavailable", lessons: [] };
    if (["error", "unavailable", "interrupted"].includes(scenario)) last.state = scenario === "interrupted" ? "interrupted" : "error";
    const question = { type: "request.opened", turn, kind: "question", id: "r1", seq: 5 };
    const events = scenario === "question" ? [question] : [
      ...(scenario === "answered" ? [question, { type: "request.resolved", turn, id: "r1", seq: 6 }] : []),
      { type: "answer", text: "Final ✓", repair: true, seq: 7, turn }, last
    ];
    const final = { events, next: events.at(-1).seq, more: false };
    assert.ok(++calls <= 2);
    if (mode === "poll" || mode === "replay") {
      assert.equal(after, calls === 1 ? 0 : 4);
      return after === 0 ? first : final;
    }
    return stream([first, final], mode === "split UTF-8");
  });
  let count = 0;
  for (const client of clients) for (const goal of briefs) for (mode of modes) for (scenario of cases) {
    brief = client + " · " + goal;
    seen.length = sent.length = calls = 0;
    const code = await run(["run"], brief).catch(error => {
      assert.ok(error.exitCode, error.message);
      return error.exitCode;
    });
    const expected = { question: 3, denied: 1, quota: 4, error: 1, interrupted: 1, unavailable: 1, "missing receipt": 1 };
    assert.equal(code, expected[scenario] ?? 0, [mode, scenario, client].join(" "));
    assert.equal(sent.filter(req => req.method === "POST").length, scenario === "denied" ? 0 : 1);
    assert.ok(!JSON.stringify(seen).includes("do not echo"));
    assert.ok(!seen.some(event => event.turn === "older"));
    if (code === 0) {
      assert.equal(seen.find(event => event.type === "answer.delta").text, "Working ☕");
      assert.equal(seen.find(event => event.type === "answer").text, "Final ✓");
      assert.deepEqual(seen.at(-1).recursiveDB, scenario === "new" ? empty : loaded);
    }
    count++;
  }
  assert.equal(count, 1200);
});

test("refuses incomplete setup, untrusted IDs, key disclosure and an older service", async t => {
  const { run, sent } = setup(t, () => ({ targets: targets.targets }));
  await assert.rejects(run(["run"], "test", ""), /secret store/);
  await assert.rejects(run(["watch", "../other"]), /watch/);
  assert.equal(sent.length, 0);
  await assert.rejects(run(["run"], "private brief"), /No brief sent/);
  await assert.rejects(run(["remember"], "sensitive " + key), /credentials/);
  await assert.rejects(run(["remember"], "-----BEGIN PRIVATE KEY-----"), /credentials/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, "GET");
});

test("streams, loses transport and resumes without repeating the write or the delta", async t => {
  let reads = 0;
  const { run, sent, seen } = setup(t, req => {
    if (req.path === "/remote/targets") return targets;
    if (req.method === "POST") return { session };
    if (++reads === 1) return stream([{ events: [{ type: "answer.delta", turn, seq: 2, text: "a" }], next: 3 }]);
    assert.equal(req.query.get("after"), "3");
    if (reads === 2) throw new Error("disconnected");
    return end;
  });
  assert.equal(await run(["run", "--request-id", "durable-id", "--repo", "team/project"]), 0);
  assert.equal(sent.filter(req => req.method === "POST").length, 1);
  assert.equal(sent[1].headers["idempotency-key"], "durable-id");
  assert.equal(sent[1].body.repo, "team/project");
  assert.equal(seen.filter(event => event.type === "answer.delta").length, 1);
});

test("watch, steer, send and stop preserve one session and never create another", async t => {
  const { run, sent } = setup(t, req => {
    if (req.path === "/remote/targets") return targets;
    if (req.path.endsWith("/events")) return end;
    if (req.path.endsWith("/turns")) return { session: id, turn, steered: req.body.mode === "steer" };
    if (req.path.endsWith("/stop")) return { session: id, state: "interrupted" };
    return { session };
  });
  assert.equal(await run(["watch", id, "--after", "7", "--turn", turn]), 0);
  assert.equal(sent[1].query.get("after"), "7");
  assert.equal(await run(["steer", id]), 0);
  assert.equal(await run(["send", id]), 0);
  assert.equal(await run(["stop", id]), 0);
  assert.deepEqual(sent.filter(req => req.method === "POST").map(req => req.body.mode), ["steer", "start", undefined]);
  assert.ok(!sent.some(req => req.path === "/remote/sessions"));
});

test("suggests only the authorized text for review using an idempotent RecursiveDB call", async t => {
  const { run, seen, sent } = setup(t, () => ({ result: { isError: false, structuredContent: { source: "s1", review: [{ id: "r1", status: "pending" }] } } }));
  assert.equal(await run(["remember", "--request-id", "r-1"], "Use metric units."), 0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, "/db/main/mcp");
  assert.deepEqual(sent[0].body.params, { name: "rdb_remember", arguments: { text: "Use metric units.", request_id: "r-1" } });
  assert.equal(seen.at(-1).review[0].status, "pending");
});

test("a settled question still needs a person and the reply gets its own turn", async t => {
  const { run, seen, sent } = setup(t, req => {
    if (req.path === "/remote/targets") return targets;
    if (req.path.endsWith("/turns")) return { session: id, turn: "tt_2222256789abcdef0123" };
    if (req.path.endsWith("/events")) {
      if (sent.some(r => r.path.endsWith("/turns"))) return { ...end, events: [{ ...settled, turn: "tt_2222256789abcdef0123" }] };
      return { ...end, events: [{ type: "request.opened", kind: "question", seq: 7, turn, id: "qst_1" }, settled] };
    }
    return { session: { ...session, openRequests: 1 } };
  });
  assert.equal(await run(["run"]), 3);
  assert.equal(seen.at(-1).type, "waiting");
  assert.equal(sent.filter(req => req.method === "POST").length, 1);
  const answers = [{ id: "q1", selected: ["cm"] }];
  assert.equal(await run(["answer", id, "--question", "qst_1"], JSON.stringify(answers)), 0);
  assert.deepEqual(sent.find(req => req.path.endsWith("/turns")).body, { questionId: "qst_1", answers });
});

test("a later turn cannot replace the original result when a create response is lost", async t => {
  const later = "tt_123456789abcdef01234";
  const { run, seen } = setup(t, req => {
    if (req.path === "/remote/targets") return targets;
    if (req.method === "POST") return { session: { ...session, turn: later }, replayed: true, originalTurn: turn };
    return { ...end, events: [{ ...settled, seq: 3 }, { ...settled, state: "error", turn: later }] };
  });
  assert.equal(await run(["run", "--request-id", "same-write"]), 0);
  assert.equal(seen.at(-1).turn, turn);
  assert.ok(seen.every(value => value.turn !== later));
});

test("an open question prevents success even at a page boundary", async t => {
  const { run, seen, sent } = setup(t, req => {
    if (req.path === "/remote/targets") return targets;
    if (req.method === "POST") return { session };
    if (req.path.endsWith("/events")) return { ...end, more: true, events: [{ type: "request.opened", seq: 4, turn, id: "qst_1", kind: "question" }, settled] };
    return { session: { ...session, openRequests: 1 } };
  });
  await assert.rejects(run(["run", "--agent", key]), /credentials/);
  assert.equal(sent.length, 0);
  assert.equal(await run(["run"]), 3);
  assert.equal(seen.at(-1).type, "waiting");
});
