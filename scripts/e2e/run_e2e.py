"""End-to-end UI check in real Chrome (persistent profile so IndexedDB survives a full browser restart)."""
import json, os, shutil, struct, sys, zlib
from playwright.sync_api import sync_playwright, expect

BASE = "http://127.0.0.1:5174"
F = "/home/claude/e2e/files"
SHOTS = "/home/claude/e2e/shots"
UD = "/home/claude/e2e/userdata"
shutil.rmtree(UD, ignore_errors=True); os.makedirs(SHOTS, exist_ok=True)
results = []
def ok(name, cond, extra=""):
    results.append((name, bool(cond), extra)); print(("PASS " if cond else "FAIL ") + name, extra, flush=True)

def launch(p):
    ctx = p.chromium.launch_persistent_context(UD, executable_path="/usr/bin/google-chrome", headless=True, accept_downloads=True,
                                               viewport={"width": 1280, "height": 900}, args=["--no-proxy-server"])
    page = ctx.pages[0] if ctx.pages else ctx.new_page()
    page.set_default_timeout(20000)
    return ctx, page

def goto(page, path):
    page.goto(BASE + path); page.wait_for_load_state("networkidle"); page.wait_for_timeout(800)

def upload_processor(page, name):
    goto(page, "/processor")
    page.locator("input[type=file]").first.set_input_files(f"{F}/{name}")
    page.wait_for_timeout(2500)

modal = lambda page: page.locator("div.fixed.inset-0").last

with sync_playwright() as p:
    ctx, page = launch(p)
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)))

    # ---- 1. Library: add reference pair ----
    goto(page, "/library")
    page.get_by_role("button", name="إضافة رقم Software").click()
    m = modal(page)
    m.get_by_placeholder("1037542891").fill("1037383736")
    m.locator("select").first.select_option(label="EDC16C39 — Bosch")
    m.locator("input[type=file]").nth(0).set_input_files(f"{F}/EDC16C39_1037383736_ORI.bin"); page.wait_for_timeout(800)
    m.locator("input[type=file]").nth(1).set_input_files(f"{F}/EDC16C39_1037383736_ST1.bin"); page.wait_for_timeout(800)
    m.get_by_role("button", name="حفظ").click()
    page.wait_for_timeout(1500)
    ok("library: record saved", page.get_by_text("1037383736").count() > 0)

    # ---- 2. IndexedDB persistence after closing the browser ----
    ctx.close()
    ctx, page = launch(p); page.on("pageerror", lambda e: errors.append(str(e)))
    goto(page, "/library"); page.wait_for_timeout(1500)
    keys = page.evaluate("""() => new Promise(r => { const q = indexedDB.open('ecu-master-lab-blobs'); q.onsuccess = () => { const t = q.result.transaction('blobs').objectStore('blobs').getAllKeys(); t.onsuccess = () => r(t.result); }; })""")
    ok("indexeddb: both binaries persisted after browser restart", len([k for k in keys if k.endswith(":original") or k.endswith(":modified")]) == 2, str(keys))
    card = page.locator("div.rounded-xl", has_text="1037383736").first
    ok("library: download buttons enabled after restart", card.get_by_role("button", name="تنزيل").first.is_enabled())
    ok("library: no 'file missing' notice", card.get_by_text("غير موجود في التخزين").count() == 0)
    page.screenshot(path=f"{SHOTS}/1_library_after_restart.png", full_page=True)

    # ---- 3. Processing without rules is rejected with a reason ----
    upload_processor(page, "car2_1037383736.bin")
    ok("no profile: rejected", page.get_by_text("المعالجة مرفوضة").count() > 0)
    ok("no profile: reason shown", page.get_by_text("لا يوجد ملف قواعد").count() > 0)
    ok("no profile: no generate button", page.get_by_role("button", name="توليد الملف الناتج").count() == 0)
    page.screenshot(path=f"{SHOTS}/2_rejected_no_profile.png", full_page=True)

    # ---- 4. Profiles: create ----
    goto(page, "/profiles")
    page.get_by_role("button", name="ملف قواعد جديد").click()
    m = modal(page)
    m.get_by_placeholder("EDC16C39 — 1037xxxxxx").fill("E2E profile")
    m.locator("select").first.select_option(label="EDC16C39")
    m.get_by_placeholder("1037383736, 1037394520").fill("1037383736")
    m.locator("label", has_text="مصدر التعريفات").locator("input").fill("E2E synthetic definition")
    m.get_by_role("button", name="إضافة").nth(0).click()
    m.get_by_placeholder("الاسم").nth(0).fill("Map block")
    m.get_by_placeholder("start 0x").fill("0x40000"); m.get_by_placeholder("end 0x").fill("0x48000")
    m.get_by_role("button", name="إضافة").nth(2).click()
    m.get_by_placeholder("الاسم").last.fill("Main CRC")
    m.get_by_placeholder("store offset 0x").fill("0xFFFF0")
    m.get_by_placeholder("0x0-0x8000, 0x10000-0x20000").fill("0x0-0xFFFF0")
    m.get_by_role("button", name="حفظ").click(); page.wait_for_timeout(800)
    ok("profiles: created", page.get_by_text("E2E profile").count() > 0)
    ok("profiles: structurally complete", page.get_by_text("مكتمل بنيوياً").count() > 0)

    # ---- 5. Edit ----
    page.get_by_role("button", name="تعديل").first.click()
    modal(page).get_by_placeholder("EDC16C39 — 1037xxxxxx").fill("E2E profile v2")
    modal(page).get_by_role("button", name="حفظ").click(); page.wait_for_timeout(600)
    ok("profiles: edited", page.get_by_text("E2E profile v2").count() > 0)

    # ---- 6. Test on the real reference files ----
    page.get_by_role("button", name="اختبار على المرجع").click()
    modal(page).get_by_role("button", name="تشغيل الاختبار").click(); page.wait_for_timeout(1500)
    txt = modal(page).inner_text()
    ok("profile test: checksum proven on reference", "إثبات ملاءمة Checksum لهذا الملف" in txt and "تغيّرت بين الأصلي والمعدّل" in txt)
    page.screenshot(path=f"{SHOTS}/3_profile_test.png", full_page=True)
    modal(page).get_by_role("button", name="إغلاق").click()

    # ---- 7. Export ----
    with page.expect_download() as dl:
        page.get_by_role("button", name="تصدير").first.click()
    path = dl.value.path(); exported = json.load(open(path))
    ok("profiles: exported JSON", exported.get("name") == "E2E profile v2" and exported["checksumRules"][0]["storeOffset"] == 0xFFFF0)
    shutil.copy(path, "/home/claude/e2e/exported.profile.json")

    # ---- 8. Delete ----
    page.get_by_role("button", name="حذف").first.click()
    modal(page).get_by_role("button", name="حذف").click(); page.wait_for_timeout(600)
    ok("profiles: deleted", page.get_by_text("E2E profile v2").count() == 0)
    ok("delete profile kept client files", page.evaluate("""() => new Promise(r => { const q = indexedDB.open('ecu-master-lab-blobs'); q.onsuccess = () => { const t = q.result.transaction('blobs').objectStore('blobs').count(); t.onsuccess = () => r(t.result); }; })""") >= 2)

    # ---- 9. Import ----
    page.locator("label", has_text="استيراد JSON").locator("input[type=file]").set_input_files("/home/claude/e2e/exported.profile.json")
    page.wait_for_timeout(800)
    ok("profiles: imported", page.get_by_text("E2E profile v2").count() > 0)
    page.screenshot(path=f"{SHOTS}/4_profiles.png", full_page=True)

    # ---- 10. Transfer onto a similar file ----
    upload_processor(page, "car2_1037383736.bin")
    ok("similar file: accepted with rules", page.get_by_text("الملف قابل للمعالجة وفق قواعد موثّقة").count() > 0)
    page.get_by_role("button", name="توليد الملف الناتج").click(); page.wait_for_timeout(800)
    with page.expect_download() as dl:
        page.get_by_role("button", name="تنزيل").first.click()
    out = open(dl.value.path(), "rb").read()
    inp = open(f"{F}/car2_1037383736.bin", "rb").read(); mod = open(f"{F}/EDC16C39_1037383736_ST1.bin", "rb").read()
    crc_ok = struct.unpack_from(">I", out, 0xFFFF0)[0] == (zlib.crc32(out[:0xFFFF0]) & 0xffffffff)
    changed = [i for i in range(len(out)) if out[i] != inp[i]]
    ok("output: CRC valid (verified independently with zlib)", crc_ok)
    ok("output: changes only inside map block + checksum", all(0x40000 <= i < 0x48000 or 0xFFFF0 <= i < 0xFFFF4 for i in changed), f"{len(changed)} bytes changed")
    ok("output: maps equal reference modified", out[0x40000:0x48000] == mod[0x40000:0x48000])
    ok("output: new car's own data kept (not a copy of old modified)", out[0x90000:0x90020] == b"\x42" * 32 and out != mod)
    page.screenshot(path=f"{SHOTS}/5_transfer_accepted.png", full_page=True)

    # ---- 11. Rejections are explained ----
    cases = [
        ("car3_wrongcal_1037383736.bin", "محتوى خرائط الملف الجديد"),
        ("car4_corrupt_1037383736.bin", "Checksum الملف الجديد قبل المعالجة"),
        ("nameonly_1037383736.bin", "في الاسم فقط"),
    ]
    for i, (name, reason) in enumerate(cases):
        upload_processor(page, name)
        body = page.inner_text("main") if page.locator("main").count() else page.inner_text("body")
        ok(f"rejected + explained: {name}", ("المعالجة مرفوضة" in body or "غير متوافق" in body) and reason in body and page.get_by_role("button", name="توليد الملف الناتج").count() == 0)
        page.screenshot(path=f"{SHOTS}/6_reject_{i}.png", full_page=True)

    # ---- 12. Logs show the checks ----
    goto(page, "/logs")
    ok("logs: entries recorded", page.get_by_text("car2_1037383736.bin").count() > 0)

    ok("no uncaught page errors", not errors, "; ".join(errors[:3]))
    ctx.close()

failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
sys.exit(1 if failed else 0)
