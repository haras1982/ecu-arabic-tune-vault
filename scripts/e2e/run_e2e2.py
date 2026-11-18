"""E2E for library/compare/compatibility/audit + reference files + IndexedDB persistence."""
import os, shutil, sys
from playwright.sync_api import sync_playwright
BASE="http://127.0.0.1:5174"; F="/home/claude/e2e/files"; UD="/home/claude/e2e/ud2"; SH="/home/claude/e2e/shots2"
shutil.rmtree(UD,ignore_errors=True); os.makedirs(SH,exist_ok=True)
R=[]
def ok(n,c,x=""): R.append((n,bool(c),x)); print(("PASS " if c else "FAIL ")+n, x, flush=True)
def launch(p):
    ctx=p.chromium.launch_persistent_context(UD, executable_path="/usr/bin/google-chrome", headless=True, accept_downloads=True, viewport={"width":1340,"height":950}, args=["--no-proxy-server"])
    pg=ctx.pages[0] if ctx.pages else ctx.new_page(); pg.set_default_timeout(20000); return ctx,pg
def goto(pg,path): pg.goto(BASE+path); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(700)
modal=lambda pg: pg.locator("div.fixed.inset-0").last
with sync_playwright() as p:
    ctx,pg=launch(p); errs=[]; pg.on("pageerror",lambda e:errs.append(str(e)))
    # add a library record with original+modified
    goto(pg,"/library")
    pg.get_by_role("button",name="إضافة رقم Software").click()
    m=modal(pg); m.get_by_placeholder("1037542891").fill("10SW019614")
    m.locator("select").first.select_option(label="EDC16C39 — Bosch")
    m.locator("input[type=file]").nth(0).set_input_files(f"{F}/EDC16C39_1037383736_ORI.bin"); pg.wait_for_timeout(600)
    m.locator("input[type=file]").nth(1).set_input_files(f"{F}/EDC16C39_1037383736_ST1.bin"); pg.wait_for_timeout(600)
    m.get_by_role("button",name="حفظ").click(); pg.wait_for_timeout(1200)
    ok("library record saved", pg.get_by_text("10SW019614").count()>0)
    # attach a reference file with status
    pg.get_by_role("button",name="إدارة الملفات المرجعية").click(); pg.wait_for_timeout(400)
    mm=modal(pg)
    mm.locator("select").first.select_option(value="similar")
    mm.locator("input[type=file]").set_input_files(f"{F}/car2_1037383736.bin"); pg.wait_for_timeout(1000)
    ok("reference file attached", mm.get_by_text("car2_1037383736.bin").count()>0)
    ok("reference status shown", mm.get_by_text("مشابه (غير مثبت)").count()>0)
    mm.get_by_role("button",name="إغلاق",exact=True).last.click(); pg.wait_for_timeout(400)
    pg.screenshot(path=f"{SH}/lib_refs.png",full_page=True)
    # IndexedDB persistence across browser restart: ref blob key present
    ctx.close(); ctx,pg=launch(p); pg.on("pageerror",lambda e:errs.append(str(e)))
    goto(pg,"/library"); pg.wait_for_timeout(1500)
    keys=pg.evaluate("""()=>new Promise(r=>{const q=indexedDB.open('ecu-master-lab-blobs');q.onsuccess=()=>{const t=q.result.transaction('blobs').objectStore('blobs').getAllKeys();t.onsuccess=()=>r(t.result);};})""")
    ok("ref blob persisted after restart", any(":ref:" in str(k) for k in keys), str([k for k in keys if ':ref:' in str(k)]))
    ok("ref count visible after restart", pg.get_by_text("ملفات مرجعية إضافية").count()>0)
    # Compare page
    goto(pg,"/compare")
    # each slot card has its own library <select>; pick file A then file B
    cards=pg.locator("div").filter(has_text="أو اختر من المكتبة")
    pg.locator("select").first.select_option(index=1); pg.wait_for_timeout(500)
    # after slot A is filled it shows file info; slot B's select is now the only one
    pg.locator("select").last.select_option(index=2); pg.wait_for_timeout(500)
    pg.get_by_role("button",name="قارن").click(); pg.wait_for_timeout(1500)
    body=pg.inner_text("body")
    ok("compare ran (bytes differing)", "بايتات مختلفة" in body)
    ok("compare has hex diff table", pg.locator("table").count()>0)
    pg.screenshot(path=f"{SH}/compare.png",full_page=True)
    # Compatibility page: upload off999-like similar file, reference the record -> rejected on policy (tag) OR conditional
    goto(pg,"/compatibility")
    pg.locator("select").first.select_option(index=1); pg.wait_for_timeout(300)
    pg.locator("input[type=file]").set_input_files(f"{F}/car2_1037383736.bin"); pg.wait_for_timeout(800)
    pg.get_by_role("button",name="افحص التوافق").click(); pg.wait_for_timeout(1200)
    cbody=pg.inner_text("body")
    ok("compatibility verdict shown", any(v in cbody for v in ["متوافق","يحتاج تحقق إضافي","مرفوض","أدلة غير كافية"]))
    ok("compatibility shows per-level checks", pg.get_by_text("رقم Software").count()>0 and pg.get_by_text("سياسة السلامة").count()>0)
    pg.screenshot(path=f"{SH}/compat.png",full_page=True)
    # Audit page: events recorded
    goto(pg,"/audit")
    ok("audit has entries", pg.get_by_text("مقارنة").count()>0 or pg.get_by_text("فحص توافق").count()>0)
    ab=pg.inner_text("body")
    ok("audit logged compare+compat", "مقارنة" in ab and ("فحص توافق" in ab or "توافق" in ab))
    pg.screenshot(path=f"{SH}/audit.png",full_page=True)
    ok("no uncaught page errors", not errs, "; ".join(errs[:3]))
    ctx.close()
bad=[r for r in R if not r[1]]
print(f"\n{len(R)-len(bad)}/{len(R)} passed")
sys.exit(1 if bad else 0)
