import test from "node:test";
import assert from "node:assert/strict";
import { visitorGrowth } from "../src/utils/visitorGrowth.js";
const DAY = 86400000;
const end = Date.parse("2026-11-30T12:00:00Z");
function fixture() {
  return {
    window: { end: new Date(end).toISOString() },
    growthTrend: Array.from({ length: 120 }, (_, i) => ({
      timestamp: new Date(Date.parse("2026-08-03") + i * DAY)
        .toISOString()
        .slice(0, 10),
      visits: 2,
    })),
  };
}
test("complete UTC comparison and rolling totals exclude current partial day", () => {
  const r = visitorGrowth(fixture(), 90, "week");
  assert.equal(r.recent, 60);
  assert.equal(r.previous, 60);
  assert.equal(r.change, 0);
  assert.equal(r.rolling.at(-1).visits, null);
  assert.equal(r.rolling.at(-2).visits, 60);
  assert.equal(r.bars.at(-1).partial, true);
  assert.ok(r.bars.every((b) => new Date(b.timestamp).getUTCDay() === 1));
});
test("missing history breaks totals and rolling lines instead of becoming zero", () => {
  const f = fixture();
  f.growthTrend.find((r) => r.timestamp === "2026-11-20").visits = null;
  const r = visitorGrowth(f);
  assert.equal(r.recent, null);
  assert.equal(r.change, null);
  assert.equal(r.rolling.at(-2).visits, null);
  assert.equal(r.bars.at(-1).partial, true);
});
test("percentage comparison handles growth, decline and zero previous traffic", () => {
  for (const [recent, previous, expected] of [
    [4, 2, 100],
    [1, 2, -50],
    [2, 0, null],
    [0, 0, null],
  ]) {
    const f = fixture();
    for (const row of f.growthTrend)
      row.visits =
        Date.parse(row.timestamp) >= Date.parse("2026-10-31")
          ? recent
          : previous;
    assert.equal(visitorGrowth(f).change, expected);
  }
});
test("monthly totals and earliest rolling dates have explicit incomplete coverage", () => {
  const r = visitorGrowth(fixture(), 180, "month");
  assert.equal(r.bars[0].partial, true);
  assert.equal(r.rolling[0].visits, null);
  assert.equal(r.rolling[29].visits, 60);
  assert.equal(r.bars[1].visits, 60);
});
