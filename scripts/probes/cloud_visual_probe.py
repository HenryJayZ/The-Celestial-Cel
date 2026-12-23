#!/usr/bin/env python3
"""Serial cloud screenshot + layout QA. Usage: cloud_visual_probe.py [base] [out]"""
import json, os, sys, time
from playwright.sync_api import sync_playwright

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3100").rstrip("/")
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.getcwd(), "qa-out")
os.makedirs(OUT, exist_ok=True)
SEED = """try{const k='amazing_cel_villain_save_v1';const s=JSON.parse(localStorage.getItem(k)||'{}');s.mobileWizardCompleted=true;s.mobileControlsMode='on';localStorage.setItem(k,JSON.stringify(s));}catch(e){}"""

AUDIT = r"""() => {
  const vis = (el) => { if(!el) return false; const s=getComputedStyle(el), r=el.getBoundingClientRect();
    return s.display!=='none' && s.visibility!=='hidden' && Number(s.opacity)>0.02 && r.width>0 && r.height>0; };
  const rect = (el) => { const r=el.getBoundingClientRect(); return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),right:Math.round(r.right),bottom:Math.round(r.bottom)}; };
  const label = (el) => (el.innerText||el.getAttribute('aria-label')||el.getAttribute('title')||'').replace(/\s+/g,' ').trim().slice(0,44);
  const slots=[...document.querySelectorAll('[data-mobile-slot]')].filter(vis).map(b=>{
    const r=rect(b), top=document.elementFromPoint(r.x+r.w/2,r.y+r.h/2), hs=top&&top.closest?top.closest('[data-mobile-slot]'):null;
    return {id:b.getAttribute('data-mobile-slot'),text:label(b),rect:r,hitSelf:hs===b,hit:top?top.tagName.toLowerCase():null};
  });
  const offscreenButtons=[...document.querySelectorAll('button')].filter(vis).map(b=>{const r=rect(b);return {text:label(b),rect:r,off:r.right<2||r.bottom<2||r.x>innerWidth-2||r.y>innerHeight-2};}).filter(b=>b.off);
  const vitals=document.querySelector('[data-hud-widget="vitals"]'), stick=document.querySelector('[data-mobile-joystick],[data-minecraft-dpad]'), toast=document.querySelector('[data-hud-toast]');
  let renderer=null;
  try { const r=window.__celestialRenderer; if(r){const gl=r.getContext(),a=gl.getContextAttributes?gl.getContextAttributes():null;
    renderer={pixelRatio:r.getPixelRatio(),buffer:[r.domElement.width,r.domElement.height],css:[r.domElement.clientWidth,r.domElement.clientHeight],antialias:a?a.antialias:null,drawCalls:r.info.render.calls,triangles:r.info.render.triangles,programs:r.info.programs?r.info.programs.length:null};}}catch(e){renderer={error:String(e)};}
  let spaceBodies=null;
  try { const dbg=window.__celestialDebug; if(dbg&&dbg.cosmic){ spaceBodies=dbg.cosmic.bodies.filter(b=>b&&b.group).map(b=>({name:b.name,kind:b.kind,radius:+b.radius.toFixed(1),visualScale:+b.visualScale.toFixed(2)})); } } catch(e) {}
  return {viewport:[innerWidth,innerHeight,devicePixelRatio],bodyState:document.body.dataset.state||null,district:document.body.dataset.district||null,spaceBodies,
    mobileControls:!!document.querySelector('[data-mobile-controls]'),mobileLookZone:!!document.querySelector('[data-mobile-look-zone]'),wizard:!!document.querySelector('[data-mobile-wizard]'),
    slots,tinySlots:slots.filter(s=>s.rect.w<40||s.rect.h<40).map(s=>({id:s.id,size:[s.rect.w,s.rect.h]})),offscreenButtons,
    vitals:vitals?{rect:rect(vitals),text:label(vitals),variant:vitals.getAttribute('data-hud-vitals-variant')}:null,
    stick:stick?{rect:rect(stick),mode:stick.getAttribute('data-joystick-mode')}:null,toast:toast?{rect:rect(toast),variant:toast.getAttribute('data-hud-toast-variant')}:null,renderer};
}"""

ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
SC = [
 ("desktop-title", "/", 'button:has-text("ENTER HORIZON CITY")', 1500, {"viewport":{"width":1440,"height":900},"device_scale_factor":1,"is_mobile":False,"has_touch":False}),
 ("desktop-gameplay", "/?autostart=1", '[data-hud-widget="vitals"]', 2400, {"viewport":{"width":1440,"height":900},"device_scale_factor":1,"is_mobile":False,"has_touch":False}),
 ("mobile-portrait-412", "/?autostart=1&mobile=1", "[data-mobile-slot]", 2600, {"viewport":{"width":412,"height":915},"device_scale_factor":2.625,"is_mobile":True,"has_touch":True,"user_agent":ANDROID}),
 ("mobile-small-360", "/?autostart=1&mobile=1", "[data-mobile-slot]", 2400, {"viewport":{"width":360,"height":640},"device_scale_factor":2,"is_mobile":True,"has_touch":True,"user_agent":ANDROID}),
 ("mobile-landscape-844", "/?autostart=1&mobile=1", "[data-mobile-slot]", 2400, {"viewport":{"width":844,"height":390},"device_scale_factor":2,"is_mobile":True,"has_touch":True,"user_agent":ANDROID}),
 ("desktop-space", "/?autostart=1", "[data-form-cycle]", 4200, {"viewport":{"width":1440,"height":900},"device_scale_factor":1,"is_mobile":False,"has_touch":False}, "() => window.__celestialDebug && window.__celestialDebug.api.enterSpace()"),
]

report = {"base":BASE,"scenarios":[]}; all_ok=True
with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True,args=["--use-gl=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist","--autoplay-policy=no-user-gesture-required"],ignore_default_args=["--enable-automation"])
    for row in SC:
        name,path,wait,settle,ctxopts=row[:5]; action=row[5] if len(row)>5 else None
        t0=time.time(); ctx=browser.new_context(service_workers="block",**ctxopts); ctx.add_init_script(SEED); page=ctx.new_page()
        ce,pe,rf=[],[],[]
        page.on("console",lambda m: ce.append(m.text) if m.type=="error" else None)
        page.on("pageerror",lambda e: pe.append(str(e)))
        page.on("requestfailed",lambda r: rf.append(r.url))
        e={"name":name,"consoleErrors":ce,"pageErrors":pe,"failedRequests":rf}
        try:
            page.goto(BASE+path,wait_until="load",timeout=120000); page.wait_for_selector(wait,timeout=120000)
            if action: page.evaluate(action)
            page.wait_for_timeout(settle)
            e.update(page.evaluate(AUDIT)); shot=os.path.join(OUT,name+".png"); page.screenshot(path=shot); e["screenshot"]=shot
            if ctxopts.get("is_mobile") and e.get("slots"):
                act={}
                for s in e["slots"]:
                    ok=False; err=""
                    for _attempt in range(2):
                        try:
                            page.locator(f'[data-mobile-slot="{s["id"]}"]').click(trial=True,timeout=12000); ok=True; break
                        except Exception as ex:
                            err=str(ex).splitlines()[0][:90]; page.wait_for_timeout(500)
                    act[s["id"]]=True if ok else err
                e["actionability"]=act
            fail=[]
            if ce: fail.append(f"{len(ce)} console errors")
            if pe: fail.append(f"{len(pe)} page errors")
            if e.get("offscreenButtons"): fail.append(f"{len(e['offscreenButtons'])} buttons outside viewport")
            if e.get("spaceBodies"):
                inflated=[b["name"] for b in e["spaceBodies"] if b["kind"] not in ("star","blackhole") and b["visualScale"]>1.05]
                if inflated: fail.append("inflated planet visuals: "+",".join(inflated))
            if ctxopts.get("is_mobile"):
                if not e.get("mobileControls"): fail.append("mobile controls missing")
                bad=[s["id"] for s in e.get("slots",[]) if not s.get("hitSelf")]
                if bad: fail.append("hit-test failed: "+",".join(bad))
                blocked=[k for k,v in e.get("actionability",{}).items() if v is not True]
                if blocked: fail.append("not tappable: "+",".join(blocked))
                if e.get("wizard"): fail.append("wizard covering HUD")
            e["failures"]=fail; e["ok"]=not fail; all_ok=all_ok and e["ok"]
        except Exception as ex:
            e["fatal"]=str(ex); e["ok"]=False; all_ok=False
        e["seconds"]=round(time.time()-t0,1); report["scenarios"].append(e)
        print(json.dumps({k:e.get(k) for k in ("name","ok","failures","fatal","seconds","screenshot","slots","tinySlots","renderer","spaceBodies")},ensure_ascii=False),flush=True)
        ctx.close()
    browser.close()
report["ok"]=all_ok
open(os.path.join(OUT,"visual-qa.json"),"w").write(json.dumps(report,indent=2))
print("CLOUD_VISUAL_QA_PASS" if all_ok else "CLOUD_VISUAL_QA_FAIL",flush=True)
sys.exit(0 if all_ok else 1)
