/**
 * Unit tests for logic that must be exactly right. Run: npm test  (Node's built-in test runner).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { describeSchedule, nextRunAt, ScheduleSchema } from "../src/lib/automation-schedule";
import { deriveNotices } from "../src/lib/notifications";

const IST = -330;
const sched = (s: object) => ScheduleSchema.parse({ minute: 0, tzOffset: IST, ...s });

test("weekly: Sunday 7 PM IST on a Sunday morning runs the same day (13:30 UTC)", () => {
  const after = new Date("2026-11-29T03:00:00Z"); // Sun 08:30 IST
  assert.equal(nextRunAt(sched({ freq: "weekly", weekday: 0, hour: 19 }), after), "2026-11-29T13:30:00.000Z");
});

test("weekly: after the slot has passed it moves to next week", () => {
  const after = new Date("2026-11-29T14:00:00Z"); // Sun 19:30 IST
  assert.equal(nextRunAt(sched({ freq: "weekly", weekday: 0, hour: 19 }), after), "2026-12-06T13:30:00.000Z");
});

test("daily: crosses midnight in the learner's time zone, not UTC", () => {
  const after = new Date("2026-11-29T19:00:00Z"); // Mon 00:30 IST
  assert.equal(nextRunAt(sched({ freq: "daily", hour: 7, minute: 30 }), after), "2026-11-30T02:00:00.000Z");
});

test("monthly: rolls over the year boundary", () => {
  const after = new Date("2026-12-20T00:00:00Z");
  assert.equal(nextRunAt(sched({ freq: "monthly", day: 1, hour: 9 }), after), "2027-01-01T03:30:00.000Z");
});

test("once: in the past returns null", () => {
  assert.equal(nextRunAt(sched({ freq: "once", date: "2026-01-01", hour: 9 }), new Date("2026-11-29T00:00:00Z")), null);
});

test("schedule validation rejects weekly without a weekday", () => {
  assert.equal(ScheduleSchema.safeParse({ freq: "weekly", hour: 9 }).success, false);
});

test("describeSchedule reads naturally", () => {
  assert.equal(describeSchedule({ freq: "weekly", weekday: 0, hour: 19, minute: 0 }), "Every Sunday at 7:00 PM");
  assert.equal(describeSchedule({ freq: "monthly", day: 1, hour: 9, minute: 0 }), "Monthly on the 1st at 9:00 AM");
});

const base = { stage: "PLAN" as const, profile: { currentEducation: "Class 12 (PCB)" } };

test("notifications: exam countdown from the plan's key dates", () => {
  const n = deriveNotices({ ...base, planMeta: { keyDates: [{ date: "2027-05", label: "NEET-UG", kind: "exam" }] } }, new Date(2026, 10, 29));
  const exam = n.find((x) => x.kind === "exam");
  assert.ok(exam, "exam notice expected");
  assert.match(exam!.title, /NEET-UG in 153 days/);
});

test("notifications: counsellor approval is high priority", () => {
  const n = deriveNotices({ ...base, report: { reportId: "R1", reviewStatus: "APPROVED" } as never }, new Date(2026, 10, 29));
  assert.equal(n[0].title, "Report approved");
});

test("notifications: assessment nudge only when it isn't done", () => {
  assert.ok(deriveNotices(base, new Date()).some((x) => x.id === "nudge:assessment"));
  assert.ok(!deriveNotices({ ...base, psychometricScores: {} as never }, new Date()).some((x) => x.id === "nudge:assessment"));
});

// ---- Read aloud: speaks what is on screen, never raw block JSON ----
import { speakableMarkdown, toSpeechChunks } from "../src/lib/use-voice-reader";

test("voice: roadmap block is spoken as its steps, not JSON", () => {
  const md = 'Here is your path.\n\n```roadmap\n{"title":"Road to NEET","steps":[{"when":"Jan","title":"Revise biology","detail":"NCERT twice","tag":"study"}]}\n```\n\nGood luck!';
  const spoken = toSpeechChunks(md).join(" ");
  assert.match(spoken, /Road to NEET/);
  assert.match(spoken, /Jan: Revise biology/);
  assert.doesNotMatch(spoken, /[{}"]|steps|tag/);
  assert.match(spoken, /^Here is your path/);
});

test("voice: unfinished or unknown blocks are skipped silently", () => {
  assert.doesNotMatch(speakableMarkdown('Hi\n```decision\n{"question":"A or'), /question|\{/);
});
