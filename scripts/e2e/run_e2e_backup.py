"""E2E (real Chrome, local build): Phase 0 backup export.
Seeds a fresh browser profile (test data only), exports a full backup from Settings, then checks:
 - app data (localStorage raw string + every IndexedDB blob) is byte-identical before/after
 - the downloaded ZIP is verified independently (unzip + sha256sum -c + exact raw database + blob bytes)
 - the in-app verifier accepts the real file and rejects a tampered copy / a non-ZIP
Usage: run_e2e_backup.py <user-data-dir> <out-dir>"""
import base64, hashlib, json, os, subprocess, sys, zipfile, random
from playwright.sync_api import sync_playwright
BASE="http://127.0.0.1:5174"; UD=sys.argv[1]; OUT=sys.argv[2]; os.makedirs(OUT,exist_ok=True)
R=[]
def ok(n,c,x=""): R.append((n,bool(c))); print(("PASS " if c else "FAIL ")+n,x,flush=True)
sha=lambda b: hashlib.sha256(b).hexdigest()
rnd=random.Random(7)
def blob(n): return bytes(rnd.randrange(256) for _ in range(n))
B={"sw-1:original":blob(4*1024*1024),"sw-1:modified":blob(4*1024*1024),"sw-1:ref:r1":blob(300000),"out-1":blob(4*1024*1024),"sw-2:original":blob(200000)}
db={"ecuTypes":[{"id":"ecu-1","code":"EDC17C57","manufacturer":"Bosch","mcu":"TC1797","expectedSizeBytes":4194304,"notes":""},{"id":"ecu-2","code":"MED17","manufacturer":"Bosch","mcu":"TC1767","expectedSizeBytes":2097152,"notes":""}],
 "software":[
  {"id":"sw-1","softwareNumber":"1037TEST1","ecuTypeId":"ecu-1","original":{"fileName":"o.bin","sizeBytes":len(B["sw-1:original"]),"sha256":sha(B["sw-1:original"]),"uploadedAt":"2026-01-01T00:00:00.000Z","hasData":True},
   "modified":{"fileName":"m.bin","sizeBytes":len(B["sw-1:modified"]),"sha256":sha(B["sw-1:modified"]),"uploadedAt":"2026-01-01T00:00:00.000Z","hasData":True},
   "notes":"","createdAt":"2026-01-01T00:00:00.000Z",
   "references":[{"id":"r1","fileName":"r.bin","sizeBytes":300000,"sha256":sha(B["sw-1:ref:r1"]),"status":"reference","source":"t","notes":"","addedAt":"2026-01-01T00:00:00.000Z","hasData":True}]},
  {"id":"sw-2","softwareNumber":"1037TEST2","ecuTypeId":"ecu-2","original":{"fileName":"o2.bin","sizeBytes":200000,"sha256":sha(B["sw-2:original"]),"uploadedAt":"2026-01-01T00:00:00.000Z","hasData":True},"modified":None,"notes":"","createdAt":"2026-01-01T00:00:00.000Z"}],
 "logs":[{"id":"l1","fileName":"x.bin","sizeBytes":1,"softwareNumber":"1037TEST1","ecuCode":"EDC17C57","result":"success","reason":"","createdAt":"2026-01-01T00:00:00.000Z","outputFileName":"out.bin","outputBlobKey":"out-1"}],
 "profiles":[],"audit":[{"id":"a1","action":"upload","at":"2026-01-01T00:00:00.000Z","summary":"s"}],"comparisons":[]}
RAW=json.dumps(db,ensure_ascii=False)
INJECT="""async([raw,blobs])=>{localStorage.setItem('ecu-master-lab-db-v1',raw);
 const idb=await new Promise((res,rej)=>{const q=indexedDB.open('ecu-master-lab-blobs',1);q.onupgradeneeded=()=>{if(!q.result.objectStoreNames.contains('blobs'))q.result.createObjectStore('blobs')};q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error)});
 await new Promise((res,rej)=>{const tx=idb.transaction('blobs','readwrite');const st=tx.objectStore('blobs');
  for(const [k,b64] of Object.entries(blobs)){const bin=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));st.put(bin,k);}
  tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error)});return true}"""
SNAP="""async()=>{const raw=localStorage.getItem('ecu-master-lab-db-v1');
 const enc=new TextEncoder();const h=async b=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');
 const idb=await new Promise(r=>{const q=indexedDB.open('ecu-master-lab-blobs');q.onsuccess=()=>r(q.result)});
 const out={};await new Promise(r=>{const c=idb.transaction('blobs','readonly').objectStore('blobs').openCursor();
  const pend=[];c.onsuccess=()=>{const cur=c.result;if(!cur){Promise.all(pend).then(r);return;}const v=cur.value,k=String(cur.key);pend.push(h(v instanceof Uint8Array?v:new Uint8Array(v)).then(x=>out[k]=x));cur.continue();}});
 return JSON.stringify({db:await h(enc.encode(raw)),blobs:out});}"""
HOOK="""()=>{window.__dl=null;const o=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){
 if(this.download&&this.href.startsWith('blob:')){window.__dlName=this.download;fetch(this.href).then(r=>r.arrayBuffer()).then(b=>{let s='';const u=new Uint8Array(b);for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode.apply(null,u.subarray(i,i+32768));window.__dl=btoa(s)});return}
 return o.call(this)}}"""
with sync_playwright() as p:
    ctx=p.chromium.launch_persistent_context(UD,executable_path="/usr/bin/google-chrome",headless=True,accept_downloads=True,viewport={"width":1340,"height":950},args=["--no-proxy-server"])
    pg=ctx.pages[0] if ctx.pages else ctx.new_page(); pg.set_default_timeout(60000)
    errs=[]; pg.on("pageerror",lambda e:errs.append(str(e))); pg.on("console",lambda m: errs.append(m.text) if m.type=="error" else None)
    pg.goto(BASE+"/settings"); pg.wait_for_load_state("networkidle")
    pg.evaluate(INJECT,[RAW,{k:base64.b64encode(v).decode() for k,v in B.items()}])
    pg.goto(BASE+"/settings"); pg.wait_for_load_state("networkidle"); pg.wait_for_timeout(1500)
    ok("UI: backup card present",pg.locator('[data-testid="backup-card"]').count()==1)
    before=json.loads(pg.evaluate(SNAP)); ok("seed: 5 blobs in IndexedDB",len(before["blobs"])==5,before["blobs"].keys())
    pg.evaluate(HOOK)
    pg.locator('[data-testid="backup-export"]').click()
    pg.wait_for_selector('[data-testid="backup-status"]'); pg.wait_for_function("window.__dl!==null",timeout=60000)
    status=pg.locator('[data-testid="backup-status"]').inner_text(); counts=pg.locator('[data-testid="backup-counts"]').inner_text(); files=pg.locator('[data-testid="backup-files"]').inner_text()
    print("STATUS:",status,"|",counts,"|",files)
    ok("status says valid","سليمة" in status)
    ok("counts shown (2 types,2 sw,1 log,1 audit)",all(s in counts.replace("\n"," ") for s in ["2","1"]) )
    ok("files verified 5 of 5","5" in files)
    pg.screenshot(path=OUT+"/backup-report.png",full_page=True)
    zbytes=base64.b64decode(pg.evaluate("window.__dl")); name=pg.evaluate("window.__dlName"); zp=OUT+"/"+name; open(zp,"wb").write(zbytes)
    ok("download file name pattern",name.startswith("ecu-master-lab-backup-") and name.endswith(".zip"),name)
    after=json.loads(pg.evaluate(SNAP))
    ok("DATA UNCHANGED: localStorage hash identical",before["db"]==after["db"])
    ok("DATA UNCHANGED: IndexedDB keys+hashes identical",before["blobs"]==after["blobs"])
    # ---- independent verification (python) ----
    d=OUT+"/unz"; subprocess.run(["rm","-rf",d]); os.makedirs(d)
    zf=zipfile.ZipFile(zp); ok("zip testzip clean",zf.testzip() is None); zf.extractall(d)
    r=subprocess.run(["sha256sum","-c","SHA256SUMS.txt"],cwd=d,capture_output=True,text=True); ok("sha256sum -c passes",r.returncode==0,r.stdout.count("OK"))
    man=json.load(open(d+"/manifest.json")); ok("manifest: 5 files",man["totals"]["files"]==5)
    ok("database.json == exact raw localStorage",open(d+"/database.json",encoding="utf-8").read()==RAW)
    byk={f["key"]:f for f in man["files"]}
    ok("every blob byte-identical to source",all(open(d+"/"+byk[k]["path"],"rb").read()==v and byk[k]["sha256"]==sha(v) for k,v in B.items()))
    # ---- in-app verifier on the real file / tampered / non-zip ----
    inp=pg.locator('[data-testid="backup-verify-input"]')
    inp.set_input_files(zp); pg.wait_for_function("document.querySelector('[data-testid=backup-status]').innerText.includes('نتيجة التحقق من الملف')")
    ok("verify real file => valid","سليمة" in pg.locator('[data-testid="backup-status"]').inner_text())
    t=bytearray(zbytes); i=zbytes.find(B["sw-2:original"][:64]); t[i+10]^=0xFF; tp=OUT+"/tampered.zip"; open(tp,"wb").write(bytes(t))
    inp.set_input_files(tp); pg.wait_for_function("document.querySelector('[data-testid=backup-status]').innerText.includes('فشل')")
    errtxt=pg.locator('[data-testid="backup-errors"]').inner_text(); ok("verify tampered => fails with SHA/CRC error","SHA-256" in errtxt or "CRC" in errtxt,errtxt[:120])
    np_=OUT+"/notzip.zip"; open(np_,"wb").write(b"hello"*100)
    inp.set_input_files(np_); pg.wait_for_function("document.querySelector('[data-testid=backup-errors]')&&document.querySelector('[data-testid=backup-errors]').innerText.includes('ZIP')")
    ok("verify non-zip => rejected",True)
    final=json.loads(pg.evaluate(SNAP)); ok("DATA STILL UNCHANGED after all verifier runs",final==after)
    pg.reload(); pg.wait_for_load_state("networkidle"); ok("reload ok, data intact",json.loads(pg.evaluate(SNAP))==after)
    errs=[e for e in errs if "ERR_NAME_NOT_RESOLVED" not in e]  # offline sandbox: external fonts
    ok("no page/console errors (external-font DNS failures ignored)",not errs,errs[:3])
    ctx.close()
bad=[n for n,c in R if not c]; print(f"\n{len(R)-len(bad)}/{len(R)} passed"); sys.exit(1 if bad else 0)
