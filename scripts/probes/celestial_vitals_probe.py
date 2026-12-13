"""
HUD layout regression probe for The Celestial Cel.

Scenarios:
  default   - stock mobile layout: vitals must sit top-left, clear of the stick,
              with the info toast flowing underneath.
  scaled    - ALL SCALE 145%: vitals scales with the GUI and stays on-screen.
  crowded   - movement stick dragged into the top-left quadrant: vitals collapse
              to the compact variant.
  desktop   - non-touch desktop: vitals stay bottom-left, no mobile variant.
"""
import json
import sys

from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:3100/"

SAVE_KEY = "amazing_cel_villain_save_v1"


def seed_script(extra):
    save = {
        "mobileWizardCompleted": True,
        "mobileControlsMode": "on",
        "mobilePerfMigration": 2,
        "quality": "low",
    }
    save.update(extra)
    return f"try {{ localStorage.setItem('{SAVE_KEY}', {json.dumps(json.dumps(save))}); }} catch (e) {{}}"


PROBE = r"""
() => {
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      left: Math.round(r.left), top: Math.round(r.top),
      right: Math.round(r.right), bottom: Math.round(r.bottom),
      w: Math.round(r.width), h: Math.round(r.height),
    };
  };
  const overlap = (a, b) => {
    if (!a || !b) return 0;
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return w > 0 && h > 0 ? Math.round(w * h) : 0;
  };

  const vitals = document.querySelector('[data-hud-widget="vitals"]');
  const stick = document.querySelector('[data-mobile-joystick], [data-minecraft-dpad]');
  const heat = document.querySelector('[data-hud-widget="heat"]');
  const toast = document.querySelector('[data-hud-toast]');

  const v = rect(vitals);
  const s = rect(stick);
  const h = rect(heat);
  const t = rect(toast);

  return {
    viewport: [innerWidth, innerHeight],
    vitalsVariant: vitals ? vitals.getAttribute('data-hud-vitals-variant') : null,
    vitals: v,
    stick: s,
    heat: h,
    toast: t,
    toastVariant: toast ? toast.getAttribute('data-hud-toast-variant') : null,
    vitalsText: vitals ? vitals.innerText.replace(/\s+/g, ' ').trim() : null,
    stickKnobCenter: (() => {
      const knob = document.querySelector('.cel-mobile-stick-knob');
      if (!knob || !stick) return null;
      const k = knob.getBoundingClientRect();
      const r = stick.getBoundingClientRect();
      return [Math.round(k.left - r.left + k.width / 2 - r.width / 2),
              Math.round(k.top - r.top + k.height / 2 - r.height / 2)];
    })(),
    overlaps: {
      vitalsStick: overlap(v, s),
      vitalsHeat: overlap(v, h),
      vitalsToast: overlap(v, t),
    },
    toastBelowVitals: !!(t && v) ? t.top >= v.bottom - 2 : null,
    vitalsInTopLeft: !!(v && s) ? (v.left < innerWidth * 0.4 && v.bottom < s.top) : null,
    offscreen: !!(v) ? (v.left < 0 || v.right > innerWidth || v.top < 0 || v.bottom > innerHeight) : null,
  };
}
"""

SCENARIOS = [
    ("default", {"is_mobile": True, "viewport": {"width": 412, "height": 915}}, "?autostart=1&mobile=1", {}),
    (
        "scaled",
        {"is_mobile": True, "viewport": {"width": 412, "height": 915}},
        "?autostart=1&mobile=1",
        {"mobileHudLayout": {"movementMode": "joystick_unlocked", "globalScale": 1.45,
                             "slots": {"movement": {"xPct": 17, "yPct": 68, "scale": 1.0}}}},
    ),
    (
        "crowded",
        {"is_mobile": True, "viewport": {"width": 412, "height": 915}},
        "?autostart=1&mobile=1",
        {"mobileHudLayout": {"movementMode": "joystick_unlocked", "globalScale": 1.0,
                             "slots": {"movement": {"xPct": 22, "yPct": 22, "scale": 1.0}}}},
    ),
    ("desktop", {"is_mobile": False, "viewport": {"width": 1440, "height": 900}}, "?autostart=1",
     {"mobileControlsMode": "auto"}),
]

results = {}
ok_all = True

with sync_playwright() as pw:
    browser = pw.chromium.launch(
        headless=True,
        args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
        ignore_default_args=["--enable-automation"],
    )
    for name, ctx_opts, query, extra in SCENARIOS:
        ctx = browser.new_context(device_scale_factor=2, has_touch=ctx_opts["is_mobile"], **ctx_opts)
        ctx.add_init_script(seed_script(extra))
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(URL + query, wait_until="load", timeout=120_000)
        page.wait_for_selector('[data-hud-widget="vitals"]', timeout=90_000)
        page.wait_for_timeout(2500)
        data = page.evaluate(PROBE)
        data["pageErrors"] = errors
        data["shot"] = f"/tmp/opencode/cel-probe/vitals-{name}.png"
        page.screenshot(path=data["shot"])

        checks = {}
        if name == "default":
            checks["topLeft"] = bool(data["vitalsInTopLeft"])
            checks["clearOfStick"] = data["overlaps"]["vitalsStick"] == 0
            checks["toastBelow"] = data["toastBelowVitals"] is None or data["toastBelowVitals"]
            checks["onScreen"] = data["offscreen"] is False
            checks["variant"] = data["vitalsVariant"] == "mobile"
        elif name == "scaled":
            checks["clearOfStick"] = data["overlaps"]["vitalsStick"] == 0
            checks["onScreen"] = data["offscreen"] is False
            checks["scaledUp"] = bool(data["vitals"] and data["vitals"]["w"] > 150)
        elif name == "crowded":
            checks["compact"] = "ALT M" not in (data["vitalsText"] or "ALT M")
            checks["variant"] = data["vitalsVariant"] == "mobile"
            checks["hopsToTopRight"] = data["vitals"] is not None and data["vitals"]["left"] > data["viewport"][0] * 0.5
            checks["clearOfStick"] = data["overlaps"]["vitalsStick"] == 0
        else:
            checks["bottomLeft"] = bool(
                data["vitals"] and data["vitals"]["left"] < 60
                and data["vitals"]["bottom"] > 700
            )
            checks["noMobileVariant"] = data["vitalsVariant"] is None
            checks["clearOfStick"] = data["stick"] is None

        checks["noPageErrors"] = not errors
        data["checks"] = checks
        passed = all(checks.values())
        ok_all = ok_all and passed
        results[name] = data
        print(f"--- {name}: {'PASS' if passed else 'FAIL'}")
        print(json.dumps({k: data[k] for k in (
            "viewport", "vitalsVariant", "vitals", "stick", "heat", "toast",
            "toastVariant", "overlaps", "toastBelowVitals", "vitalsInTopLeft",
            "offscreen", "stickKnobCenter", "checks", "pageErrors")}, indent=2))
        ctx.close()
    browser.close()

print("ALL_SCENARIOS_PASS" if ok_all else "SCENARIO_FAILURES")
sys.exit(0 if ok_all else 1)
