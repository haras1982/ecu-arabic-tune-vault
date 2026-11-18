# ECU Master Lab — خطة قاعدة البيانات (Supabase)

هذه الوثيقة مرجع للمرحلة الجديدة. إنشاء الجداول يتم عبر Lovable فقط، ولا يُعدَّل أي كود أو واجهة بسببها.
آخر مراجعة: 2026-11-18.

## القرارات المعتمدة
1. عدة مستخدمين داخل مؤسسة واحدة، مع إمكانية إضافة مؤسسات لاحقاً.
2. ثلاثة أدوار: `admin` و`operator` و`reader`.
3. لا تسجيل عام؛ إنشاء الحسابات يكون من المسؤول فقط.
4. عزل كامل بين المؤسسات (Multi-tenancy) عبر `org_id` في كل جدول.
5. الفحص (Reader) لا يحفظ أي سجل ولا يغيّر أي بيانات.
6. الحذف للمسؤول (admin) فقط، والملفات الأصلية لا تُعدَّل ولا تُحذف إلا عند حذف البرمجية كاملة.
7. محرك تحليل BIN لا يتغير.

## الجداول (11 جدولاً)
المؤسسات والعضوية:
- `organizations` — id, slug (فريد), name, status (active/suspended), created_at.
- `profiles` — user_id (مرجع auth.users), display_name. بلا دور ولا مؤسسة.
- `organization_members` — (org_id, user_id) مفتاح مركّب، role (`app_role`: admin/operator/reader)، status (active/disabled)، created_by، created_at.

البيانات (كل جدول يحمل org_id ومفاتيحه مركّبة مع org_id):
- `ecu_types` — id, code (فريد داخل المؤسسة)، manufacturer، mcu، expected_size_bytes، notes.
- `software` — id، software_number، ecu_type_id، notes، created_at، hardware_ids[]، calibration_ids[]، comparison (jsonb)، sample، status (active/deleting). فريد: (org_id, software_number, ecu_type_id). مرجع إلى ecu_types بقيد RESTRICT.
- `software_files` — id، software_id، role (original/modified)، file_name، size_bytes، sha256، uploaded_at، tag، storage_path. فريد: (org_id, software_id, role). مسار التخزين يبدأ بـ `org_id/software_id/`.
- `reference_files` — id، software_id، file_name، size_bytes، sha256، status، source، notes، version، identifiers (jsonb)، added_at، storage_path.
- `processing_profiles` — id، name، ecu_type_id، software_numbers[]، calibration_regions، identity_regions، checksum_rules، identity_fields (jsonb)، source، notes، created_at، updated_at.
- `processing_logs` — id، file_name، size_bytes، software_number، ecu_code، result، reason، created_at، output_file_name، output_storage_path، audit (jsonb)، sample. بلا مرجع إلى software (السجل يبقى بعد حذف البرمجية).
- `audit_log` — id، action، at، actor_id (auth.uid())، summary، file_names[]، sha256، outcome. إضافة فقط.
- `saved_comparisons` — id، created_at، note، files، matrix، region_count، classified، regions، all_same_size، union_bytes، union_percent (jsonb وحقول بسيطة). بلا مرجع إلى software.

## الصلاحيات (RLS)
- تفعيل RLS وفرضه (FORCE) على كل الجداول، ولا صلاحية لـ `anon`.
- القراءة: عضو فعّال في المؤسسة (`is_org_member(org_id)`).
- الإضافة والتعديل: `admin` و`operator` فقط، مع شرط نفسه في WITH CHECK.
- الحذف: `admin` فقط، ولا حذف لـ `software_files` بدور original إلا عند `software.status = 'deleting'`.
- `audit_log`: قراءة وإضافة فقط، بلا تعديل أو حذف لأي دور.
- `organizations` و`organization_members`: لا إضافة ولا تعديل ولا حذف من العميل، تُدار عبر دوال خادم فقط.
- `profiles`: المستخدم يقرأ ويعدّل صفه فقط.
- دالتان مساعدتان: `is_org_member` و`has_org_role` بـ SECURITY DEFINER و`search_path` ثابت.
- مشغّلات: منع تغيير org_id بعد الإنشاء، وضبط created_by تلقائياً، ومنع تعديل الملف الأصلي أو حذفه إلا بالشرط أعلاه.

## التخزين (Supabase Storage)
- حاوية خاصة واحدة اسمها `ecu-bin`، حد الملف 16 MB، نوع `application/octet-stream`.
- القراءة لأعضاء المؤسسة، والرفع لـ admin وoperator، ولا تعديل ولا حذف من العميل.
- الحذف الفعلي يتم عبر دالة خادم فقط.

## الإعداد
- تفعيل قاعدة البيانات للمشروع.
- تعطيل التسجيل العام في المصادقة.
- لا توجد بيانات تجريبية في القاعدة.
- لا تعديل لأي واجهة أو محرك.

## الاختبارات بعد التنفيذ
- تحقق أن كل الجداول فيها RLS مفعّل ومفروض.
- مستخدم من مؤسسة لا يرى بيانات مؤسسة أخرى.
- Reader لا يستطيع الإضافة أو التعديل أو الحذف.
- Operator لا يستطيع الحذف.
- لا أحد يستطيع تعديل أو حذف ملف original.
