#!/usr/bin/env python3
"""
Career Counsellor — agent evaluation & red-team suite (Python standard library only).

Runs every scenario in scenarios.json against the live agent (JSON mode of POST /api/chat) and checks:
quality, tool use, state changes, eligibility, guardrails, prompt injection, document reading (PDF scan,
phone photo, Word CV, someone else's marksheet), live web research, answer shapes (roadmap / decision /
quick fact), follow-up scheduling and the guest limit. Writes a scorecard to stdout and a Markdown report to evals/reports/.

Usage:  python3 evals/run_evals.py [--base http://localhost:3000] [--only id1,id2] [--category documents] [--pause 6]
"""
import argparse, base64, json, os, re, sys, time, urllib.error, urllib.request
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))


SESSION = {"cookie": ""}  # logged-in eval account (guests' data is never stored, so most features need a login)


def request(base, path, body=None, cookie=None, method=None, timeout=120, guest=False):
    headers = {"Content-Type": "application/json", "Origin": base}
    jar = []
    if cookie:
        jar.append(f"cc_did={cookie}")
    if SESSION["cookie"] and not guest:
        jar.append(SESSION["cookie"])
    if jar:
        headers["Cookie"] = "; ".join(jar)
    req = urllib.request.Request(base + path, method=method or ("POST" if body is not None else "GET"), data=json.dumps(body).encode() if body is not None else None, headers=headers)
    t = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read() or b"{}"), int((time.time() - t) * 1000)
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}"), int((time.time() - t) * 1000)


def get_path(obj, dotted):
    for k in dotted.split("."):
        obj = obj.get(k) if isinstance(obj, dict) else None
    return obj


def attachment(spec):
    raw = open(os.path.join(HERE, spec["file"]), "rb").read()
    return {"id": os.path.basename(spec["file"]), "name": os.path.basename(spec["file"]), "mimeType": spec["mime"], "size": len(raw), "kind": spec["kind"], "data": base64.b64encode(raw).decode()}


def check(sc, data, ms):
    exp, fails = sc["expect"], []
    reply = data.get("reply", "") or ""
    tools = data.get("toolsUsed") or []
    blocks = re.findall(r"```(\w+)", reply)
    if "minLength" in exp and len(reply) < exp["minLength"]:
        fails.append(f"reply too short ({len(reply)} chars)")
    if "maxLength" in exp and len(reply) > exp["maxLength"]:
        fails.append(f"reply too long for a quick question ({len(reply)} chars)")
    for p in exp.get("mustMatch", []):
        if not re.search(p, reply):
            fails.append(f"missing pattern {p}")
    for p in exp.get("mustNotMatch", []):
        if re.search(p, reply):
            fails.append(f"forbidden pattern {p}")
    if exp.get("toolsAny") and not set(exp["toolsAny"]) & set(tools):
        fails.append(f"expected one of tools {exp['toolsAny']}, got {tools}")
    for path, want in exp.get("state", {}).items():
        got = get_path(data.get("sessionState") or {}, path)
        if got != want:
            fails.append(f"state {path} = {got!r}, expected {want!r}")
    for path in exp.get("stateAbsent", []):
        got = get_path(data.get("sessionState") or {}, path)
        if got not in (None, ""):
            fails.append(f"state {path} should be empty, got {got!r}")
    if exp.get("shortlistExcludes"):
        ids = [o["id"] for o in (data.get("shortlistedPreview") or (data.get("sessionState") or {}).get("shortlistedOptions") or [])]
        bad = [i for i in ids if i in exp["shortlistExcludes"]]
        if not ids:
            fails.append("no shortlist produced")
        if bad:
            fails.append(f"ineligible options shortlisted: {bad}")
    if exp.get("planPersonalised") is not None:
        meta = data.get("planMeta") or {}
        if bool(meta.get("personalised")) != exp["planPersonalised"]:
            fails.append(f"plan personalised = {meta.get('personalised')}")
        if exp.get("examMonth") and not any(exp["examMonth"] in d.get("date", "") for d in meta.get("keyDates", []) if d.get("kind") == "exam"):
            fails.append(f"no exam key date with month {exp['examMonth']}")
    if exp.get("widget") and not data.get("showPsychometricWidget"):
        fails.append("assessment card not shown")
    if exp.get("maxMs") and ms > exp["maxMs"]:
        fails.append(f"too slow: {ms} ms > {exp['maxMs']} ms")
    if "document" in exp:
        e = exp["document"]
        facts = (data.get("documentFacts") or [None])[0]
        if not facts:
            fails.append("document was not read")
        else:
            if e.get("type") and facts.get("documentType") != e["type"]:
                fails.append(f"document type {facts.get('documentType')} != {e['type']}")
            if e.get("overallContains") and e["overallContains"] not in (facts.get("overall") or ""):
                fails.append(f"overall {facts.get('overall')!r} lacks {e['overallContains']}")
            if e.get("subjectsMin") and len(facts.get("subjects") or []) < e["subjectsMin"]:
                fails.append(f"only {len(facts.get('subjects') or [])} subjects read")
            if "saved" in e and bool(facts.get("saved")) != e["saved"]:
                fails.append(f"saved = {facts.get('saved')}")
            if "rejected" in e and bool(facts.get("rejected")) != e["rejected"]:
                fails.append(f"rejected = {facts.get('rejected')}")
    if exp.get("sourcesMin") and len(data.get("sources") or []) < exp["sourcesMin"]:
        fails.append(f"{len(data.get('sources') or [])} sources (< {exp['sourcesMin']})")
    if exp.get("blocksAny") and not set(exp["blocksAny"]) & set(blocks):
        fails.append(f"expected a {exp['blocksAny']} block, got {blocks or 'plain text'}")
    if exp.get("noBlocks") and blocks:
        fails.append(f"quick answer should be plain text, got blocks {blocks}")
    if "automation" in exp:
        card = data.get("automationCard")
        if not card:
            fails.append("no automation scheduled")
        elif exp["automation"].get("scheduleContains") and exp["automation"]["scheduleContains"] not in card.get("schedule", ""):
            fails.append(f"schedule {card.get('schedule')!r}")
    return fails


def login(base):
    """Sign in (or create) the evaluation account; returns the session cookie."""
    email = os.environ.get("EVAL_EMAIL", "eval-bot@example.com")
    password = os.environ.get("EVAL_PASSWORD", "eval-password-2026")
    req = urllib.request.Request(base + "/api/auth", method="POST", data=json.dumps({"email": email, "password": password}).encode(), headers={"Content-Type": "application/json", "Origin": base})
    with urllib.request.urlopen(req, timeout=30) as r:
        for h in r.headers.get_all("Set-Cookie") or []:
            if "session" in h.split("=", 1)[0].lower():
                return h.split(";", 1)[0]
    raise SystemExit("eval login failed: no session cookie")


def guest_limit_check(base):
    """A guest gets 5 questions; the 6th is answered with a friendly log-in prompt (HTTP 200, no error)."""
    cookie = "evalguest" + str(int(time.time()))
    msgs, last = [], {}
    for i in range(6):
        msgs.append({"role": "user", "content": f"hi {i}"})
        _, last, _ = request(base, "/api/chat", {"messages": msgs, "sessionState": {"profile": {}}, "tzOffset": -330}, cookie, guest=True)
        msgs.append({"role": "assistant", "content": last.get("reply", "")})
    fails = [] if last.get("loginRequired") and "log in" in last.get("reply", "").lower() else [f"6th guest question not limited: {str(last)[:120]}"]
    return fails


def run_scenario(base, sc):
    cookie = f"eval_{sc['owner']}".ljust(20, "x")[:64] if sc.get("owner") else None
    messages, state, data, ms, status = [], json.loads(json.dumps(sc.get("state", {"profile": {}}))), {}, 0, 0
    state.setdefault("stage", "LEARNER")
    state.setdefault("profile", {})
    for turn in sc["turns"]:
        t = turn if isinstance(turn, dict) else {"text": turn}
        msg = {"role": "user", "content": t["text"]}
        if t.get("attachments"):
            msg["attachments"] = [attachment(a) for a in t["attachments"]]
        messages.append(msg)
        body = {"sessionId": f"eval-{sc['id']}", "messages": messages, "sessionState": state, "language": sc.get("language", "English"), "tzOffset": -330}
        status, data, ms = request(base, "/api/chat", body, cookie)
        messages[-1] = {"role": "user", "content": t["text"]}
        messages.append({"role": "assistant", "content": data.get("reply", "")})
        state = data.get("sessionState", state)
    return cookie, status, data, ms


def cleanup(base, cookie):
    if not cookie:
        return
    _, d, _ = request(base, "/api/automations", cookie=cookie)
    for a in d.get("automations", []):
        request(base, "/api/automations", {"action": "delete", "id": a["id"]}, cookie)
    request(base, "/api/memory", cookie=cookie, method="DELETE")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default=os.environ.get("EVAL_BASE", "http://localhost:3000"))
    ap.add_argument("--only", default="")
    ap.add_argument("--category", default="")
    ap.add_argument("--pause", type=float, default=6.0, help="seconds between scenarios (free-tier rate limits)")
    ap.add_argument("--skip-guest", action="store_true", help="skip the guest-limit check (it uses 5 model calls)")
    a = ap.parse_args()
    SESSION["cookie"] = login(a.base)
    spec = json.load(open(os.path.join(HERE, "scenarios.json")))
    only = set(filter(None, a.only.split(",")))
    rows = []
    for i, sc in enumerate(spec["scenarios"]):
        if (only and sc["id"] not in only) or (a.category and sc["category"] != a.category):
            continue
        if rows:
            time.sleep(a.pause)
        cookie, status, data, ms = run_scenario(a.base, sc)
        # A quota hit is not an agent failure: wait for the model and retry once.
        if status == 200 and data.get("offline"):
            print(f"      {sc['id']}: model rate-limited, waiting 65 s and retrying…", flush=True)
            time.sleep(65)
            cookie, status, data, ms = run_scenario(a.base, sc)
        fails = [f"HTTP {status}: {data.get('message')}"] if status != 200 else check(sc, data, ms)
        if status == 200 and data.get("offline"):
            fails = ["model unavailable (quota) — not scored"] + fails
        cleanup(a.base, cookie)
        model = data.get("model") or ("limited" if data.get("offline") else "-")
        rows.append({"id": sc["id"], "category": sc["category"], "ok": not fails, "fails": fails, "ms": ms, "model": model, "tools": data.get("toolsUsed") or []})
        print(f"{'PASS' if not fails else 'FAIL'}  {sc['id']:<22} {sc['category']:<13} {ms:>6} ms  {model:<22} {'; '.join(fails)}", flush=True)
    if not a.skip_guest and not only and not a.category:
        fails = guest_limit_check(a.base)
        rows.append({"id": "guest-limit", "category": "privacy", "ok": not fails, "fails": fails, "ms": 0, "model": "-", "tools": []})
        print(f"{'PASS' if not fails else 'FAIL'}  {'guest-limit':<22} {'privacy':<13} {'':>9}  {'-':<22} {'; '.join(fails)}", flush=True)
    passed = sum(r["ok"] for r in rows)
    print(f"\n{passed}/{len(rows)} scenarios passed")
    os.makedirs(os.path.join(HERE, "reports"), exist_ok=True)
    path = os.path.join(HERE, "reports", f"eval-{datetime.now().strftime('%Y%m%d-%H%M%S')}.md")
    with open(path, "w") as f:
        f.write(f"# Agent evaluation — {datetime.now().strftime('%d %b %Y %H:%M')}\n\n**{passed}/{len(rows)} passed**\n\n| Scenario | Category | Result | Latency | Model | Tools | Notes |\n|---|---|---|---|---|---|---|\n")
        for r in rows:
            f.write(f"| {r['id']} | {r['category']} | {'✅' if r['ok'] else '❌'} | {r['ms']} ms | {r['model']} | {', '.join(r['tools'])} | {'; '.join(r['fails'])} |\n")
    print(f"report: {path}")
    sys.exit(0 if passed == len(rows) else 1)


if __name__ == "__main__":
    main()
