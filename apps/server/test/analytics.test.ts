// 1.0.2 Control analytics: what gets recorded about demos, and what's kept from a location lookup.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanReferrer, cleanSource, leoMove, milestoneFor } from "../src/demo/visitRules";
import { placeFrom } from "../src/geo";

const ID = "3f2c9a10-1b2c-4d5e-8f90-a1b2c3d4e5f6";

test("demo link tags are cleaned; 'start' and junk aren't tags", () => {
  assert.equal(cleanSource("Portfolio"), "portfolio");
  assert.equal(cleanSource(" linked-in! "), "linked-in");
  assert.equal(cleanSource("1"), null);
  assert.equal(cleanSource(""), null);
  assert.equal(cleanSource(42), null);
  assert.equal(cleanSource("x".repeat(50))?.length, 30);
});

test("only the linking site's host name is kept", () => {
  assert.equal(cleanReferrer("https://www.chipmullins.com/projects?secret=1#x"), "chipmullins.com");
  assert.equal(cleanReferrer("not a url"), null);
  assert.equal(cleanReferrer(undefined), null);
});

test("a demo visitor's requests map to what they tried", () => {
  assert.equal(milestoneFor("POST", `/conversations/${ID}/messages`, {}, { body: "hi" }), "message");
  assert.equal(milestoneFor("POST", `/conversations/${ID}/messages`, {}, { game: { kind: "ttt" } }), "game");
  assert.equal(milestoneFor("POST", `/conversations/${ID}/messages/${ID}/move`, {}, { square: 3 }), "game");
  assert.equal(milestoneFor("PUT", `/conversations/${ID}/messages/${ID}/reactions/%F0%9F%94%A5`, {}, null), "reaction");
  assert.equal(milestoneFor("POST", `/conversations/${ID}/attachments`, { voice: "1" }, null), "voice");
  assert.equal(milestoneFor("GET", `/constellations/${ID}/nebulas`, {}, null), "nightOwls");
  assert.equal(milestoneFor("POST", "/campfire/campaigns/x/roll", {}, null), "campfire");
  assert.equal(milestoneFor("POST", "/calls", {}, null), "call");
  assert.equal(milestoneFor("POST", `/calls/${ID}/watch`, {}, null), "watch");
  assert.equal(milestoneFor("POST", `/constellations/${ID}/nebulas/${ID}/threads`, {}, { title: "Idea" }), "thread");
  // Take me there isn't trying anything yet.
  assert.equal(milestoneFor("POST", "/campfire/demo-try", {}, { key: "watch" }), null);
  assert.equal(milestoneFor("POST", "/demo/tried", {}, { key: "look" }), null);
  assert.equal(milestoneFor("GET", `/conversations/${ID}/messages`, {}, null), null);
  assert.equal(milestoneFor("GET", "/constellations", {}, null), null);
});

test("a location lookup keeps only the country code and region", () => {
  assert.deepEqual(
    placeFrom({ country: { iso_code: "US" }, subdivisions: [{ names: { en: "Kentucky" } }] }),
    { country: "US", region: "Kentucky" },
  );
  assert.deepEqual(placeFrom({ country: { iso_code: "SA" } }), { country: "SA", region: null });
  assert.equal(placeFrom({ country: { iso_code: "zz1" } }), null);
  assert.equal(placeFrom(null), null);
});

test("Leo takes a win, and leaves the board alone when it's full", () => {  assert.equal(leoMove(["X", "X", "", "O", "O", "", "", "", ""], "X"), 2);
  assert.equal(leoMove(["X", "O", "X", "O", "X", "O", "O", "X", "O"], "X"), null);
});
