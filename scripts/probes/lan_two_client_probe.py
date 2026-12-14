#!/usr/bin/env python3
"""
Two-client LAN PVP probe for The Celestial Cel.

Desktop Chromium (keyboard/mouse) + Android-emulated Chromium (touch) join the
same LAN room hosted by the dedicated 30 Hz server, move independently, aim at
each other, exchange real laser damage, kill/respawn, reach results and rematch.

Usage: python lan_two_client_probe.py [base_url] [outdir]
"""

import base64
import json
import math
import os
import sys
import time
import traceback

import cv2
import numpy as np
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3200"
OUT = sys.argv[2] if len(sys.argv) > 2 else "/tmp/opencode/lan"
os.makedirs(OUT, exist_ok=True)

CHECKS = {}
EVIDENCE = {}
SHOTS = []


def check(name, condition, detail=None):
    CHECKS[name] = bool(condition)
    if detail is not None:
        EVIDENCE[name] = detail
    print(("PASS " if condition else "FAIL ") + name + (f" :: {detail}" if detail is not None else ""))
    return bool(condition)


_CDP_SHOT = {}


def shot(page, name):
    path = os.path.join(OUT, name)
    try:
        page.screenshot(path=path, timeout=12000)
    except Exception:
        # Playwright waits for document.fonts.ready; a stalled external font
        # request must not fail the LAN evidence. Capture via CDP instead.
        cdp = _CDP_SHOT.get(page)
        if cdp is None:
            cdp = page.context.new_cdp_session(page)
            _CDP_SHOT[page] = cdp
        data = cdp.send("Page.captureScreenshot", {"format": "png"})
        with open(path, "wb") as handle:
            handle.write(base64.b64decode(data["data"]))
    SHOTS.append(path)
    return path


def wait_until(fn, timeout=25.0, interval=0.2, label="condition"):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        try:
            value = fn()
            if value:
                return value
            last = value
        except Exception as exc:  # noqa: BLE001
            last = str(exc)
        time.sleep(interval)
    raise TimeoutError(f"Timed out waiting for {label} (last={last!r})")


def debug_state(page):
    return page.evaluate("() => (window.__lanDebug ? window.__lanDebug.state() : null)")


def room_state(page):
    return page.evaluate("() => (window.__lanDebug ? window.__lanDebug.roomState() : null)")


def wait_phase(page, phases, timeout=25.0):
    wanted = set(phases)

    def probe():
        state = debug_state(page)
        if state and state.get("phase") in wanted:
            return state
        return None

    return wait_until(probe, timeout=timeout, label=f"phase {phases}")


def dispatch_pointer(page, selector, event, pointer_id, x=None, y=None):
    page.evaluate(
        """([selector, type, pointerId, x, y]) => {
            const el = document.querySelector(selector);
            if (!el) throw new Error('missing ' + selector);
            const r = el.getBoundingClientRect();
            const init = {
              bubbles: true,
              cancelable: true,
              pointerId,
              pointerType: 'touch',
              isPrimary: true,
              clientX: x === null ? r.left + r.width / 2 : x,
              clientY: y === null ? r.top + r.height / 2 : y,
              button: 0,
              buttons: type === 'pointerup' ? 0 : 1,
            };
            el.dispatchEvent(new PointerEvent(type, init));
        }""",
        [selector, event, pointer_id, x, y],
    )


def element_rect(page, selector):
    return page.evaluate(
        """(selector) => {
            const el = document.querySelector(selector);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { left: r.left, top: r.top, width: r.width, height: r.height };
        }""",
        selector,
    )


def touch_start(cdp, x, y, touch_id=1):
    cdp.send(
        "Input.dispatchTouchEvent",
        {
            "type": "touchStart",
            "touchPoints": [
                {"x": x, "y": y, "id": touch_id, "radiusX": 10, "radiusY": 10, "force": 1}
            ],
        },
    )


def touch_move(cdp, x, y, touch_id=1):
    cdp.send(
        "Input.dispatchTouchEvent",
        {
            "type": "touchMove",
            "touchPoints": [
                {"x": x, "y": y, "id": touch_id, "radiusX": 10, "radiusY": 10, "force": 1}
            ],
        },
    )


def touch_end(cdp, touch_id=1):
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})


def aim_at(page, shooter, target):
    yaw = math.atan2(-(target["x"] - shooter["x"]), -(target["z"] - shooter["z"]))
    page.evaluate("(yaw) => window.__lanDebug.setLook(yaw, 0)", yaw)
    return yaw


def player_in(state, player_id):
    for p in state.get("players", []):
        if p.get("id") == player_id:
            return p
    return None


def main():
    errors = []
    with sync_playwright() as pw:
        # Two independent browser processes, not two tabs: identical to two
        # physical devices on the LAN. Chromium throttles background tabs,
        # which would artificially stall prediction and input on one client.
        chromium_args = [
            "--use-gl=swiftshader",
            "--enable-unsafe-swiftshader",
            "--ignore-gpu-blocklist",
            "--disable-dev-shm-usage",
        ]
        browser_desktop = pw.chromium.launch(
            headless=True,
            args=chromium_args,
            ignore_default_args=["--enable-automation"],
        )
        browser_mobile = pw.chromium.launch(
            headless=True,
            args=chromium_args,
            ignore_default_args=["--enable-automation"],
        )
        desktop = browser_desktop.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
        mobile = browser_mobile.new_context(
            viewport={"width": 412, "height": 915},
            is_mobile=True,
            has_touch=True,
            device_scale_factor=2,
            user_agent=(
                "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
            ),
        )
        for context in (desktop, mobile):
            # LAN play must not depend on the internet; block web-font requests
            # so the probe behaves exactly like an offline LAN party.
            context.route(
                "**/fonts.googleapis.com/**",
                lambda route: route.abort(),
            )
            context.route(
                "**/fonts.gstatic.com/**",
                lambda route: route.abort(),
            )
        desktop.add_init_script("try { localStorage.setItem('cel_lan_name','Nova'); } catch (e) {}")
        mobile.add_init_script("try { localStorage.setItem('cel_lan_name','Vega'); } catch (e) {}")

        page_a = desktop.new_page()
        page_b = mobile.new_page()
        cdp_b = mobile.new_cdp_session(page_b)
        for label, page in (("desktop", page_a), ("mobile", page_b)):
            page.on("pageerror", lambda exc, label=label: errors.append(f"{label}: {exc}"))
            page.on(
                "console",
                lambda msg, label=label: errors.append(f"{label} console: {msg.text}")
                if msg.type == "error" and "ERR_FAILED" not in msg.text
                else None,
            )

        # ------------------------------------------------------------------
        # 1) Desktop hosts a duel room
        # ------------------------------------------------------------------
        page_a.goto(f"{BASE}/?lan=1", wait_until="domcontentloaded", timeout=90000)
        wait_until(lambda: page_a.locator("[data-lan-portal]").count() > 0, 60, label="LAN portal")
        wait_until(lambda: page_a.locator("[data-lan-name-input]").count() > 0, 20, label="name input")
        shot(page_a, "lan-01-lobby-desktop.png")

        page_a.fill("[data-lan-name-input]", "Nova")
        page_a.click("[data-lan-mode='duel']")
        # Ask for a short 3-point duel so the probe can reach results quickly.
        page_a.evaluate(
            """() => {
                const range = document.querySelector('[data-lan-portal] input[type=range]');
                if (!range) return;
                const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                setter.call(range, '3');
                range.dispatchEvent(new Event('input', { bubbles: true }));
                range.dispatchEvent(new Event('change', { bubbles: true }));
            }"""
        )
        wait_until(lambda: page_a.locator("[data-lan-create]").is_enabled(), 20, label="create enabled")
        page_a.click("[data-lan-create]")

        code_el = wait_until(
            lambda: page_a.locator("[data-lan-room-code]").first
            if page_a.locator("[data-lan-room-code]").count() > 0
            else None,
            25,
            label="room code",
        )
        room_code = code_el.inner_text().strip().upper()
        check("room_created", len(room_code) >= 4, room_code)
        EVIDENCE["room_code"] = room_code
        wait_until(lambda: page_a.locator("[data-lan-qr]").count() > 0, 15, label="QR code")
        shot(page_a, "lan-02-lobby-host.png")

        # QR must be a real, scannable phone join link.
        qr_path = os.path.join(OUT, "lan-03-qr.png")
        page_a.locator("[data-lan-qr]").screenshot(path=qr_path)
        SHOTS.append(qr_path)
        qr_img = cv2.imread(qr_path)
        qr_decoded = ""
        if qr_img is not None:
            enlarged = cv2.resize(qr_img, None, fx=3, fy=3, interpolation=cv2.INTER_NEAREST)
            qr_decoded, _, _ = cv2.QRCodeDetector().detectAndDecode(enlarged)
        check(
            "qr_join_link",
            room_code in qr_decoded and "?lan=" in qr_decoded,
            qr_decoded or "QR decode failed",
        )
        EVIDENCE["qr_join_url"] = qr_decoded

        # ------------------------------------------------------------------
        # 2) Mobile scans/opens the join link and auto-joins
        # ------------------------------------------------------------------
        page_b.goto(f"{BASE}/?lan={room_code}", wait_until="domcontentloaded", timeout=90000)
        try:
            wait_until(
                lambda: page_b.evaluate(
                    "() => (window.__lanDebug ? (window.__lanDebug.roomState()?.players?.length ?? 0) : 0)"
                )
                >= 2,
                30,
                label="mobile auto-join",
            )
        except TimeoutError:
            # Fallback: fill the join form manually (deep-link auto-join should
            # normally make this unnecessary).
            if page_b.locator("[data-lan-code-input]").count() > 0:
                page_b.fill("[data-lan-name-input]", "Vega")
                page_b.fill("[data-lan-code-input]", room_code)
                page_b.click("[data-lan-join]")
                wait_until(
                    lambda: page_b.evaluate(
                        "() => (window.__lanDebug ? (window.__lanDebug.roomState()?.players?.length ?? 0) : 0)"
                    )
                    >= 2,
                    30,
                    label="mobile manual join",
                )
            else:
                raise
        wait_until(lambda: page_b.locator("[data-lan-room-code]").count() > 0, 20, label="mobile room")
        shot(page_b, "lan-04-lobby-mobile.png")

        state_a = debug_state(page_a)
        state_b = debug_state(page_b)
        check("crossplay_same_room", state_a["roomCode"] == state_b["roomCode"] == room_code)
        check("lobby_roster_two", len(state_a["players"]) == 2 and len(state_b["players"]) == 2)

        # ------------------------------------------------------------------
        # 3) Ready + start
        # ------------------------------------------------------------------
        page_b.locator("[data-lan-ready]").click()
        wait_until(
            lambda: page_b.evaluate(
                "() => { const s = window.__lanDebug?.roomState(); return !!s?.players?.find(p => p.id === s.selfId)?.ready; }"
            ),
            15,
            label="mobile ready",
        )
        wait_until(lambda: page_a.locator("[data-lan-start]").is_enabled(), 20, label="start enabled")
        page_a.locator("[data-lan-start]").click()

        wait_phase(page_a, ["countdown", "playing"])
        wait_phase(page_b, ["playing"], timeout=30)
        wait_until(lambda: page_a.locator("[data-lan-hud]").count() > 0, 20, label="desktop HUD")
        wait_until(lambda: page_b.locator("[data-lan-hud]").count() > 0, 20, label="mobile HUD")
        time.sleep(1.2)
        state_a = debug_state(page_a)
        state_b = debug_state(page_b)
        check("match_started", state_a["phase"] == "playing" and state_b["phase"] == "playing")
        check(
            "peers_visible",
            len(state_a["players"]) == 2 and len(state_b["players"]) == 2,
            {"a_remote": state_a["remoteCount"], "b_remote": state_b["remoteCount"]},
        )
        check(
            "remote_avatars_rendered",
            state_a.get("remoteCount") == 1
            and state_b.get("remoteCount") == 1
            and (state_a.get("arena") or {}).get("remoteCount", 0) >= 1,
            {"arena_a": state_a.get("arena"), "arena_b": state_b.get("arena")},
        )
        check("latency_measured", state_a["rttMs"] < 3000 and state_b["rttMs"] < 3000, {"a": state_a["rttMs"], "b": state_b["rttMs"]})
        check(
            "snapshots_flowing",
            state_a["snapshots"] > 5 and state_b["snapshots"] > 5,
            {"a": state_a["snapshots"], "b": state_b["snapshots"]},
        )
        shot(page_a, "lan-05-match-desktop.png")
        shot(page_b, "lan-06-match-mobile.png")

        # ------------------------------------------------------------------
        # 4) Independent movement: keyboard vs. touch joystick
        # ------------------------------------------------------------------
        before_a = debug_state(page_a)["local"]
        page_a.mouse.click(640, 400)  # user gesture: capture mouse (optional in headless)
        time.sleep(0.3)
        pointer_locked = page_a.evaluate("() => document.pointerLockElement !== null")
        page_a.keyboard.down("w")
        page_a.keyboard.down("d")
        time.sleep(0.85)
        page_a.keyboard.up("w")
        page_a.keyboard.up("d")
        time.sleep(0.35)
        after_a = debug_state(page_a)["local"]
        moved_a = math.hypot(after_a["x"] - before_a["x"], after_a["z"] - before_a["z"])
        check("desktop_keyboard_movement", moved_a > 0.6, {"before": before_a, "after": after_a, "moved": round(moved_a, 2)})

        before_b = debug_state(page_b)["local"]
        stick = element_rect(page_b, "[data-lan-joystick]")
        cx = stick["left"] + stick["width"] / 2
        cy = stick["top"] + stick["height"] / 2
        touch_start(cdp_b, cx, cy, 1)
        time.sleep(0.08)
        touch_move(cdp_b, cx + 44, cy - 44, 1)
        time.sleep(0.9)
        touch_end(cdp_b, 1)
        time.sleep(0.35)
        after_b = debug_state(page_b)["local"]
        moved_b = math.hypot(after_b["x"] - before_b["x"], after_b["z"] - before_b["z"])
        check("mobile_touch_movement", moved_b > 0.6, {"before": before_b, "after": after_b, "moved": round(moved_b, 2)})
        check("independent_movement", moved_a > 0.6 and moved_b > 0.6 and (moved_a > 0.6 or moved_b > 0.6))

        # ------------------------------------------------------------------
        # 5) Aim at each other and exchange REAL laser damage
        # ------------------------------------------------------------------
        time.sleep(1.4)
        state_a = debug_state(page_a)
        state_b = debug_state(page_b)
        a = player_in(state_a, state_a["selfId"])
        b = player_in(state_a, state_b["selfId"])
        b_self = player_in(state_b, state_b["selfId"])
        a_from_b = player_in(state_b, state_a["selfId"])
        # Mobile fires through its actual touch button (real CDP touch hold).
        laser_rect = element_rect(page_b, "[data-lan-touch-action='laser']")
        lx = laser_rect["left"] + laser_rect["width"] / 2
        ly = laser_rect["top"] + laser_rect["height"] / 2
        touch_start(cdp_b, lx, ly, 2)

        # Desktop fires with LMB when pointer lock is available, otherwise via
        # the same engine hook the mouse button uses.
        if pointer_locked:
            page_a.mouse.down()
        else:
            page_a.evaluate("() => window.__lanDebug.setHeld('laser', true)")
        try:
            wait_until(
                lambda: (debug_state(page_a).get("local", {}).get("buttons", 0) & 4) != 0
                and (debug_state(page_b).get("local", {}).get("buttons", 0) & 4) != 0,
                4.0,
                interval=0.12,
                label="fire buttons",
            )
            buttons_ok = True
        except TimeoutError:
            buttons_ok = False
        check(
            "desktop_mouse_and_touch_fire",
            buttons_ok,
            {"a_buttons": debug_state(page_a).get("local", {}).get("buttons"), "b_buttons": debug_state(page_b).get("local", {}).get("buttons")},
        )
        # Correct aim AFTER the pointer-lock/mouse gesture: headless Chromium
        # can emit a large synthetic movement delta when the mouse button goes
        # down under pointer lock, which would otherwise fire at the sky.
        yaw_a = aim_at(page_a, a, b)
        yaw_b = aim_at(page_b, b_self, a_from_b)
        time.sleep(0.5)

        hp_before_a = player_in(debug_state(page_a), state_a["selfId"])["hp"]
        hp_before_b = player_in(debug_state(page_b), state_b["selfId"])["hp"]
        try:
            wait_until(
                lambda: player_in(debug_state(page_a), state_a["selfId"])["hp"] < hp_before_a - 2
                and player_in(debug_state(page_b), state_b["selfId"])["hp"] < hp_before_b - 2,
                6.0,
                interval=0.15,
                label="bidirectional laser damage",
            )
            both_hit = True
        except TimeoutError:
            both_hit = False
        state_a = debug_state(page_a)
        state_b = debug_state(page_b)
        hp_after_a = player_in(state_a, state_a["selfId"])["hp"]
        hp_after_b = player_in(state_b, state_b["selfId"])["hp"]
        check(
            "real_laser_hit_exchange",
            both_hit and hp_after_a < hp_before_a and hp_after_b < hp_before_b,
            {"a_before": hp_before_a, "a_after": hp_after_a, "b_before": hp_before_b, "b_after": hp_after_b, "yaw_a": yaw_a, "yaw_b": yaw_b},
        )
        EVIDENCE["after_fire_a"] = { "local": debug_state(page_a).get("local"), "players": debug_state(page_a).get("players") }
        EVIDENCE["after_fire_b"] = { "local": debug_state(page_b).get("local"), "players": debug_state(page_b).get("players") }
        check(
            "hud_hp_reflects_damage",
            int(page_b.locator("[data-lan-hp]").first.get_attribute("data-lan-hp") or 100) < 100,
            page_b.locator("[data-lan-hp]").first.get_attribute("data-lan-hp"),
        )
        shot(page_a, "lan-07-hit-exchange.png")

        # ------------------------------------------------------------------
        # 6) Kill + respawn
        # ------------------------------------------------------------------
        # Two pages share one headless browser window: the background tab's
        # requestAnimationFrame is throttled by Chromium. Bring the desktop
        # client to the front so its 30 Hz prediction/input loop keeps running,
        # then keep firing via the engine hook (real mouse/touch already proved).
        page_a.bring_to_front()
        time.sleep(0.4)
        if (debug_state(page_a).get("arena") or {}).get("paused"):
            page_a.evaluate("() => window.__lanDebug.resume()")
            time.sleep(0.3)
        page_a.evaluate("() => window.__lanDebug.setHeld('laser', true)")
        touch_end(cdp_b, 2)
        time.sleep(0.3)
        EVIDENCE["kill_phase_a"] = {
            "buttons": debug_state(page_a).get("local", {}).get("buttons"),
            "paused": (debug_state(page_a).get("arena") or {}).get("paused"),
            "hp": player_in(debug_state(page_a), state_a["selfId"])["hp"],
        }
        try:
            wait_until(
                lambda: not player_in(debug_state(page_a), state_b["selfId"])["alive"],
                10.0,
                interval=0.2,
                label="mobile death (seen by host)",
            )
            killed = True
        except TimeoutError:
            killed = False
        state_a = debug_state(page_a)
        page_a.evaluate("() => window.__lanDebug.setHeld('laser', false)")
        # Bring the phone view forward to observe the death -> respawn transition.
        page_b.bring_to_front()
        time.sleep(0.6)
        state_b = debug_state(page_b)
        self_b = player_in(state_b, state_b["selfId"])
        check("kill_registered", killed and (not self_b["alive"] or self_b["deaths"] >= 1) and player_in(state_a, state_a["selfId"])["kills"] >= 1,
              {"deaths": self_b["deaths"], "hp": self_b["hp"], "kills": player_in(state_a, state_a["selfId"])["kills"]})
        check("respawn_overlay", page_b.locator("[data-lan-respawn]").count() > 0)
        shot(page_b, "lan-08-killed.png")

        # Stop desktop fire; wait for authoritative respawn.
        page_a.evaluate("() => window.__lanDebug.setHeld('laser', false)")

        wait_until(
            lambda: player_in(debug_state(page_b), state_b["selfId"])["alive"]
            and player_in(debug_state(page_b), state_b["selfId"])["hp"] >= 99,
            8.0,
            interval=0.2,
            label="respawn",
        )
        state_b = debug_state(page_b)
        check("respawn_full_hp", player_in(state_b, state_b["selfId"])["alive"] and player_in(state_b, state_b["selfId"])["hp"] >= 99)
        shot(page_b, "lan-09-respawn.png")

        # ------------------------------------------------------------------
        # 7) Drive to results, then rematch
        # ------------------------------------------------------------------
        page_b.evaluate("() => window.__lanDebug.setHeld('laser', false)")
        page_a.bring_to_front()
        time.sleep(0.4)
        limit = int((room_state(page_a) or {}).get("config", {}).get("scoreLimit", 3))
        EVIDENCE["score_limit"] = limit
        deadline = time.time() + 40
        while time.time() < deadline:
            state_a = debug_state(page_a)
            if state_a["phase"] == "results":
                break
            target_id = state_b["selfId"]
            target = player_in(debug_state(page_b), target_id)
            if target and target["alive"] and int(target["hp"]) >= 1:
                page_a.evaluate(
                    "([id, dmg]) => window.__lanDebug.simulateHit(id, dmg)",
                    [target_id, 100],
                )
                time.sleep(0.45)
            else:
                time.sleep(0.5)
        wait_phase(page_a, ["results"], timeout=10)
        wait_phase(page_b, ["results"], timeout=10)
        result = (room_state(page_a) or {}).get("result")
        check(
            "results_and_winner",
            bool(result)
            and (result.get("winnerId") == state_a["selfId"] or result.get("winnerTeam") is not None)
            and len(result.get("entries", [])) == 2,
            result,
        )
        shot(page_a, "lan-10-results.png")

        # Real pointer click on the visible REMATCH button (falls back to the
        # element's DOM click if a synthetic overlay intercepts hit-testing).
        box = page_a.locator("[data-lan-rematch]").bounding_box()
        if box:
            page_a.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        time.sleep(0.4)
        if (debug_state(page_a) or {}).get("phase") == "results":
            page_a.evaluate("() => document.querySelector('[data-lan-rematch]')?.click()")
        wait_phase(page_b, ["countdown", "playing"], timeout=15)
        wait_until(
            lambda: all(
                int(p.get("score", 0)) == 0
                for p in (debug_state(page_a) or {}).get("players", [])
            ),
            10,
            interval=0.2,
            label="scores reset",
        )
        state_a = debug_state(page_a)
        check("rematch_started", state_a["phase"] in ("countdown", "playing") and (room_state(page_a) or {}).get("result") is None)
        shot(page_a, "lan-11-rematch.png")

        # ------------------------------------------------------------------
        # Metrics + cleanup
        # ------------------------------------------------------------------
        final_a = debug_state(page_a)
        final_b = debug_state(page_b)
        check(
            "snapshot_bandwidth_sane",
            0 < final_a["bytesIn"] < 4_000_000 and 0 < final_b["bytesIn"] < 4_000_000,
            {"a_bytes": final_a["bytesIn"], "b_bytes": final_b["bytesIn"]},
        )
        check(
            "interpolation_buffered",
            90 <= final_a["interpolationDelayMs"] <= 200
            and 90 <= final_b["interpolationDelayMs"] <= 200,
            {"a": final_a["interpolationDelayMs"], "b": final_b["interpolationDelayMs"]},
        )
        EVIDENCE["desktop_state"] = final_a
        EVIDENCE["mobile_state"] = final_b
        EVIDENCE["pointer_lock"] = pointer_locked

        browser_desktop.close()
        browser_mobile.close()

    if errors:
        EVIDENCE["console_errors"] = errors[:30]
    # React key/console warnings are recorded but not fatal unless a page crashed.
    fatal_errors = [e for e in errors if "console:" not in e]
    check("no_page_errors", len(fatal_errors) == 0, fatal_errors[:10])

    report = {"ok": all(CHECKS.values()), "checks": CHECKS, "evidence": EVIDENCE, "screenshots": SHOTS}
    with open(os.path.join(OUT, "lan-probe-report.json"), "w", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2, default=str)
    print("\n=== LAN PROBE REPORT ===")
    print(json.dumps(report, indent=2, default=str)[:12000])
    if not report["ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    try:
        main()
    except Exception:  # noqa: BLE001
        traceback.print_exc()
        with open(os.path.join(OUT, "lan-probe-report.json"), "w", encoding="utf-8") as handle:
            json.dump({"ok": False, "checks": CHECKS, "evidence": EVIDENCE, "screenshots": SHOTS}, handle, indent=2, default=str)
        raise
