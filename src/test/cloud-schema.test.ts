// Read-only integration checks: no accounts, organizations, or sample rows are created.
// Run explicitly with ECU_CLOUD_SCHEMA_TEST=1; normal local app tests stay offline.
import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";

const tables = ["organizations", "profiles", "organization_members", "ecu_types", "software", "software_files", "reference_files", "processing_profiles", "processing_logs", "audit_log", "saved_comparisons"];
const dataTables = tables.slice(3);
interface Policy { table: string; cmd: string; qual: string | null; check: string | null; roles: string[] }
interface Catalog {
  tables: { name: string; rls: boolean; force: boolean; count: number }[];
  policies: Policy[];
  keys: { table: string; type: string; definition: string }[];
  functions: { name: string; definer: boolean; config: string[]; anon: boolean; public_execute: boolean }[];
  triggers: { table: string; name: string; definition: string }[];
  bucket: { public: boolean; file_size_limit: number; allowed_mime_types: string[] };
  roles: string[];
  anon_grants: number;
}
const query = `SELECT jsonb_build_object(
 'tables',(SELECT jsonb_agg(jsonb_build_object('name',c.relname,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'count',(xpath('/row/c/text()',query_to_xml(format('SELECT count(*) AS c FROM public.%I',c.relname),false,true,'')))[1]::text::integer)) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'),
 'policies',(SELECT jsonb_agg(jsonb_build_object('table',tablename,'cmd',cmd,'qual',qual,'check',with_check,'roles',roles)) FROM pg_policies WHERE schemaname='public' OR schemaname='storage'),
 'keys',(SELECT jsonb_agg(jsonb_build_object('table',c.relname,'type',k.contype,'definition',pg_get_constraintdef(k.oid))) FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND k.contype IN ('p','f','u')),
 'functions',(SELECT jsonb_agg(jsonb_build_object('name',p.proname,'definer',p.prosecdef,'config',p.proconfig,'anon',has_function_privilege('anon',p.oid,'EXECUTE'),'public_execute',EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'))) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('is_org_member','has_org_role')),
 'triggers',(SELECT jsonb_agg(jsonb_build_object('table',c.relname,'name',t.tgname,'definition',pg_get_triggerdef(t.oid))) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal),
 'bucket',(SELECT jsonb_build_object('public',public,'file_size_limit',file_size_limit,'allowed_mime_types',allowed_mime_types) FROM storage.buckets WHERE id='ecu-bin'),
 'roles',(SELECT jsonb_agg(e.enumlabel ORDER BY e.enumsortorder) FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname='app_role'),
 'anon_grants',(SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema='public' AND grantee IN ('anon','PUBLIC'))
 ) AS catalog`;

describe.skipIf(process.env['ECU_CLOUD_SCHEMA_TEST'] !== "1")("approved Cloud database foundation", () => {
  let catalog: Catalog;
  beforeAll(() => {
    const result = JSON.parse(execFileSync("lovable", ["supabase", "query", query, "--json"], { encoding: "utf8", timeout: 60000 }));
    // CLI wraps the query result in a rows array.
    if (!Array.isArray(result.rows) || !result.rows[0]?.catalog) throw new Error("Cloud catalog query returned no catalog");
    catalog = result.rows[0].catalog;
  }, 65000);
  it("creates exactly the 11 approved tables", () => expect(catalog.tables.map(t => t.name).sort()).toEqual([...tables].sort()));
  it.each(tables)("enables and forces RLS on %s", name => expect(catalog.tables.find(t => t.name === name)).toMatchObject({ rls: true, force: true }));
  it.each(tables)("does not seed %s", name => expect(catalog.tables.find(t => t.name === name)?.count).toBe(0));
  it("creates admin/operator/reader roles", () => expect(catalog.roles).toEqual(["admin", "operator", "reader"]));
  it("grants no anonymous or public table access", () => expect(catalog.anon_grants).toBe(0));
  it.each(dataTables)("uses a composite tenant primary key on %s", table => expect(catalog.keys.find(k => k.table === table && k.type === "p")?.definition).toBe("PRIMARY KEY (org_id, id)"));
  it.each(["software", "software_files", "reference_files", "processing_profiles"])("includes org_id in relationship keys on %s", table => expect(catalog.keys.filter(k => k.table === table && k.type === "f").some(k => /FOREIGN KEY \(org_id, /.test(k.definition))).toBe(true));
  it.each(["is_org_member", "has_org_role"])("hardens helper %s", name => expect(catalog.functions.find(f => f.name === name)).toMatchObject({ definer: true, config: ['search_path=""'], anon: false, public_execute: false }));
  it.each(dataTables)("limits writes on %s to admin/operator", table => {
    const insert = catalog.policies.find(p => p.table === table && p.cmd === "INSERT");
    const update = catalog.policies.find(p => p.table === table && p.cmd === "UPDATE");
    expect(insert?.check).toContain("has_org_role");
    expect(insert?.check).toContain("'admin'"); expect(insert?.check).toContain("'operator'");
    expect(insert?.check).not.toContain("'reader'");
    if (table === "audit_log") expect(update).toBeUndefined();
    else {
      expect(update?.qual).toContain("has_org_role");
      expect(update?.qual).toBe(update?.check);
    }
  });
  it.each(["organizations", "organization_members"])("has only member read policy on %s", table => expect(catalog.policies.filter(p => p.table === table).map(p => p.cmd)).toEqual(["SELECT"]));
  it.each(["software", "software_files", "reference_files", "processing_logs"])("denies client DELETE policy on %s", table => expect(catalog.policies.filter(p => p.table === table && ["DELETE", "ALL"].includes(p.cmd))).toEqual([]));
  it.each(["ecu_types", "processing_profiles", "saved_comparisons"])("allows only admin deletion on %s", table => {
    const policy = catalog.policies.find(p => p.table === table && p.cmd === "DELETE");
    expect(policy?.qual).toContain("'admin'"); expect(policy?.qual).not.toContain("'operator'");
  });
  it("keeps audit select/insert only", () => expect(catalog.policies.filter(p => p.table === "audit_log").map(p => p.cmd).sort()).toEqual(["INSERT", "SELECT"]));
  it("keeps profiles scoped to self with no insert/delete", () => {
    const policies = catalog.policies.filter(p => p.table === "profiles");
    expect(policies.map(p => p.cmd).sort()).toEqual(["SELECT", "UPDATE"]);
    for (const p of policies) expect(p.qual).toContain("user_id =");
    expect(policies.find(p => p.cmd === "UPDATE")?.check).toContain("auth.uid()");
  });
  it.each(["organization_members", ...dataTables])("prevents org_id changes on %s", table => expect(catalog.triggers.some(t => t.table === table && t.name === "immutable_org_id")).toBe(true));
  it("sets member creator", () => expect(catalog.triggers.some(t => t.table === "organization_members" && t.name === "member_creator")).toBe(true));
  it("protects original files against updates and deletion", () => expect(catalog.triggers.find(t => t.table === "software_files" && t.name === "original_immutable")?.definition).toContain("BEFORE DELETE OR UPDATE"));
  it("protects audit records against mutation and truncate", () => expect(catalog.triggers.filter(t => t.table === "audit_log").map(t => t.name)).toEqual(expect.arrayContaining(["audit_no_mutation", "audit_no_truncate", "audit_actor"])));
  it("creates a private 16 MB binary-only bucket", () => expect(catalog.bucket).toEqual({ public: false, file_size_limit: 16777216, allowed_mime_types: ["application/octet-stream"] }));
  it("limits bucket policies to member read and writer upload", () => {
    const policies = catalog.policies.filter(p => p.table === "objects");
    expect(policies.map(p => p.cmd).sort()).toEqual(["INSERT", "SELECT"]);
    expect(policies.find(p => p.cmd === "SELECT")?.qual).toContain("is_org_member");
    expect(policies.find(p => p.cmd === "INSERT")?.check).toContain("has_org_role");
    expect(policies.every(p => p.roles.length === 1 && p.roles[0] === "authenticated")).toBe(true);
  });
});