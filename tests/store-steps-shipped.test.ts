// A step of the tasks file's layout that has shipped never changes. A Mac that
// already ran it never runs it again, so an edited step would leave files on
// some Macs different from new ones, and tasks would fail there only. The fix
// for a wrong step is a new step after it.
//
// This test holds a fingerprint of each step. A new step adds one line below.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { SCHEMA_STEPS } from "../src/store/db.ts";

const SHIPPED: readonly string[] = [
  "e9fdff785408770d82ca49d2e1868b863eaf21de63625579a9a5106817ec222a", // 1
  "b068e24fc7ce597f87836a8e150bc10662897554892c597a91759e3ddc2e9d5e", // 2
  "767e61ab2fcab6e93c385a67169463d15f56fad2e36d8fe4fddd5c0fda965c87", // 3
  "b747d48f0ad69c14417c02738865a8d33d5cb98d134491d93cf67aca4dc24e28", // 4
  "445424f4c538ec8bf2b642819289fd1cc8b573bb2a2c08a094dc8a5f0363de4e", // 5
  "61e3d708922168de3cce28c4611d2c1aa4295fce8be04db07dc899a55154fe76", // 6
  "8a8683ce44d78bd5a75aa0a9d29dd3733a0763a1452098204a7768ecd5514b6b", // 7
  "2e090f64e2f8e35f6e7d45f5c23486f6be2a596513298b518089a64529eaba28", // 8
  "3ba30d8f4ddc33db16a9eb2a74e7db7cab8355fc96683cb38cccac2bfcd40534", // 9
  "182eff901adefca63511d5ac76075e63bc6534a64180e84e70a10372dd758f3e", // 10
  "01a8a0cb755b14fb15e62b81734ee19a288958f680c819d92ec850f6b2f7c996", // 11: decisions (Batch 36)
  "e4e52d95f10e7f6e39d5a6ce78995909f9ed4a9c47ccd1a70db45048e9d59480", // 12: the person's answer through a session (Batch 37)
];

const fingerprint = (step: string) => createHash("sha256").update(step).digest("hex");

test("no layout step that has shipped is changed", () => {
  SHIPPED.forEach((hash, i) => {
    assert.ok(i < SCHEMA_STEPS.length, `step ${i + 1} is gone: a shipped step is never removed`);
    assert.equal(
      fingerprint(SCHEMA_STEPS[i]!),
      hash,
      `a shipped step changed (step ${i + 1}): put it back as it was and add a new step instead`,
    );
  });
});

test("every layout step has its fingerprint here", () => {
  for (let i = SHIPPED.length; i < SCHEMA_STEPS.length; i++) {
    assert.fail(`step ${i + 1} is new: add its fingerprint to SHIPPED in this test (${fingerprint(SCHEMA_STEPS[i]!)})`);
  }
});
