"""E2E (real Chrome): save a 3-file comparison, start a new one, reopen the saved one from the list,
check every restored value, reload/restart, confirm the library is untouched, delete with confirmation.
Usage: run_e2e4.py <file1> <file2> <file3> <user-data-dir>   (files are opened read-only)"""
import hashlib, json, os, re, sys
from playwright.sync_api import sync_playwright
BASE="http://127.0.0.1:5174"; FILES=sys.argv[1:4]; UD=sys.argv[4]
sha=lambda p: hashlib.sha256(open(p,'rb').read()).hexdigest()
before_src={p:sha(p) for p in FILES}
R=[]
def ok(n,c,x=""): R.append((n,bool(c))); print(("PASS " if c else "FAIL ")+n,x,flush=True)
def launch(p):
    ctx=p.chromium.launch_persistent_context(UD,executable_path="/usr/bin/google-chrome",headless=True,accept_downloads=True,viewport={"width":1340,"height":950},args=["--no-proxy-server"])
    pg=ctx.pages[0] if ctx.pages else ctx.new_page(); pg.set_default_timeout(30000); return ctx,pg
def goto(pg,path): pg.goto(BASE+path); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(1000)
LIB_JS="""async()=>{const d=JSON.parse(localStorage.getItem('ecu-master-lab-db-v1')||'{}');
 const keys=await new Promise(r=>{const q=indexedDB.open('ecu-master-lab-blobs');q.onsuccess=()=>{const db=q.result;
 if(!db.objectStoreNames.contains('blobs')){r([]);return;}const t=db.transaction('blobs','readonly').objectStore('blobs').getAllKeys();t.onsuccess=()=>r(t.result.map(String).sort());};q.onerror=()=>r(['ERR']);});
 return JSON.stringify({software:d.software,ecuTypes:d.ecuTypes,profiles:d.profiles,logs:d.logs,blobKeys:keys});}"""
def snap(pg): return pg.evaluate(LIB_JS)
def state(pg):
    res=pg.locator('[data-testid="compare-result"]')
    t=res.inner_text()
    shas=re.findall(r"[0-9a-f]{64}",t)
    matrix=res.locator('table[aria-label="مصفوفة الاختلاف"] tbody').inner_text()
    rows=[(r.get_attribute("data-offset"), r.inner_text()) for r in res.locator("tbody tr[data-offset]").all()]
    stats=res.locator("dl").inner_text() if res.locator("dl").count() else ""
    names=[n for n in re.findall(r"·\s*(\S+)\s*·",t)]
    return {"shas":shas,"matrix":matrix,"rows":rows,"stats":stats,"text_has_names":[os.path.basename(f) in t for f in FILES]}
with sync_playwright() as p:
    ctx,pg=launch(p); errs=[]; pg.on("pageerror",lambda e:errs.append(str(e)))
    goto(pg,"/compare")
    lib0=snap(pg); n_saved0=pg.locator('[data-testid="saved-item"]').count()
    # 1. upload three files
    S=lambda L: pg.locator(f'[data-testid="slot-{L}"]')
    S("A").locator("input[type=file]").set_input_files(FILES[0]); pg.wait_for_timeout(1500)
    S("B").locator("input[type=file]").set_input_files(FILES[1]); pg.wait_for_timeout(1500)
    pg.get_by_role("button",name="إضافة ملف").click()
    S("C").locator("input[type=file]").set_input_files(FILES[2]); pg.wait_for_timeout(1500)
    # 2. compare
    pg.get_by_role("button",name="قارن",exact=True).click()
    pg.wait_for_selector('[data-testid="compare-result"]',timeout=120000); pg.wait_for_timeout(800)
    orig=state(pg)
    ok("comparison ran: 3 SHA-256, matrix, hex rows", len(orig["shas"])==3 and len(orig["rows"])>0, f'{len(orig["rows"])} rows')
    ok("SHA-256 shown = real file hashes", orig["shas"]==[before_src[f] for f in FILES])
    # 3. save — result must stay on screen
    pg.get_by_label("ملاحظة للحفظ (اختياري)").fill("اختبار الاستعادة")
    pg.get_by_role("button",name="حفظ في المكتبة").click(); pg.wait_for_timeout(1000)
    ok("after save the result stays displayed (no reset)", pg.locator('[data-testid="compare-result"]').count()==1 and state(pg)==orig)
    ok("saved list grew by one", pg.locator('[data-testid="saved-item"]').count()==n_saved0+1)
    # 4. new comparison
    pg.get_by_role("button",name="مقارنة جديدة").click(); pg.wait_for_timeout(500)
    ok("new comparison clears the screen", pg.locator('[data-testid="compare-result"]').count()==0 and S("A").locator("input[type=file]").count()==1)
    # 5. open the previous one from the saved list
    pg.locator('[data-testid="saved-item"]').first.get_by_role("button",name="فتح",exact=True).click(); pg.wait_for_timeout(1200)
    # 6. everything restored
    rest=state(pg)
    ok("restored: banner shown with note", pg.locator('[data-testid="opened-saved-banner"]').count()==1 and "اختبار الاستعادة" in pg.locator('[data-testid="opened-saved-banner"]').inner_text())
    ok("restored: same 3 SHA-256", rest["shas"]==orig["shas"])
    ok("restored: file names", all(rest["text_has_names"]))
    ok("restored: identical matrix", rest["matrix"]==orig["matrix"])
    ok("restored: identical union stats", rest["stats"]==orig["stats"], rest["stats"].replace("\n"," | "))
    ok("restored: identical hex regions (offsets + values)", rest["rows"]==orig["rows"], f'{len(rest["rows"])} rows')
    pg.get_by_label("انتقال إلى عنوان").fill(hex(int(orig["rows"][0][0]))); pg.get_by_role("button",name="انتقال",exact=True).click(); pg.wait_for_timeout(400)
    ok("restored: go-to-address works on saved data", "يقع داخل منطقة" in pg.inner_text("body"))
    # Headless Chrome closes a reused persistent profile on its 2nd real download (also on 6e9dcc2, unrelated
    # to the app), so the export is captured at the <a download> click and its blob read back instead.
    pg.evaluate("""()=>{window.__dl=null;const o=HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click=function(){if(this.download){window.__dl=fetch(this.href).then(r=>r.text()).then(t=>({name:this.download,text:t}));return;}return o.call(this);};}""")
    pg.get_by_role("button",name="تصدير التقرير").click()
    got=pg.evaluate("()=>window.__dl"); txt=got["text"]
    ok("restored: report export contains the SHA-256", all(h in txt for h in orig["shas"]))
    pg.screenshot(path="/home/claude/e2e/restored.png",full_page=True)
    # 7. reload and reopen
    pg.reload(); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(1000)
    pg.locator('[data-testid="saved-item"]').first.get_by_role("button",name="فتح",exact=True).click(); pg.wait_for_timeout(1200)
    ok("after reload: reopened result identical", state(pg)==rest)
    ctx.close(); ctx,pg=launch(p); pg.on("pageerror",lambda e:errs.append(str(e)))
    goto(pg,"/compare")
    pg.locator('[data-testid="saved-item"]').first.get_by_role("button",name="فتح",exact=True).click(); pg.wait_for_timeout(1200)
    ok("after browser restart: reopened result identical", state(pg)==rest)
    # 8. library untouched (software, ECU types, rules, logs, IndexedDB blob keys)
    lib1=snap(pg)
    ok("library data unchanged by compare/save/open", lib1==lib0, f'blobs={len(json.loads(lib0)["blobKeys"])} software={len(json.loads(lib0)["software"] or [])}')
    # delete: separate button + in-app confirmation; cancel keeps it
    cnt=pg.locator('[data-testid="saved-item"]').count()
    pg.locator('[data-testid="saved-item"]').first.get_by_label("حذف المقارنة المحفوظة").click(); pg.wait_for_timeout(300)
    dlg=pg.get_by_role("dialog") if pg.get_by_role("dialog").count() else pg.locator("div.fixed.inset-0").last
    ok("delete asks for confirmation", "تأكيد الحذف" in dlg.inner_text())
    dlg.get_by_role("button",name="إلغاء").click(); pg.wait_for_timeout(300)
    ok("cancel keeps the saved comparison", pg.locator('[data-testid="saved-item"]').count()==cnt)
    ok("no uncaught page errors", not errs, "; ".join(errs[:2]))
    ctx.close()
ok("source files unchanged", before_src=={p:sha(p) for p in FILES})
bad=[r for r in R if not r[1]]; print(f"\n{len(R)-len(bad)}/{len(R)} passed"); sys.exit(1 if bad else 0)
