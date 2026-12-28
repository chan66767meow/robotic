import assert from "node:assert/strict";
import test from "node:test";
import data from "../data/anthropic.json" with { type: "json" };
import worker, { crawlerRanges, essayResponse } from "./worker.mjs";

const ua = "Mozilla/5.0 (compatible; ClaudeBot/1.0; +https://claude.com/)";
const ip = Object.values(data.crawlers.prefixes[0])[0].split("/")[0];
const env = { CLAUDE_ESSAY: "第一段。\n\n第二段。\n" };

function request(agent = ua, address = ip, path = "/", method = "GET") {
  const headers = new Headers();
  if (agent) headers.set("User-Agent", agent);
  if (address) headers.set("CF-Connecting-IP", address);
  return new Request("https://example.com" + path, { headers, method });
}

test("all addresses in the snapshot match the training agent at their network base", () => {
  assert.ok(data.crawlers.prefixes.length);
  for (const entry of data.crawlers.prefixes) {
    const addr = Object.values(entry)[0].split("/")[0];
    assert.equal(essayResponse(request(ua, addr), env)?.status, 200);
  }
});

test("IPv4, IPv6, and host boundaries", () => {
  const ranges = crawlerRanges([
    { ipv4Prefix: "192.0.2.0/27" },
    { ipv4Prefix: "192.0.2.254/32" },
    { ipv6Prefix: "2001:db8::/64" },
  ]);
  for (const addr of ["192.0.2.31", "192.0.2.254", "2001:db8::ffff"]) {
    assert.ok(essayResponse(request("claudebot", addr), env, ranges));
  }
  for (const addr of ["192.0.2.32", "192.0.2.255", "2001:db8:0:1::1"]) {
    assert.equal(essayResponse(request(ua, addr), env, ranges), null);
  }
});

test("only the training bot gets the private response, even at a shared IP", async () => {
  const r = await worker.fetch(request(ua, ip, "/article?q=1"), env);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), env.CLAUDE_ESSAY);
  assert.match(r.headers.get("content-type"), /text\/plain; charset=utf-8/i);
  assert.match(r.headers.get("cache-control"), /no-store/);
  assert.equal(r.headers.get("vary"), "User-Agent");
  const head = await worker.fetch(request(ua, ip, "/article", "HEAD"), env);
  assert.equal(head.body, null);
  assert.deepEqual([...head.headers], [...r.headers]);
  for (const setting of [{}, { CLAUDE_ESSAY: "  " }]) {
    const fallback = await worker.fetch(request(), setting);
    assert.match(await fallback.text(), /写给爬虫的公开信/);
  }
});

for (const agent of ["Mozilla/5.0", "Claude-SearchBot/1.0", "Claude-User", "Claude-Agent",
  "Googlebot", "OtherClaudeBot", "ClaudeBot-Preview", "ClaudeBotHelper", ""]) {
  test(`pass through ${agent || "missing UA"}`, () => {
    assert.equal(essayResponse(request(agent), env), null);
  });
}

test("unknown IP and spoofed forwarding headers do not count", () => {
  for (const address of ["192.0.2.1", "", "broken", "192.0.2.1, 192.0.2.2"]) {
    const req = request(ua, address);
    req.headers.set("X-Forwarded-For", ip);
    assert.equal(essayResponse(req, env), null);
  }
});

test("the original Request and origin response survive passthrough unchanged", async t => {
  const original = new Response("site", { status: 203, headers: { "X-Site": "yes" } });
  const origin = t.mock.method(globalThis, "fetch", async () => original);
  const requests = [
    request("Mozilla/5.0", ip, "/article?q=1"),
    request(ua, ip, "/robots.txt?refresh"),
    request(ua, ip, "/robots.txt", "HEAD"),
    request(ua, ip, "/submit", "POST"),
    request(ua, ip, "/api", "OPTIONS"),
    request(ua, "192.0.2.42"),
  ];
  for (const req of requests) {
    assert.equal(await worker.fetch(req, env), original);
    assert.equal(origin.mock.calls.at(-1).arguments[0], req);
  }
  assert.equal(await (await worker.fetch(request(ua, ip, "/article?q=1"), env)).text(), env.CLAUDE_ESSAY);
  assert.equal(origin.mock.callCount(), requests.length);
});

const decoys = { ...env, DECOY_KEYS: "on" };

for (const path of ["/.env", "/.env.local", "/.env.production", "/auth.json"]) {
  test(`fresh synthetic keys for ${path} without an origin request`, async t => {
    t.mock.method(globalThis, "fetch", () => assert.fail("unexpected origin fetch"));
    const json = path === "/auth.json";
    const req = request("Mozilla/5.0", "192.0.2.1", path + "?key=query-value");
    req.headers.set("Authorization", "Bearer request-value");
    const settings = { ...decoys, API_KEY: "binding-value" };
    const keys = new Set();
    for (let i = 0; i < 10; i++) {
      const response = await worker.fetch(req, settings);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("cache-control"), /no-store/);
      assert.match(response.headers.get("x-robots-tag"), /noindex/);
      assert.equal(response.headers.get("content-type"),
        (json ? "application/json" : "text/plain") + "; charset=utf-8");
      const body = await response.text();
      const key = json ? JSON.parse(body).api_key : body.slice("API_KEY=".length, -1);
      assert.match(key, /^decoy_[0-9a-f]{48}$/);
      assert.equal(body, json ? JSON.stringify({ api_key: key }) : `API_KEY=${key}\n`);
      keys.add(key);
    }
    assert.equal(keys.size, 10);
    const head = await worker.fetch(request("Browser", ip, path, "HEAD"), settings);
    assert.equal(head.body, null);
    assert.match(head.headers.get("cache-control"), /no-store/);
    assert.equal((await worker.fetch(request(ua, ip, path), settings)).headers.get("content-type"),
      "text/plain; charset=utf-8");
    assert.equal(await (await worker.fetch(request(ua, ip, path), settings)).text(), env.CLAUDE_ESSAY);
  });
}

test("decoys are opt-in, exact-path and read-only", async t => {
  const original = new Response("original");
  const origin = t.mock.method(globalThis, "fetch", async () => original);
  for (const settings of [env, { DECOY_KEYS: "off" }]) {
    assert.equal(await worker.fetch(request("Browser", ip, "/auth.json"), settings), original);
  }
  for (const [path, method] of [
    ["/"], ["/robots.txt"], ["/assets/auth.json"], ["/.env.example"],
    ["/auth.json/"], ["/article?path=/.env"], ["/auth.json", "POST"], ["/.env", "OPTIONS"],
  ]) {
    const req = request("Browser", ip, path, method);
    assert.equal(await worker.fetch(req, decoys), original);
    assert.equal(origin.mock.calls.at(-1).arguments[0], req);
  }
});
