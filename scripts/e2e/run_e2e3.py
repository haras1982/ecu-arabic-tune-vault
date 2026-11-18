"""E2E (real Chrome, synthetic files): multi-file compare, go-to-address, save/persist, export, content validation,
same-name-different-content, source files untouched. Synthetic files prove UI logic only — nothing about real ECUs."""
import hashlib, os, shutil, sys
from playwright.sync_api import sync_playwright
BASE="http://127.0.0.1:5174"; F="/home/claude/e2e/files3"; UD="/home/claude/e2e/ud3"; SH="/home/claude/e2e/shots3"; DL="/home/claude/e2e/dl3"
shutil.rmtree(UD,ignore_errors=True); shutil.rmtree(DL,ignore_errors=True); os.makedirs(SH,exist_ok=True); os.makedirs(DL,exist_ok=True)
sha=lambda p: hashlib.sha256(open(p,'rb').read()).hexdigest()
SRC=[f"{F}/a.bin",f"{F}/b.bin",f"{F}/c.bin",f"{F}/x/a.bin",f"{F}/fake.bin"]
before={p:sha(p) for p in SRC}
R=[]
def ok(n,c,x=""): R.append((n,bool(c),x)); print(("PASS " if c else "FAIL ")+n,x,flush=True)
def launch(p):
    ctx=p.chromium.launch_persistent_context(UD,executable_path="/usr/bin/google-chrome",headless=True,accept_downloads=True,viewport={"width":1340,"height":950},args=["--no-proxy-server"])
    pg=ctx.pages[0] if ctx.pages else ctx.new_page(); pg.set_default_timeout(20000); return ctx,pg
def goto(pg,path): pg.goto(BASE+path); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(800)
def slot(pg,L): return pg.locator(f'[data-testid="slot-{L}"]')
with sync_playwright() as p:
    ctx,pg=launch(p); errs=[]; pg.on("pageerror",lambda e:errs.append(str(e)))
    goto(pg,"/compare")
    # content validation: PNG renamed .bin must be refused
    slot(pg,"A").locator("input[type=file]").set_input_files(f"{F}/fake.bin"); pg.wait_for_timeout(900)
    ok("PNG renamed .bin refused by content", "PNG" in pg.inner_text("body") and slot(pg,"A").locator("input[type=file]").count()==1)
    # 3 files
    slot(pg,"A").locator("input[type=file]").set_input_files(f"{F}/a.bin"); pg.wait_for_timeout(600)
    slot(pg,"B").locator("input[type=file]").set_input_files(f"{F}/b.bin"); pg.wait_for_timeout(600)
    pg.get_by_role("button",name="إضافة ملف").click(); pg.wait_for_timeout(300)
    ok("third slot appears", slot(pg,"C").count()==1)
    slot(pg,"C").locator("input[type=file]").set_input_files(f"{F}/c.bin"); pg.wait_for_timeout(600)
    ok("identifiers shown with content offsets", "@0x" in slot(pg,"A").inner_text())
    pg.get_by_role("button",name="قارن",exact=True).click(); pg.wait_for_timeout(2500)
    res=pg.locator('[data-testid="compare-result"]'); txt=res.inner_text()
    ok("result has SHA-256 of all 3 files", txt.count("SHA-256")>=3)
    ok("matrix shows 4 and 10 differing bytes", "4" in res.locator("table").first.inner_text() and "10" in res.locator("table").first.inner_text())
    ok("two regions found", "عدد المناطق" in txt and res.locator("tbody tr[data-offset]").count()==2, str(res.locator("tbody tr[data-offset]").count()))
    # go to address
    pg.get_by_label("انتقال إلى عنوان").fill("0x5001"); pg.get_by_role("button",name="انتقال",exact=True).click(); pg.wait_for_timeout(500)
    ok("go-to inside region reports containing region", "يقع داخل منطقة" in pg.inner_text("body") and "0x5000" in pg.inner_text("body"))
    pg.get_by_label("انتقال إلى عنوان").fill("0x6000"); pg.get_by_label("انتقال إلى عنوان").press("Enter"); pg.wait_for_timeout(400)
    ok("go-to between regions reports next region", "أقرب منطقة تالية" in pg.inner_text("body") and "0x9000" in pg.inner_text("body"))
    pg.get_by_label("انتقال إلى عنوان").fill("zz"); pg.get_by_role("button",name="انتقال",exact=True).click(); pg.wait_for_timeout(300)
    ok("invalid address rejected", "عنوان غير صالح" in pg.inner_text("body"))
    pg.get_by_label("بحث",exact=True).fill("9000"); pg.wait_for_timeout(300)
    ok("search filters regions", res.locator("tbody tr[data-offset]").count()==1)
    pg.get_by_label("بحث",exact=True).fill("")
    pg.screenshot(path=f"{SH}/compare3.png",full_page=True)
    # exports
    with pg.expect_download() as d1: pg.get_by_role("button",name="تصدير التقرير").click()
    f1=f"{DL}/report.txt"; d1.value.save_as(f1); t=open(f1,encoding='utf-8').read()
    ok("text report downloaded with SHA-256", sha("%s/a.bin"%F) in t and "ECU Master Lab" in t)
    with pg.expect_download() as d2: pg.get_by_role("button",name="تصدير JSON").click()
    f2=f"{DL}/r.json"; d2.value.save_as(f2); import json; j=json.load(open(f2))
    ok("JSON export has matrix + regions", j["matrix"][0][1]==4 and len(j["regions"])==2)
    # save
    pg.get_by_role("button",name="حفظ في المكتبة").click(); pg.wait_for_timeout(600)
    ok("comparison saved + listed", pg.locator('[data-testid="saved-comparisons"]').count()==1)
    # restart browser: saved comparison persists
    ctx.close(); ctx,pg=launch(p); pg.on("pageerror",lambda e:errs.append(str(e)))
    goto(pg,"/compare")
    ok("saved comparison persists after browser restart", pg.locator('[data-testid="saved-comparisons"]').count()==1 and "3 ملفات" in pg.inner_text("body"))
    # same name & size, different content
    slot(pg,"A").locator("input[type=file]").set_input_files(f"{F}/a.bin"); pg.wait_for_timeout(500)
    slot(pg,"B").locator("input[type=file]").set_input_files(f"{F}/x/a.bin"); pg.wait_for_timeout(500)
    pg.get_by_role("button",name="قارن",exact=True).click(); pg.wait_for_timeout(2000)
    ok("same name+size, different content → 1 byte differs", "عدد المناطق" in pg.inner_text("body") and pg.locator('[data-testid="compare-result"] tbody tr[data-offset]').count()==1)
    # audit
    goto(pg,"/audit"); b=pg.inner_text("body")
    ok("audit logged compare, save and downloads", "مقارنة" in b and "حفظ مقارنة" in b and "تنزيل" in b)
    # library: hardware/calibration IDs + full SHA + versions on reference files
    goto(pg,"/library")
    pg.get_by_role("button",name="إضافة رقم Software").click(); m=pg.locator("div.fixed.inset-0").last
    m.get_by_placeholder("1037542891").fill("10SW019614")
    m.locator("select").first.select_option(index=0)
    m.locator("input[type=file]").nth(0).set_input_files(f"{F}/a.bin"); pg.wait_for_timeout(700)
    m.locator("label", has_text="Hardware IDs").locator("input").fill("HW-TEST-1, HW-TEST-2")
    m.locator("label", has_text="Calibration IDs").locator("input").fill("CAL-9")
    m.get_by_role("button",name="حفظ").click(); pg.wait_for_timeout(1200)
    ok("library record saved", pg.get_by_text("10SW019614").count()>0)
    ok("user-entered HW/Cal IDs shown as user-provided", "HW-TEST-1, HW-TEST-2" in pg.locator('[data-testid="user-ids"]').inner_text() and "CAL-9" in pg.locator('[data-testid="user-ids"]').inner_text())
    pg.get_by_role("button",name="إدارة الملفات المرجعية").click(); pg.wait_for_timeout(400); mm=pg.locator("div.fixed.inset-0").last
    mm.locator("input[type=file]").set_input_files(f"{F}/b.bin"); pg.wait_for_timeout(900)
    mm.locator("input[type=file]").set_input_files(f"{F}/c.bin"); pg.wait_for_timeout(900)
    mt=mm.inner_text()
    ok("reference versions v1 and v2 shown", "v1" in mt and "v2" in mt)
    ok("full 64-char SHA-256 shown", sha(f"{F}/b.bin") in mt)
    mm.get_by_role("button",name="إغلاق",exact=True).last.click()
    # dashboard real data
    goto(pg,"/"); dbody=pg.inner_text("body")
    import re
    ok("dashboard counts come from the DB (1 software, 0 processing)", re.search(r"\n1\s*\nأرقام Software المسجلة",dbody) is not None and re.search(r"\n0\s*\nعمليات المعالجة الناجحة",dbody) is not None)
    # RTL
    ok("document is RTL/Arabic", pg.evaluate("document.documentElement.dir")=="rtl" and pg.evaluate("document.documentElement.lang").startswith("ar"))
    # mobile viewport: no horizontal overflow on compare
    pg.set_viewport_size({"width":390,"height":844}); goto(pg,"/compare")
    ov=pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    ok("mobile: no horizontal page overflow on /compare", ov<=1, str(ov))
    pg.screenshot(path=f"{SH}/mobile_compare.png",full_page=True)
    ok("no uncaught page errors", not errs, "; ".join(errs[:3]))
    ctx.close()
after={p:sha(p) for p in SRC}
ok("source files unchanged (SHA-256 before == after)", before==after)
bad=[r for r in R if not r[1]]
print(f"\n{len(R)-len(bad)}/{len(R)} passed"); sys.exit(1 if bad else 0)
