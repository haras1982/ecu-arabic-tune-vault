CREATE TYPE public.app_role AS ENUM ('admin', 'operator', 'reader');

CREATE TABLE public.organizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text NOT NULL UNIQUE, name text NOT NULL,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')), created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.organizations TO authenticated;
GRANT ALL ON public.organizations TO service_role;
REVOKE ALL ON public.organizations FROM anon;
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations FORCE ROW LEVEL SECURITY;

CREATE TABLE public.profiles (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE, display_name text NOT NULL DEFAULT ''
);
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
REVOKE ALL ON public.profiles FROM anon;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY profiles_select_self ON public.profiles FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY profiles_update_self ON public.profiles FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));

CREATE TABLE public.organization_members (
 org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
 user_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
 role public.app_role NOT NULL, status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
 created_by uuid DEFAULT auth.uid(), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (org_id,user_id)
);
GRANT SELECT ON public.organization_members TO authenticated;
GRANT ALL ON public.organization_members TO service_role;
REVOKE ALL ON public.organization_members FROM anon;
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_members FORCE ROW LEVEL SECURITY;
CREATE INDEX organization_members_user_idx ON public.organization_members(user_id,org_id);

CREATE FUNCTION public.is_org_member(_org_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT 1 FROM public.organization_members m JOIN public.organizations o ON o.id=m.org_id WHERE m.org_id=_org_id AND m.user_id=(SELECT auth.uid()) AND m.status='active' AND o.status='active');
$$;
CREATE FUNCTION public.has_org_role(_org_id uuid, _roles public.app_role[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT 1 FROM public.organization_members m JOIN public.organizations o ON o.id=m.org_id WHERE m.org_id=_org_id AND m.user_id=(SELECT auth.uid()) AND m.status='active' AND o.status='active' AND m.role=ANY(_roles));
$$;
REVOKE ALL ON FUNCTION public.is_org_member(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_org_role(uuid,public.app_role[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_org_member(uuid), public.has_org_role(uuid,public.app_role[]) TO authenticated, service_role;
CREATE POLICY organizations_select_members ON public.organizations FOR SELECT TO authenticated USING (public.is_org_member(id));
CREATE POLICY organization_members_select_members ON public.organization_members FOR SELECT TO authenticated USING (public.is_org_member(org_id));

CREATE TABLE public.ecu_types (
 org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT, id uuid NOT NULL DEFAULT gen_random_uuid(),
 code text NOT NULL, manufacturer text NOT NULL, mcu text NOT NULL, expected_size_bytes bigint NOT NULL CHECK (expected_size_bytes>0), notes text NOT NULL DEFAULT '',
 PRIMARY KEY(org_id,id), UNIQUE(org_id,code)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ecu_types TO authenticated;
GRANT ALL ON public.ecu_types TO service_role;
REVOKE ALL ON public.ecu_types FROM anon;
ALTER TABLE public.ecu_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ecu_types FORCE ROW LEVEL SECURITY;

CREATE TABLE public.software (
 org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT, id uuid NOT NULL DEFAULT gen_random_uuid(),
 software_number text NOT NULL, ecu_type_id uuid NOT NULL, notes text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(),
 hardware_ids text[] NOT NULL DEFAULT '{}', calibration_ids text[] NOT NULL DEFAULT '{}', comparison jsonb, sample boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','deleting')),
 PRIMARY KEY(org_id,id), UNIQUE(org_id,software_number,ecu_type_id), FOREIGN KEY(org_id,ecu_type_id) REFERENCES public.ecu_types(org_id,id) ON DELETE RESTRICT
);
GRANT SELECT, INSERT, UPDATE ON public.software TO authenticated;
GRANT ALL ON public.software TO service_role;
REVOKE ALL ON public.software FROM anon;
ALTER TABLE public.software ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.software FORCE ROW LEVEL SECURITY;
CREATE INDEX software_ecu_type_idx ON public.software(org_id,ecu_type_id);

CREATE TABLE public.software_files (
 org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT, id uuid NOT NULL DEFAULT gen_random_uuid(), software_id uuid NOT NULL,
 role text NOT NULL CHECK (role IN ('original','modified')), file_name text NOT NULL, size_bytes bigint NOT NULL CHECK(size_bytes>0),
 sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-fA-F]{64}$'), uploaded_at timestamptz NOT NULL DEFAULT now(), tag text NOT NULL DEFAULT '', storage_path text NOT NULL,
 PRIMARY KEY(org_id,id), UNIQUE(org_id,software_id,role), FOREIGN KEY(org_id,software_id) REFERENCES public.software(org_id,id) ON DELETE RESTRICT,
 CHECK(storage_path LIKE org_id::text || '/' || software_id::text || '/%' AND length(storage_path)>length(org_id::text || '/' || software_id::text || '/'))
);
GRANT SELECT, INSERT, UPDATE ON public.software_files TO authenticated;
GRANT ALL ON public.software_files TO service_role;
REVOKE ALL ON public.software_files FROM anon;
ALTER TABLE public.software_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.software_files FORCE ROW LEVEL SECURITY;

CREATE TABLE public.reference_files (
 org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT, id uuid NOT NULL DEFAULT gen_random_uuid(), software_id uuid NOT NULL,
 file_name text NOT NULL, size_bytes bigint NOT NULL CHECK(size_bytes>0), sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-fA-F]{64}$'),
 status text NOT NULL DEFAULT 'unknown' CHECK(status IN ('original_verified','modified_verified','reference','similar','unknown')),
 source text NOT NULL DEFAULT '', notes text NOT NULL DEFAULT '', version integer NOT NULL DEFAULT 1 CHECK(version>0), identifiers jsonb NOT NULL DEFAULT '[]',
 added_at timestamptz NOT NULL DEFAULT now(), storage_path text NOT NULL,
 PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,software_id) REFERENCES public.software(org_id,id) ON DELETE RESTRICT,
 CHECK(storage_path LIKE org_id::text || '/' || software_id::text || '/%' AND length(storage_path)>length(org_id::text || '/' || software_id::text || '/'))
);
GRANT SELECT, INSERT, UPDATE ON public.reference_files TO authenticated;
GRANT ALL ON public.reference_files TO service_role;
REVOKE ALL ON public.reference_files FROM anon;
ALTER TABLE public.reference_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reference_files FORCE ROW LEVEL SECURITY;
CREATE INDEX reference_files_software_idx ON public.reference_files(org_id,software_id);

CREATE TABLE public.processing_profiles (
 org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT, id uuid NOT NULL DEFAULT gen_random_uuid(), name text NOT NULL, ecu_type_id uuid NOT NULL,
 software_numbers text[] NOT NULL DEFAULT '{}', calibration_regions jsonb NOT NULL DEFAULT '[]', identity_regions jsonb NOT NULL DEFAULT '[]',
 checksum_rules jsonb NOT NULL DEFAULT '[]', identity_fields jsonb NOT NULL DEFAULT '[]', source text NOT NULL DEFAULT '', notes text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,ecu_type_id) REFERENCES public.ecu_types(org_id,id) ON DELETE RESTRICT
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.processing_profiles TO authenticated;
GRANT ALL ON public.processing_profiles TO service_role;
REVOKE ALL ON public.processing_profiles FROM anon;
ALTER TABLE public.processing_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.processing_profiles FORCE ROW LEVEL SECURITY;
CREATE INDEX processing_profiles_ecu_type_idx ON public.processing_profiles(org_id,ecu_type_id);

CREATE TABLE public.processing_logs (
 org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT, id uuid NOT NULL DEFAULT gen_random_uuid(),
 file_name text NOT NULL, size_bytes bigint NOT NULL CHECK(size_bytes>0), software_number text, ecu_code text, result text NOT NULL, reason text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(), output_file_name text, output_storage_path text, audit jsonb, sample boolean NOT NULL DEFAULT false,
 PRIMARY KEY(org_id,id), CHECK(output_storage_path IS NULL OR output_storage_path LIKE org_id::text || '/%')
);
GRANT SELECT, INSERT, UPDATE ON public.processing_logs TO authenticated;
GRANT ALL ON public.processing_logs TO service_role;
REVOKE ALL ON public.processing_logs FROM anon;
ALTER TABLE public.processing_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.processing_logs FORCE ROW LEVEL SECURITY;

CREATE TABLE public.audit_log (
 org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT, id uuid NOT NULL DEFAULT gen_random_uuid(), action text NOT NULL,
 at timestamptz NOT NULL DEFAULT now(), actor_id uuid NOT NULL DEFAULT auth.uid(), summary text NOT NULL DEFAULT '', file_names text[] NOT NULL DEFAULT '{}',
 sha256 text CHECK(sha256 IS NULL OR sha256 ~ '^[0-9a-fA-F]{64}$'), outcome text NOT NULL,
 PRIMARY KEY(org_id,id)
);
GRANT SELECT, INSERT ON public.audit_log TO authenticated;
GRANT SELECT, INSERT ON public.audit_log TO service_role;
REVOKE ALL ON public.audit_log FROM anon;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log FORCE ROW LEVEL SECURITY;

CREATE TABLE public.saved_comparisons (
 org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT, id uuid NOT NULL DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now(),
 note text NOT NULL DEFAULT '', files jsonb NOT NULL DEFAULT '[]', matrix jsonb NOT NULL DEFAULT '[]', region_count integer NOT NULL DEFAULT 0 CHECK(region_count>=0),
 classified jsonb NOT NULL DEFAULT '[]', regions jsonb NOT NULL DEFAULT '[]', all_same_size boolean NOT NULL DEFAULT false,
 union_bytes bigint NOT NULL DEFAULT 0 CHECK(union_bytes>=0), union_percent numeric NOT NULL DEFAULT 0 CHECK(union_percent>=0 AND union_percent<=100), PRIMARY KEY(org_id,id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.saved_comparisons TO authenticated;
GRANT ALL ON public.saved_comparisons TO service_role;
REVOKE ALL ON public.saved_comparisons FROM anon;
ALTER TABLE public.saved_comparisons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_comparisons FORCE ROW LEVEL SECURITY;

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['ecu_types','software','software_files','reference_files','processing_profiles','processing_logs','saved_comparisons'] LOOP
  EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_org_member(org_id))', t||'_select_members',t);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.has_org_role(org_id, ARRAY[''admin'',''operator'']::public.app_role[]))',t||'_insert_writers',t);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.has_org_role(org_id, ARRAY[''admin'',''operator'']::public.app_role[])) WITH CHECK (public.has_org_role(org_id, ARRAY[''admin'',''operator'']::public.app_role[]))',t||'_update_writers',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['ecu_types','processing_profiles','saved_comparisons'] LOOP
  EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.has_org_role(org_id, ARRAY[''admin'']::public.app_role[]))',t||'_delete_admin',t);
 END LOOP;
END $$;
CREATE POLICY audit_log_select_members ON public.audit_log FOR SELECT TO authenticated USING(public.is_org_member(org_id));
CREATE POLICY audit_log_insert_writers ON public.audit_log FOR INSERT TO authenticated WITH CHECK(public.has_org_role(org_id,ARRAY['admin','operator']::public.app_role[]) AND actor_id=(SELECT auth.uid()));

CREATE FUNCTION public.prevent_org_id_change() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$ BEGIN
 IF NEW.org_id IS DISTINCT FROM OLD.org_id THEN RAISE EXCEPTION 'org_id is immutable' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
CREATE FUNCTION public.set_member_creator() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$ BEGIN
 IF TG_OP='INSERT' THEN NEW.created_by:=auth.uid();
 ELSIF NEW.created_by IS DISTINCT FROM OLD.created_by THEN RAISE EXCEPTION 'created_by is immutable' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
CREATE FUNCTION public.protect_original_file() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD.role='original' OR NEW.role='original' THEN RAISE EXCEPTION 'Original file records cannot be updated' USING ERRCODE='23514'; END IF; RETURN NEW;
 END IF;
 IF OLD.role='original' AND NOT EXISTS(SELECT 1 FROM public.software s WHERE s.org_id=OLD.org_id AND s.id=OLD.software_id AND s.status='deleting') THEN
  RAISE EXCEPTION 'Original files may be deleted only during complete software deletion' USING ERRCODE='23514';
 END IF; RETURN OLD;
END $$;
CREATE FUNCTION public.audit_append_only() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$ BEGIN
 RAISE EXCEPTION 'Audit log is append-only' USING ERRCODE='23514';
END $$;
CREATE FUNCTION public.set_audit_actor() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$ BEGIN
 NEW.actor_id:=auth.uid(); RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.prevent_org_id_change(),public.set_member_creator(),public.protect_original_file(),public.audit_append_only(),public.set_audit_actor() FROM PUBLIC,anon,authenticated;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['organization_members','ecu_types','software','software_files','reference_files','processing_profiles','processing_logs','audit_log','saved_comparisons'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_org_id BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_change()',t);
 END LOOP;
END $$;
CREATE TRIGGER member_creator BEFORE INSERT OR UPDATE ON public.organization_members FOR EACH ROW EXECUTE FUNCTION public.set_member_creator();
CREATE TRIGGER original_immutable BEFORE UPDATE OR DELETE ON public.software_files FOR EACH ROW EXECUTE FUNCTION public.protect_original_file();
CREATE TRIGGER audit_no_mutation BEFORE UPDATE OR DELETE ON public.audit_log FOR EACH ROW EXECUTE FUNCTION public.audit_append_only();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON public.audit_log FOR EACH STATEMENT EXECUTE FUNCTION public.audit_append_only();
CREATE TRIGGER audit_actor BEFORE INSERT ON public.audit_log FOR EACH ROW EXECUTE FUNCTION public.set_audit_actor();

CREATE POLICY ecu_bin_select_members ON storage.objects FOR SELECT TO authenticated USING(
 bucket_id='ecu-bin' AND CASE WHEN (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN public.is_org_member(((storage.foldername(name))[1])::uuid) ELSE false END
);
CREATE POLICY ecu_bin_insert_writers ON storage.objects FOR INSERT TO authenticated WITH CHECK(
 bucket_id='ecu-bin' AND CASE WHEN (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
 AND (storage.foldername(name))[2] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
 THEN public.has_org_role(((storage.foldername(name))[1])::uuid,ARRAY['admin','operator']::public.app_role[])
 AND EXISTS(SELECT 1 FROM public.software s WHERE s.org_id=((storage.foldername(name))[1])::uuid AND s.id=((storage.foldername(name))[2])::uuid AND s.status='active') ELSE false END
);