// Run: node --test frontend/src/app/admin/knowledge/_components/group.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { changedFields, readFields } from "./group.ts";

const form = (entries) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.set(key, value);
  return data;
};
const base = { ministryId: "kastrat", name: "Kastrat", title: "", description: "Kajian", driveUrl: "https://drive.google.com/a", order: "2" };

test("form values are trimmed and typed", () => {
  const fields = readFields(form({ ...base, name: "  Kastrat ", hidden: "on" }));
  assert.equal(fields.name, "Kastrat");
  assert.equal(fields.order, 2);
  assert.equal(fields.hidden, true);
});

test("only changed fields are sent, including cleared and false values", () => {
  const current = readFields(form({ ...base, title: "Lama", hidden: "on" }));
  assert.deepEqual(changedFields(current, current), {});
  assert.deepEqual(changedFields(readFields(form(base)), current), { title: "", hidden: false });
});
