import { realpathSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

const base = "https://api.allocate.network/v1";
const usage = "node scripts/recursive.mjs targets | run [--agent NAME] [--repo OWNER/REPO] | watch SESSION [--turn ID] [--after N] | send SESSION | steer SESSION | answer SESSION --question ID | stop SESSION | remember. Supply text on stdin. Options: --request-id ID, --quiet, --timeout SECONDS.";
const sessionId = /^rc-[a-z0-9]{8,40}$/;
const turnId = /^tt_[a-f0-9]{20}$/;
const fail = (message, code = 1) => { throw Object.assign(new Error(message), { exitCode: code }); };

async function brief(input, key) {
  if (input.isTTY) fail("Pipe the authorized text on stdin.");
  let size = 0;
  const chunks = [];
  for await (const chunk of input) {
    size += Buffer.byteLength(chunk);
    if (size > 990_000) fail("Narrow the context. The request exceeds the size limit.");
    chunks.push(Buffer.from(chunk));
  }
  const message = Buffer.concat(chunks).toString("utf8").trim();
  if (!message || message.includes(key) || /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-proj-|AKIA)[a-zA-Z0-9_-]{16,}/.test(message))
    fail("Provide a nonempty brief free of credentials.");
  return message;
}

async function request(path, key, body, id, wait = 30_000) {
  const json = body && JSON.stringify(body);
  if (json && Buffer.byteLength(json) > 1_000_000) fail("Narrow the context. The encoded request exceeds 1 MB.");
  const response = await fetch(base + path, {
    method: body ? "POST" : "GET", body: json, redirect: "error",
    signal: AbortSignal.timeout(wait),
    headers: {
      authorization: "Bearer " + key,
      accept: path.includes("/events?") ? "application/x-ndjson" : "application/json",
      ...(body && { "content-type": "application/json" }),
      ...(id && { "idempotency-key": id })
    }
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const why = data.limit ?? data.error?.message ?? data.error ?? "Request refused";
    fail("HTTP " + response.status + " " + JSON.stringify(why).replaceAll(key, "[redacted]"), response.status === 429 ? 4 : 1);
  }
  return response;
}

async function* pages(response) {
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) {
    yield await response.json();
    return;
  }
  const input = Readable.fromWeb(response.body);
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) if (line.trim()) yield JSON.parse(line);
  } finally {
    lines.close();
    input.destroy();
  }
}

async function follow(key, session, turn, cursor, seconds, emit) {
  let after = cursor;
  const end = Date.now() + seconds * 1000;
  const path = "/remote/sessions/" + session;
  const open = new Set();
  let failures = 0;
  while (Date.now() < end) {
    const remaining = end - Date.now();
    const query = "/events?after=" + after + "&wait=" + Math.min(20, Math.ceil(remaining / 1000));
    try {
      const response = await request(path + query, key, undefined, undefined, Math.max(1, Math.min(30_000, remaining)));
      let read = false;
      for await (const page of pages(response)) {
        if (!Array.isArray(page.events) || !Number.isSafeInteger(page.next) || page.next < after) fail("Invalid event page. Resume from the last cursor.");
        read = true;
        failures = 0;
        let settled;
        for (const event of page.events) {
          if (event.turn !== turn || event.seq <= after || ["message.user", "queued"].includes(event.type)) continue;
          if (event.type === "request.opened") open.add(event.id);
          if (event.type === "request.resolved") open.delete(event.id);
          if (event.type === "turn.settled") { settled = event; continue; }
          emit(event);
        }
        after = page.next;
        emit({ type: "cursor", session, turn, after });
        if (open.size && (settled || !page.more)) {
          const current = (await (await request(path, key)).json()).session;
          if (current.turn === turn && current.openRequests > 0) {
            emit({ type: "waiting", session, turn, link: current.link, requests: [...open], recursiveDB: settled?.recursiveDB });
            return 3;
          }
          open.clear();
        }
        if (settled) {
          emit(settled);
          if (settled.state !== "completed") return 1;
          if (!["loaded", "empty"].includes(settled.recursiveDB?.status)) fail("RecursiveDB status unconfirmed. Check the session before relying on the result.");
          return 0;
        }
        if (!page.more && page.state && page.state !== "running") fail("No matching settlement. Replay the turn from cursor 0.");
      }
      if (!read) throw new Error("Stream ended early");
    } catch (error) {
      if (error.exitCode) throw error;
      if (Date.now() >= end) break;
      if (++failures > 3) fail("Stream disconnected. Resume with watch and the last cursor.", 2);
      await new Promise(resolve => setTimeout(resolve, 250 * failures));
    }
  }
  fail("Watch timed out. The turn may still be running. Resume with watch.", 2);
}

export async function main(args, input = process.stdin, key = process.env.ALLOCATE_API_KEY, write = console.log) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    agent: { type: "string" }, question: { type: "string" }, repo: { type: "string" }, turn: { type: "string" }, after: { type: "string" },
    "request-id": { type: "string" }, timeout: { type: "string" }, quiet: { type: "boolean" }, help: { type: "boolean" }
  } });
  if (values.help || !args.length) { write(usage); return 0; }
  const [action, sid] = positionals;
  const needsSession = ["watch", "send", "steer", "answer", "stop"].includes(action);
  if (!(needsSession || ["run", "targets", "remember"].includes(action)) ||
      positionals.length !== (needsSession ? 2 : 1) || (needsSession && !sessionId.test(sid)) ||
      (action === "answer" ? !/^[a-zA-Z0-9_-]{1,128}$/.test(values.question ?? "") : values.question !== undefined) ||
      (action !== "run" && (values.agent !== undefined || values.repo !== undefined)) ||
      (action !== "watch" && (values.turn !== undefined || values.after !== undefined))) fail(usage);
  if (!key?.trim()) fail("Set ALLOCATE_API_KEY in the host secret store.");
  if (args.some(arg => arg.includes(key))) fail("Keep credentials out of arguments.");
  const emit = (value) => {
    if (values.quiet && ["answer.delta", "cursor"].includes(value.type)) return;
    write(JSON.stringify(value).replaceAll(key, "[redacted]"));
  };
  const id = values["request-id"] ?? randomUUID();
  const after = Number(values.after ?? 0);
  const seconds = Number(values.timeout ?? 1800);
  if (!/^[a-zA-Z0-9_.:-]{1,128}$/.test(id) || id.includes(key) || !Number.isSafeInteger(after) || after < 0 ||
      !Number.isInteger(seconds) || seconds < 1 || seconds > 86400 || (values.turn !== undefined && !turnId.test(values.turn))) fail(usage);
  const get = async (path, body, token) => (await request(path, key, body, token)).json();
  const path = "/remote/sessions" + (sid ? "/" + sid : "");
  if (action === "stop") {
    const result = await get(path + "/stop", {});
    emit(result);
    return result.state === "running" ? 1 : 0;
  }
  if (action === "watch") {
    const { session } = await get(path);
    const turn = values.turn ?? session.turn;
    if (!turnId.test(turn)) fail("No turn to watch.");
    emit({ type: "session", session: sid, turn, link: session.link, after });
    return follow(key, sid, turn, session.openRequests > 0 ? 0 : after, seconds, emit);
  }
  if (action !== "remember") {
    const info = await get("/remote/targets" + (action === "targets" ? "" : "?agent=" + encodeURIComponent(values.agent ?? "")));
    if (action === "targets") { emit(info); return 0; }
    if (info.recursiveDB?.required !== true) fail("This endpoint has not confirmed required RecursiveDB guidance. No brief sent.");
    if (action === "run" && !info.targets.some(target => !values.agent || target.agent === values.agent)) fail("No matching target. Check targets for this key.");
  }
  const message = await brief(input, key);
  emit({ type: "request", requestId: id });
  if (action === "remember") {
    const rpc = await get("/db/main/mcp", { jsonrpc: "2.0", id, method: "tools/call", params: { name: "rdb_remember", arguments: { text: message, request_id: id } } });
    if (rpc.error || rpc.result?.isError || !rpc.result?.structuredContent?.source) fail("No lesson receipt. Check RecursiveDB suggestion permissions and reuse the same request ID if retrying.");
    emit({ type: "suggestion", ...rpc.result.structuredContent });
    return 0;
  }
  if (action === "run") {
    const { session, replayed, originalTurn } = await get(path, { message, agent: values.agent, repo: values.repo }, id);
    const turn = originalTurn ?? session.turn;
    if (!sessionId.test(session.id) || !turnId.test(turn)) fail("Missing session. Reconcile using this request ID.");
    emit({ type: "session", session: session.id, turn, link: session.link, replayed: Boolean(replayed) });
    return follow(key, session.id, turn, 0, seconds, emit);
  }
  let body = { message, mode: action === "steer" ? "steer" : "start" };
  if (action === "answer") {
    let answers;
    try { answers = JSON.parse(message); } catch { fail("Provide the user's answers as a JSON array."); }
    if (!Array.isArray(answers) || !answers.length) fail("An answer must contain at least one choice.");
    body = { questionId: values.question, answers };
  }
  const result = await get(path + "/turns", body, id);
  emit({ type: "session", ...result });
  if (action === "steer") return result.steered ? 0 : 1;
  if (!turnId.test(result.turn)) fail("Missing turn. Reconcile using this request ID.");
  return follow(key, sid, result.turn, 0, seconds, emit);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(JSON.stringify({ error: error.exitCode ? error.message : "Check connectivity and arguments. Use --help. Reuse the original request ID if a write was interrupted." }));
    process.exitCode = error.exitCode ?? 1;
  }
}
