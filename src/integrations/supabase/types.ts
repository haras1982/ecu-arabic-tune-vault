export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      audit_log: {
        Row: {
          action: string
          actor_id: string
          at: string
          file_names: string[]
          id: string
          org_id: string
          outcome: string
          sha256: string | null
          summary: string
        }
        Insert: {
          action: string
          actor_id?: string
          at?: string
          file_names?: string[]
          id?: string
          org_id: string
          outcome: string
          sha256?: string | null
          summary?: string
        }
        Update: {
          action?: string
          actor_id?: string
          at?: string
          file_names?: string[]
          id?: string
          org_id?: string
          outcome?: string
          sha256?: string | null
          summary?: string
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      ecu_types: {
        Row: {
          code: string
          expected_size_bytes: number
          id: string
          manufacturer: string
          mcu: string
          notes: string
          org_id: string
        }
        Insert: {
          code: string
          expected_size_bytes: number
          id?: string
          manufacturer: string
          mcu: string
          notes?: string
          org_id: string
        }
        Update: {
          code?: string
          expected_size_bytes?: number
          id?: string
          manufacturer?: string
          mcu?: string
          notes?: string
          org_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ecu_types_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_members: {
        Row: {
          created_at: string
          created_by: string | null
          org_id: string
          role: Database["public"]["Enums"]["app_role"]
          status: string
          user_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          org_id: string
          role: Database["public"]["Enums"]["app_role"]
          status?: string
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          org_id?: string
          role?: Database["public"]["Enums"]["app_role"]
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_members_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "organization_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["user_id"]
          },
        ]
      }
      organizations: {
        Row: {
          created_at: string
          id: string
          name: string
          slug: string
          status: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          slug: string
          status?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          slug?: string
          status?: string
        }
        Relationships: []
      }
      processing_logs: {
        Row: {
          audit: Json | null
          created_at: string
          ecu_code: string | null
          file_name: string
          id: string
          org_id: string
          output_file_name: string | null
          output_storage_path: string | null
          reason: string
          result: string
          sample: boolean
          size_bytes: number
          software_number: string | null
        }
        Insert: {
          audit?: Json | null
          created_at?: string
          ecu_code?: string | null
          file_name: string
          id?: string
          org_id: string
          output_file_name?: string | null
          output_storage_path?: string | null
          reason?: string
          result: string
          sample?: boolean
          size_bytes: number
          software_number?: string | null
        }
        Update: {
          audit?: Json | null
          created_at?: string
          ecu_code?: string | null
          file_name?: string
          id?: string
          org_id?: string
          output_file_name?: string | null
          output_storage_path?: string | null
          reason?: string
          result?: string
          sample?: boolean
          size_bytes?: number
          software_number?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "processing_logs_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      processing_profiles: {
        Row: {
          calibration_regions: Json
          checksum_rules: Json
          created_at: string
          ecu_type_id: string
          id: string
          identity_fields: Json
          identity_regions: Json
          name: string
          notes: string
          org_id: string
          software_numbers: string[]
          source: string
          updated_at: string
        }
        Insert: {
          calibration_regions?: Json
          checksum_rules?: Json
          created_at?: string
          ecu_type_id: string
          id?: string
          identity_fields?: Json
          identity_regions?: Json
          name: string
          notes?: string
          org_id: string
          software_numbers?: string[]
          source?: string
          updated_at?: string
        }
        Update: {
          calibration_regions?: Json
          checksum_rules?: Json
          created_at?: string
          ecu_type_id?: string
          id?: string
          identity_fields?: Json
          identity_regions?: Json
          name?: string
          notes?: string
          org_id?: string
          software_numbers?: string[]
          source?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "processing_profiles_org_id_ecu_type_id_fkey"
            columns: ["org_id", "ecu_type_id"]
            isOneToOne: false
            referencedRelation: "ecu_types"
            referencedColumns: ["org_id", "id"]
          },
          {
            foreignKeyName: "processing_profiles_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          display_name: string
          user_id: string
        }
        Insert: {
          display_name?: string
          user_id: string
        }
        Update: {
          display_name?: string
          user_id?: string
        }
        Relationships: []
      }
      reference_files: {
        Row: {
          added_at: string
          file_name: string
          id: string
          identifiers: Json
          notes: string
          org_id: string
          sha256: string
          size_bytes: number
          software_id: string
          source: string
          status: string
          storage_path: string
          version: number
        }
        Insert: {
          added_at?: string
          file_name: string
          id?: string
          identifiers?: Json
          notes?: string
          org_id: string
          sha256: string
          size_bytes: number
          software_id: string
          source?: string
          status?: string
          storage_path: string
          version?: number
        }
        Update: {
          added_at?: string
          file_name?: string
          id?: string
          identifiers?: Json
          notes?: string
          org_id?: string
          sha256?: string
          size_bytes?: number
          software_id?: string
          source?: string
          status?: string
          storage_path?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "reference_files_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reference_files_org_id_software_id_fkey"
            columns: ["org_id", "software_id"]
            isOneToOne: false
            referencedRelation: "software"
            referencedColumns: ["org_id", "id"]
          },
        ]
      }
      saved_comparisons: {
        Row: {
          all_same_size: boolean
          classified: Json
          created_at: string
          files: Json
          id: string
          matrix: Json
          note: string
          org_id: string
          region_count: number
          regions: Json
          union_bytes: number
          union_percent: number
        }
        Insert: {
          all_same_size?: boolean
          classified?: Json
          created_at?: string
          files?: Json
          id?: string
          matrix?: Json
          note?: string
          org_id: string
          region_count?: number
          regions?: Json
          union_bytes?: number
          union_percent?: number
        }
        Update: {
          all_same_size?: boolean
          classified?: Json
          created_at?: string
          files?: Json
          id?: string
          matrix?: Json
          note?: string
          org_id?: string
          region_count?: number
          regions?: Json
          union_bytes?: number
          union_percent?: number
        }
        Relationships: [
          {
            foreignKeyName: "saved_comparisons_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      software: {
        Row: {
          calibration_ids: string[]
          comparison: Json | null
          created_at: string
          ecu_type_id: string
          hardware_ids: string[]
          id: string
          notes: string
          org_id: string
          sample: boolean
          software_number: string
          status: string
        }
        Insert: {
          calibration_ids?: string[]
          comparison?: Json | null
          created_at?: string
          ecu_type_id: string
          hardware_ids?: string[]
          id?: string
          notes?: string
          org_id: string
          sample?: boolean
          software_number: string
          status?: string
        }
        Update: {
          calibration_ids?: string[]
          comparison?: Json | null
          created_at?: string
          ecu_type_id?: string
          hardware_ids?: string[]
          id?: string
          notes?: string
          org_id?: string
          sample?: boolean
          software_number?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "software_org_id_ecu_type_id_fkey"
            columns: ["org_id", "ecu_type_id"]
            isOneToOne: false
            referencedRelation: "ecu_types"
            referencedColumns: ["org_id", "id"]
          },
          {
            foreignKeyName: "software_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      software_files: {
        Row: {
          file_name: string
          id: string
          org_id: string
          role: string
          sha256: string
          size_bytes: number
          software_id: string
          storage_path: string
          tag: string
          uploaded_at: string
        }
        Insert: {
          file_name: string
          id?: string
          org_id: string
          role: string
          sha256: string
          size_bytes: number
          software_id: string
          storage_path: string
          tag?: string
          uploaded_at?: string
        }
        Update: {
          file_name?: string
          id?: string
          org_id?: string
          role?: string
          sha256?: string
          size_bytes?: number
          software_id?: string
          storage_path?: string
          tag?: string
          uploaded_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "software_files_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "software_files_org_id_software_id_fkey"
            columns: ["org_id", "software_id"]
            isOneToOne: false
            referencedRelation: "software"
            referencedColumns: ["org_id", "id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      has_org_role: {
        Args: {
          _org_id: string
          _roles: Database["public"]["Enums"]["app_role"][]
        }
        Returns: boolean
      }
      is_org_member: { Args: { _org_id: string }; Returns: boolean }
    }
    Enums: {
      app_role: "admin" | "operator" | "reader"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "operator", "reader"],
    },
  },
} as const
