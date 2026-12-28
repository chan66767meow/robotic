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
