# ECU Master Lab — Ecu Arabic Tune Vault

مكتبة ملفات ECU تعمل محلياً في المتصفح: تخزين الأصلي/المعدّل/المرجعي، استخراج المعرّفات من المحتوى،
مقارنة بايتية (2–6 ملفات)، قرار توافق متعدد المستويات، ومحرك معالجة fail-closed بسياسة سلامة.

- **التوثيق التقني الكامل** (التشغيل، البنية، حالات التوافق، سياسة السلامة، حدود المحرك، إضافة ECU جديد): [`DOCS.md`](./DOCS.md)
- **التشغيل**: `bun install && bun run dev` · **البناء**: `bun run build` · **الاختبارات**: `bun run test`
- **حدود مهمة**: الاختبارات الاصطناعية تثبت منطق المحرك فقط لا صلاحيته لملفات سيارات حقيقية؛ لا تُدعم خوارزميات Checksum غير الموثّقة؛ لا يُنقل أي تعديل يمس الانبعاثات أو السلامة أو التشخيص.

---

# Ecu Arabic Tune Vault

Build a complete, production-ready Automotive ECU Software & Binary (.BIN) File Management and Tuning System in a single complete build pass, featuring a full Arabic (`RTL` - default) interface with crisp `LTR` formatting for technical codes, hex values, software numbers, and binary filenames.



### 1. Strict Visual Identity & Layout Architecture (Exact Same Design System)

- **Color Palette:**

  - Primary Sidebar & Top Header: Deep Navy Blue (`#142646`) with crisp white and muted slate text.

  - Primary Actions, Active States & Highlights: Warm Amber Gold (`#E59A24`).

  - Main Workspace Background: Soft Cool Gray (`#F4F6F9`).

  - Cards & Modals: Pure White (`#FFFFFF`) with rounded corners (`rounded-xl`), subtle borders (`#E2E8F0`), and soft shadows.

- **Typography:** Load Google Fonts `Cairo` (weights 400, 600, 700) for Arabic (`RTL`) UI text and `Inter` / `JetBrains Mono` for ECU models, Software IDs, file sizes, checksums, and `.BIN` filenames (`LTR`).

- **Persistent Shell:**

  - **Collapsible Right Sidebar (`RTL`):** App logo placeholder ("ECU Master Lab") and 6 clear navigation modules:

    1. لوحة التحكم (`Dashboard`)

    2. معالجة ملفات BIN (`File Processor`)

    3. مكتبة السوفت وير (`Software Library`)

    4. إدارة أنواع ECU (`ECU Types`)

    5. سجل العمليات (`Processing Logs`)

    6. الإعدادات وبنية المحرك (`Settings & Engine`)

  - **Sticky Top Header:** Global quick search bar (`Ctrl + K`) to search by Software Number, ECU Type, or filename, Quick Upload `.BIN` action button, System Status badge, and Notifications bell.



### 2. Core Functional Modules & Strict Engineering Rules

1. **Dashboard (`لوحة التحكم`):**

   - **Top Quick-Action Bar:** `+ معالجة ملف BIN جديد`, `+ إضافة رقم Software`, `+ إضافة نوع ECU`, `عرض سجل العمليات`.

   - **4 KPI Summary Cards:**

     1. عدد أنواع وحدات التحكم ECU المسجلة (`ECU Types`).

     2. عدد أرقام Software المسجلة في المكتبة (`Registered Software IDs`).

     3. عدد الملفات الأصلية والمعدّلة المحفوظة (`Original & Modified Files`).

     4. إجمالي عمليات المعالجة الناجحة (`Successful Operations`).

   - **Actionable Live Widgets:**

     - **آخر عمليات معالجة الملفات:** Table showing filename, detected Software ID, ECU type, status badge, timestamp, and direct download button for completed files.

     - **توزيع السوفت وير حسب نوع ECU:** Visual progress bars showing registered software count per ECU family (e.g., `EDC17C57`, `MED17.5.25`, `SID807EVO`).



2. **ECU Types Management (`إدارة أنواع الكنترول ECU`):**

   - Add, edit, and delete ECU control unit types (e.g., `EDC17C57`, `MED17.5.25`, `SID807EVO`, `DCM6.2A`, `MD1CS003`) with fields for: ECU Code/Name, Manufacturer (`Bosch`, `Continental`, `Delphi`, `Marelli`), Architecture/MCU (`TriCore TC1793`, etc.), Expected Standard File Size (e.g., `4096 KB` / `2048 KB`), and technical notes.

   - Clicking any ECU type opens a clean drawer/view listing **all registered Software numbers** linked to that ECU type, with a quick button to add a new Software record directly under it.



3. **Software Library Management (`إدارة مكتبة السوفت وير`):**

   - Full CRUD management where the user can add new ECU types, Software numbers, and binary files at any time.

   - **Each Software Record includes:**

     - `Software Number` (e.g., `1037542891`, `10SW012458` — formatted `LTR` monospace).

     - Linked `ECU Type` selector.

     - **Original File Upload (`.BIN`):** Reads actual file metadata (filename, exact byte size, SHA-256 hash) and marks the original file as **Immutable / Read-Only (`محمي - للقراءة فقط`)** so original files can never be overwritten or altered during processing.

     - **Modified File Upload (`.BIN`):** Stores the tuned/patched binary file with modification tag (e.g., `Stage 1`, `DPF + EGR Off`, `AdBlue Off`), byte size, and SHA-256 hash.

     - Technical Notes, Edit Record modal, and Delete confirmation.



4. **Binary File Processing & Verification Engine (`معالجة الملفات`):**

   - **Drag-and-Drop `.BIN` Uploader:** Accepts binary `.bin` files and performs real client-side binary inspection (`ArrayBuffer` / `Uint8Array`) to extract actual byte size, compute SHA-256 checksum, and scan ASCII/hex strings inside the binary buffer for ECU signatures and Software numbers (plus a manual/test binary header helper for testing).

   - **Strict Multi-Factor Compatibility & Anti-Fake Rules (CRITICAL):**

     1. **Never rely on Software Number alone:** Compatibility requires matching **Software Number + ECU Type + Exact File Size / Binary Structure**.

     2. **Never fabricate or fake a tuning result:** Do NOT generate dummy modified files or display a success state unless a genuine verified matching record with an uploaded modified `.BIN` file exists in the library and passes validation.

     3. **Three Distinct Processing Outcomes with Clear Arabic Alerts:**

        - **Case A — Verified Compatible Match (`تطابق كامل ومتوافق` - Green Card):** Displays detected Software ID, matched ECU type, verified byte size, original vs. modified checksums, and library notes. Enables the primary `"تطبيق التعديل وتوليد الملف"` button, which executes the modular processor (`src/services/ecuProcessingEngine.ts`) without touching the original file, logs the operation, and provides a real downloadable `.BIN` file.

        - **Case B — Software Not Found (`السوفت وير غير موجود في المكتبة` - Amber Warning Card):** Displays the detected Software ID and file size, clearly states it does not exist in the library, and offers a 1-click `"إضافة هذا السوفت وير إلى المكتبة الآن"` button pre-filled with the uploaded file's metadata.

        - **Case C — Incompatible or Unrecognized File (`ملف غير متوافق أو تعذر التعرف عليه` - Red Error Card):** Triggered if the file is corrupted/unreadable, or if the Software Number matches a record **but the ECU Type or byte size mismatches**. Strictly blocks processing and displays a clear explanation of why the file was rejected.



5. **Processing Logs (`سجل العمليات`):**

   - Searchable and filterable audit table displaying: Uploaded Filename, File Size, Detected Software Number, ECU Type, Search & Processing Result badge (`تم التعديل بنجاح`, `غير موجود بالمكتبة`, `غير متوافق - مرفوض`, `تعذر التعرف على الملف`), Operation Date & Time, and a **Download Output File (`تنزيل الملف الناتج`)** button (enabled only for genuinely processed records).



### 3. Clean Modular Architecture (Ready for Future Engine & Local SQLite)

- **No External Backend Yet:** Do NOT connect Supabase or external APIs in this pass. Use clean React Context / state pre-populated with realistic automotive ECU sample records (`EDC17C57`, `MED17.5.25`, `SID807EVO`, `DCM6.2A`) and realistic processing logs so the app works immediately out of the box.

- **Pluggable Service Layer:** Isolate all storage operations in `src/services/ecuStorageService.ts` and all binary parsing, signature matching, and patching logic in `src/services/ecuProcessingEngine.ts` with well-typed TypeScript interfaces so a dedicated native binary processing engine or local SQLite database (via Electron) can be plugged in later without rewriting any UI components.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/5554d3b4-8f35-437b-aea4-9b93a16f26dc).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
