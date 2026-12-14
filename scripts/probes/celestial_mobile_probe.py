"""
Mobile HUD hit-test probe for The Celestial Cel.

Proves (or disproves) that the round action buttons are hit-testable on a
touch device, and measures how the joystick base/knob/guide are rendered.

Usage:
    python celestial_mobile_probe.py [url] [label] [outdir]
"""
import json
import os
import sys

from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100/?autostart=1&mobile=1"
LABEL = sys.argv[2] if len(sys.argv) > 2 else "run"
OUTDIR = sys.argv[3] if len(sys.argv) > 3 else "/tmp/opencode/cel-probe"
os.makedirs(OUTDIR, exist_ok=True)

SAVE_SEED = """
try {
  const k = 'amazing_cel_villain_save_v1';
  const s = JSON.parse(localStorage.getItem(k) || '{}');
  s.mobileWizardCompleted = true;
  s.mobileControlsMode = 'on';
  s.mobilePerfMigration = 3;
  if (!s.quality) s.quality = 'low';
  localStorage.setItem(k, JSON.stringify(s));
} catch (e) {}
"""

PROBE = r"""
() => {
  const btns = [...document.querySelectorAll('[data-mobile-slot]')];
  const describe = (el) => {
    if (!el) return null;
    const cls = (el.className && typeof el.className === 'string')
      ? el.className.split(/\s+/).filter(Boolean).slice(0, 3).join('.')
      : '';
    return el.tagName.toLowerCase() + (cls ? '.' + cls : '');
  };
  const rows = btns.map((b) => {
    const r = b.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const el = document.elementFromPoint(cx, cy);
    const inside = el && el.closest ? el.closest('[data-mobile-slot]') : null;
    return {
      id: b.getAttribute('data-mobile-slot'),
      rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      center: [Math.round(cx), Math.round(cy)],
      hit: describe(el),
      hitSlot: inside ? inside.getAttribute('data-mobile-slot') : null,
      hitLookZone: !!(el && el.closest && el.closest('[data-mobile-look-zone]')),
      hitInteractive: !!(el && el.closest && el.closest('[data-ui-interactive="true"]')),
      pointerEvents: getComputedStyle(b).pointerEvents,
      disabled: b.disabled === true,
    };
  });

  const stick = document.querySelector('[data-mobile-joystick]');
  let stickInfo = null;
  if (stick) {
    const r = stick.getBoundingClientRect();
    const knob = stick.querySelector('.cel-mobile-stick-knob');
    const guide = stick.querySelector('.cel-mobile-stick-guide');
    const kr = knob ? knob.getBoundingClientRect() : null;
    stickInfo = {
      base: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
      knobOffset: kr
        ? [Math.round(kr.left - r.left), Math.round(kr.top - r.top), Math.round(kr.width), Math.round(kr.height)]
        : null,
      // how far the knob centre is from the base centre (px). 0,0 == perfectly centred
      knobCenterError: kr
        ? [Math.round(kr.left - r.left + kr.width / 2 - r.width / 2), Math.round(kr.top - r.top + kr.height / 2 - r.height / 2)]
        : null,
      guideOpacity: guide ? getComputedStyle(guide).opacity : null,
      guideSize: guide
        ? [Math.round(guide.getBoundingClientRect().width), Math.round(guide.getBoundingClientRect().height)]
        : null,
      baseShadow: getComputedStyle(stick).boxShadow,
      baseBorder: getComputedStyle(stick).border,
      baseBackground: getComputedStyle(stick).backgroundImage,
    };
  }

  const dpad = document.querySelector('[data-minecraft-dpad]');
  const wizard = document.querySelector('[data-mobile-wizard]');
  return {
    viewport: [innerWidth, innerHeight, devicePixelRatio],
    buttonCount: btns.length,
    rows,
    stickInfo,
    dpadPresent: !!dpad,
    wizardPresent: !!wizard,
  };
}
"""

report = {"label": LABEL, "url": URL, "consoleErrors": [], "pageErrors": []}

with sync_playwright() as pw:
    browser = pw.chromium.launch(
        headless=True,
        args=[
            "--use-gl=swiftshader",
            "--enable-unsafe-swiftshader",
            "--ignore-gpu-blocklist",
            "--autoplay-policy=no-user-gesture-required",
        ],
        ignore_default_args=["--enable-automation"],
    )
    context = browser.new_context(
        viewport={"width": 412, "height": 915},
        device_scale_factor=2.625,
        is_mobile=True,
        has_touch=True,
        user_agent=(
            "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
        ),
    )
    context.add_init_script(SAVE_SEED)
    page = context.new_page()
    page.on("console", lambda m: report["consoleErrors"].append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: report["pageErrors"].append(str(e)))

    page.goto(URL, wait_until="load", timeout=120_000)
    try:
        page.wait_for_selector("[data-mobile-slot]", timeout=90_000)
        page.wait_for_selector("[data-mobile-look-zone]", timeout=30_000)
    except Exception as exc:
        report["fatal"] = f"HUD never mounted: {exc}"
        print(json.dumps(report, indent=2))
        sys.exit(1)

    page.wait_for_timeout(3200)  # let CloudCutscene / banners / auto-hide fades settle

    probe = page.evaluate(PROBE)
    report.update(probe)

    # Playwright's own actionability hit-test (same code path as a real tap).
    actionability = {}
    for row in probe["rows"]:
        slot = row["id"]
        try:
            page.locator(f'[data-mobile-slot="{slot}"]').click(trial=True, timeout=6000)
            actionability[slot] = "TAPPABLE"
        except Exception:
            actionability[slot] = "BLOCKED"
    report["actionability"] = actionability
    report["tappableCount"] = sum(1 for v in actionability.values() if v == "TAPPABLE")

    # Does the pointer-events inheritance actually let a tap fall through to the
    # look zone (= melee/punch on Android)?
    if probe["rows"]:
        first = probe["rows"][0]["center"]
        report["tapFallthrough"] = page.evaluate(
            """([x, y]) => {
                const el = document.elementFromPoint(x, y);
                return {
                    target: el ? el.tagName.toLowerCase() : null,
                    isLookZone: !!(el && el.closest && el.closest('[data-mobile-look-zone]')),
                    isUiInteractive: !!(el && el.closest && el.closest('[data-ui-interactive="true"]')),
                };
            }""",
            first,
        )

    page.screenshot(path=os.path.join(OUTDIR, f"{LABEL}-hud.png"), full_page=False)
    stick = page.locator("[data-mobile-joystick]")
    if stick.count() > 0:
        try:
            stick.screenshot(path=os.path.join(OUTDIR, f"{LABEL}-stick.png"))
        except Exception as exc:
            report["stickShotError"] = str(exc)
    try:
        page.locator('[data-mobile-slot="jump"]').screenshot(
            path=os.path.join(OUTDIR, f"{LABEL}-jump.png")
        )
    except Exception as exc:
        report["jumpShotError"] = str(exc)

    browser.close()

report["ok"] = report.get("buttonCount", 0) == 9 and report.get("tappableCount", 0) == 9
print(json.dumps(report, indent=2))
sys.exit(0 if report["ok"] else 1)
