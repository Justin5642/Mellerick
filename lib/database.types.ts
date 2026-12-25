// GENERATED FILE — do not edit by hand.
// Regenerate: npm run gen:types            (linked project)
//             npm run gen:types -- --local (running `supabase start` stack)
//
// The Postgres schema as TypeScript. Its value is not documentation — it is that
// a column name typed wrong stops compiling instead of failing at runtime, which
// is how jobs.ready_to_invoice reached production referenced by nine call sites
// and existing in no database.
//
// tests/unit/database-types-freshness.test.ts fails the build when a migration
// adds something this file has not caught up with, so a stale copy cannot sit
// here looking authoritative.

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
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      api_rate_limits: {
        Row: {
          bucket: string
          request_count: number
          user_id: string
          window_start: string
        }
        Insert: {
          bucket: string
          request_count?: number
          user_id: string
          window_start?: string
        }
        Update: {
          bucket?: string
          request_count?: number
          user_id?: string
          window_start?: string
        }
        Relationships: []
      }
      auto_clock_status: {
        Row: {
          app_version: string | null
          approximate: boolean
          background_off: boolean
          platform: string | null
          reason: string | null
          site_count: number
          staff_id: string
          tracking: boolean
          updated_at: string
        }
        Insert: {
          app_version?: string | null
          approximate?: boolean
          background_off?: boolean
          platform?: string | null
          reason?: string | null
          site_count?: number
          staff_id: string
          tracking?: boolean
          updated_at?: string
        }
        Update: {
          app_version?: string | null
          approximate?: boolean
          background_off?: boolean
          platform?: string | null
          reason?: string | null
          site_count?: number
          staff_id?: string
          tracking?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "auto_clock_status_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      backflow_devices: {
        Row: {
          address_line1: string | null
          suburb: string | null
          postcode: string | null
          due_reminder_sent_for: string | null
          created_at: string | null
          created_by: string | null
          customer_id: string | null
          device_type: string
          fire_service_meter_number: string | null
          id: string
          is_active: boolean
          location_description: string | null
          make: string | null
          model: string | null
          notes: string | null
          protection_type: string | null
          serial_number: string | null
          site_id: string | null
          size_mm: number | null
          test_frequency_months: number
          updated_at: string | null
          water_authority: string
          water_authority_property_number: string | null
          water_meter_number: string | null
        }
        Insert: {
          address_line1?: string | null
          suburb?: string | null
          postcode?: string | null
          due_reminder_sent_for?: string | null
          created_at?: string | null
          created_by?: string | null
          customer_id: string | null
          device_type: string
          fire_service_meter_number?: string | null
          id?: string
          is_active?: boolean
          location_description?: string | null
          make?: string | null
          model?: string | null
          notes?: string | null
          protection_type?: string | null
          serial_number?: string | null
          site_id?: string | null
          size_mm?: number | null
          test_frequency_months?: number
          updated_at?: string | null
          water_authority: string
          water_authority_property_number?: string | null
          water_meter_number?: string | null
        }
        Update: {
          address_line1?: string | null
          suburb?: string | null
          postcode?: string | null
          due_reminder_sent_for?: string | null
          created_at?: string | null
          created_by?: string | null
          customer_id?: string | null
          device_type?: string
          fire_service_meter_number?: string | null
          id?: string
          is_active?: boolean
          location_description?: string | null
          make?: string | null
          model?: string | null
          notes?: string | null
          protection_type?: string | null
          serial_number?: string | null
          site_id?: string | null
          size_mm?: number | null
          test_frequency_months?: number
          updated_at?: string | null
          water_authority?: string
          water_authority_property_number?: string | null
          water_meter_number?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "backflow_devices_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "backflow_devices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "backflow_devices_site_id_fkey"
            columns: ["site_id"]
            isOneToOne: false
            referencedRelation: "sites"
            referencedColumns: ["id"]
          },
        ]
      }
      backflow_tests: {
        Row: {
          report_photo_path: string | null
          contact_name: string | null
          contact_phone: string | null
          contact_email: string | null
          certificate_storage_path: string | null
          complies_with_as_nzs_3500_1: boolean | null
          created_at: string | null
          device_id: string
          id: string
          isolating_valves_padlocked: boolean | null
          job_id: string | null
          mains_pressure_kpa: number | null
          permission_to_turn_off_water: boolean | null
          reason_for_failure: string | null
          remarks: string | null
          repair_scheduled_date: string | null
          result: string
          signature_storage_path: string | null
          strainer_cleaned: boolean | null
          strainer_installed: boolean | null
          submitted_to_email: string | null
          submitted_to_water_authority_at: string | null
          sync_recent: boolean
          test_date: string
          test_kit_calibration_date: string | null
          test_kit_serial_number: string | null
          test_results: Json
          test_type: string
          tested_by: string | null
          tester_licence_number: string | null
          tester_name: string
          tester_phone: string | null
        }
        Insert: {
          report_photo_path?: string | null
          contact_name?: string | null
          contact_phone?: string | null
          contact_email?: string | null
          certificate_storage_path?: string | null
          complies_with_as_nzs_3500_1?: boolean | null
          created_at?: string | null
          device_id: string
          id?: string
          isolating_valves_padlocked?: boolean | null
          job_id?: string | null
          mains_pressure_kpa?: number | null
          permission_to_turn_off_water?: boolean | null
          reason_for_failure?: string | null
          remarks?: string | null
          repair_scheduled_date?: string | null
          result: string
          signature_storage_path?: string | null
          strainer_cleaned?: boolean | null
          strainer_installed?: boolean | null
          submitted_to_email?: string | null
          submitted_to_water_authority_at?: string | null
          sync_recent?: boolean
          test_date?: string
          test_kit_calibration_date?: string | null
          test_kit_serial_number?: string | null
          test_results?: Json
          test_type: string
          tested_by?: string | null
          tester_licence_number?: string | null
          tester_name: string
          tester_phone?: string | null
        }
        Update: {
          report_photo_path?: string | null
          contact_name?: string | null
          contact_phone?: string | null
          contact_email?: string | null
          certificate_storage_path?: string | null
          complies_with_as_nzs_3500_1?: boolean | null
          created_at?: string | null
          device_id?: string
          id?: string
          isolating_valves_padlocked?: boolean | null
          job_id?: string | null
          mains_pressure_kpa?: number | null
          permission_to_turn_off_water?: boolean | null
          reason_for_failure?: string | null
          remarks?: string | null
          repair_scheduled_date?: string | null
          result?: string
          signature_storage_path?: string | null
          strainer_cleaned?: boolean | null
          strainer_installed?: boolean | null
          submitted_to_email?: string | null
          submitted_to_water_authority_at?: string | null
          sync_recent?: boolean
          test_date?: string
          test_kit_calibration_date?: string | null
          test_kit_serial_number?: string | null
          test_results?: Json
          test_type?: string
          tested_by?: string | null
          tester_licence_number?: string | null
          tester_name?: string
          tester_phone?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "backflow_tests_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "backflow_devices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "backflow_tests_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "backflow_tests_tested_by_fkey"
            columns: ["tested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      billing_rate_config: {
        Row: {
          apprentice_margin_pct: number
          auto_labour_lines: boolean
          call_out_fee: number
          cartage_margin_pct: number
          double_time_multiplier: number
          id: boolean
          min_margin_pct: number
          qualified_base_rate: number
          time_and_half_multiplier: number
          updated_at: string | null
          updated_by: string | null
        }
        Insert: {
          apprentice_margin_pct?: number
          auto_labour_lines?: boolean
          call_out_fee?: number
          cartage_margin_pct?: number
          double_time_multiplier?: number
          id?: boolean
          min_margin_pct?: number
          qualified_base_rate?: number
          time_and_half_multiplier?: number
          updated_at?: string | null
          updated_by?: string | null
        }
        Update: {
          apprentice_margin_pct?: number
          auto_labour_lines?: boolean
          call_out_fee?: number
          cartage_margin_pct?: number
          double_time_multiplier?: number
          id?: boolean
          min_margin_pct?: number
          qualified_base_rate?: number
          time_and_half_multiplier?: number
          updated_at?: string | null
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "billing_rate_config_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      cartage_load_costs: {
        Row: {
          docket_cost_ex_gst: number | null
          entered_at: string
          entered_by: string | null
          load_id: string
          margin_pct: number | null
        }
        Insert: {
          docket_cost_ex_gst?: number | null
          entered_at?: string
          entered_by?: string | null
          load_id: string
          margin_pct?: number | null
        }
        Update: {
          docket_cost_ex_gst?: number | null
          entered_at?: string
          entered_by?: string | null
          load_id?: string
          margin_pct?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "cartage_load_costs_entered_by_fkey"
            columns: ["entered_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cartage_load_costs_load_id_fkey"
            columns: ["load_id"]
            isOneToOne: false
            referencedRelation: "cartage_loads"
            referencedColumns: ["id"]
          },
        ]
      }
      cartage_loads: {
        Row: {
          billing: string
          cost_centre_id: string | null
          created_at: string
          created_by: string | null
          direction: string
          docket_number: string | null
          docket_photo_path: string | null
          equipment_id: string
          from_text: string | null
          id: string
          invoice_id: string | null
          job_id: string
          km: number | null
          load_date: string
          material: string | null
          place: string | null
          quantity: number | null
          signature_path: string | null
          signed_at: string | null
          signed_by: string | null
          signer_name: string | null
          status: string
          supplier_id: string | null
          to_text: string | null
          unit: string
          updated_at: string
          void_reason: string | null
        }
        Insert: {
          billing: string
          cost_centre_id?: string | null
          created_at?: string
          created_by?: string | null
          direction: string
          docket_number?: string | null
          docket_photo_path?: string | null
          equipment_id: string
          from_text?: string | null
          id?: string
          invoice_id?: string | null
          job_id: string
          km?: number | null
          load_date: string
          material?: string | null
          place?: string | null
          quantity?: number | null
          signature_path?: string | null
          signed_at?: string | null
          signed_by?: string | null
          signer_name?: string | null
          status?: string
          supplier_id?: string | null
          to_text?: string | null
          unit?: string
          updated_at?: string
          void_reason?: string | null
        }
        Update: {
          billing?: string
          cost_centre_id?: string | null
          created_at?: string
          created_by?: string | null
          direction?: string
          docket_number?: string | null
          docket_photo_path?: string | null
          equipment_id?: string
          from_text?: string | null
          id?: string
          invoice_id?: string | null
          job_id?: string
          km?: number | null
          load_date?: string
          material?: string | null
          place?: string | null
          quantity?: number | null
          signature_path?: string | null
          signed_at?: string | null
          signed_by?: string | null
          signer_name?: string | null
          status?: string
          supplier_id?: string | null
          to_text?: string | null
          unit?: string
          updated_at?: string
          void_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cartage_loads_cost_centre_id_fkey"
            columns: ["cost_centre_id"]
            isOneToOne: false
            referencedRelation: "cost_centres"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cartage_loads_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cartage_loads_equipment_id_fkey"
            columns: ["equipment_id"]
            isOneToOne: false
            referencedRelation: "equipment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cartage_loads_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cartage_loads_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cartage_loads_signed_by_fkey"
            columns: ["signed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cartage_loads_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      cost_center_templates: {
        Row: {
          code: string | null
          cost_centre_id: string | null
          created_at: string | null
          group_name: string
          id: string
          is_active: boolean
          name: string
          sort_order: number
        }
        Insert: {
          code?: string | null
          cost_centre_id?: string | null
          created_at?: string | null
          group_name: string
          id?: string
          is_active?: boolean
          name: string
          sort_order?: number
        }
        Update: {
          code?: string | null
          cost_centre_id?: string | null
          created_at?: string | null
          group_name?: string
          id?: string
          is_active?: boolean
          name?: string
          sort_order?: number
        }
        Relationships: []
      }
      cost_centres: {
        Row: {
          code: string | null
          created_at: string | null
          id: string
          is_active: boolean
          name: string
          sort_order: number
        }
        Insert: {
          code?: string | null
          created_at?: string | null
          id?: string
          is_active?: boolean
          name: string
          sort_order?: number
        }
        Update: {
          code?: string | null
          created_at?: string | null
          id?: string
          is_active?: boolean
          name?: string
          sort_order?: number
        }
        Relationships: []
      }
      cost_rate_snapshots: {
        Row: {
          detail: Json
          estimated: boolean
          id: string
          overhead_rate: number | null
          overhead_total: number
          productive_hours: number
          reason: string | null
          taken_at: string
          taken_by: string | null
        }
        Insert: {
          detail?: Json
          estimated?: boolean
          id?: string
          overhead_rate?: number | null
          overhead_total: number
          productive_hours: number
          reason?: string | null
          taken_at?: string
          taken_by?: string | null
        }
        Update: {
          detail?: Json
          estimated?: boolean
          id?: string
          overhead_rate?: number | null
          overhead_total?: number
          productive_hours?: number
          reason?: string | null
          taken_at?: string
          taken_by?: string | null
        }
        Relationships: []
      }
      cost_settings: {
        Row: {
          annual_leave_hours: number
          default_billable_ratio: number
          id: boolean
          leave_loading_rate: number
          lsl_accrual_rate: number
          margin_floor_pct: number
          payroll_tax_rate: number
          personal_leave_hours: number
          public_holiday_hours: number
          super_rate: number
          target_billable_ratio: number
          updated_at: string
          updated_by: string | null
          workers_comp_classes: Json
        }
        Insert: {
          annual_leave_hours?: number
          default_billable_ratio?: number
          id?: boolean
          leave_loading_rate?: number
          lsl_accrual_rate?: number
          margin_floor_pct?: number
          payroll_tax_rate?: number
          personal_leave_hours?: number
          public_holiday_hours?: number
          super_rate?: number
          target_billable_ratio?: number
          updated_at?: string
          updated_by?: string | null
          workers_comp_classes?: Json
        }
        Update: {
          annual_leave_hours?: number
          default_billable_ratio?: number
          id?: boolean
          leave_loading_rate?: number
          lsl_accrual_rate?: number
          margin_floor_pct?: number
          payroll_tax_rate?: number
          personal_leave_hours?: number
          public_holiday_hours?: number
          super_rate?: number
          target_billable_ratio?: number
          updated_at?: string
          updated_by?: string | null
          workers_comp_classes?: Json
        }
        Relationships: []
      }
      customers: {
        Row: {
          abn: string | null
          billing_address: string | null
          company: string | null
          created_at: string | null
          created_by: string | null
          email: string | null
          id: string
          is_active: boolean | null
          is_favorite: boolean
          mobile: string | null
          name: string
          needs_review: boolean | null
          notes: string | null
          phone: string | null
          simpro_customer_id: number | null
          sync_backflow: boolean
          updated_at: string | null
        }
        Insert: {
          abn?: string | null
          billing_address?: string | null
          company?: string | null
          created_at?: string | null
          created_by?: string | null
          email?: string | null
          id?: string
          is_active?: boolean | null
          is_favorite?: boolean
          mobile?: string | null
          name: string
          needs_review?: boolean | null
          notes?: string | null
          phone?: string | null
          simpro_customer_id?: number | null
          sync_backflow?: boolean
          updated_at?: string | null
        }
        Update: {
          abn?: string | null
          billing_address?: string | null
          company?: string | null
          created_at?: string | null
          created_by?: string | null
          email?: string | null
          id?: string
          is_active?: boolean | null
          is_favorite?: boolean
          mobile?: string | null
          name?: string
          needs_review?: boolean | null
          notes?: string | null
          phone?: string | null
          simpro_customer_id?: number | null
          sync_backflow?: boolean
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customers_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      device_tokens: {
        Row: {
          platform: string
          token: string
          updated_at: string
          user_id: string
        }
        Insert: {
          platform: string
          token: string
          updated_at?: string
          user_id: string
        }
        Update: {
          platform?: string
          token?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "device_tokens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      equipment: {
        Row: {
          day_rate: number
          assigned_to: string | null
          category: string
          cost_per_load: number
          created_at: string | null
          estimated_life_years: number
          fuel_cost_per_hour: number
          id: string
          insurance_annual: number
          is_active: boolean
          maintenance_annual: number
          name: string
          notes: string | null
          other_annual_costs: number
          purchase_cost: number
          purchase_date: string | null
          registration: string | null
          registration_annual: number
          target_hours_per_year: number
          updated_at: string | null
          updated_by: string | null
        }
        Insert: {
          day_rate?: number
          assigned_to?: string | null
          category?: string
          cost_per_load?: number
          created_at?: string | null
          estimated_life_years?: number
          fuel_cost_per_hour?: number
          id?: string
          insurance_annual?: number
          is_active?: boolean
          maintenance_annual?: number
          name: string
          notes?: string | null
          other_annual_costs?: number
          purchase_cost?: number
          purchase_date?: string | null
          registration?: string | null
          registration_annual?: number
          target_hours_per_year?: number
          updated_at?: string | null
          updated_by?: string | null
        }
        Update: {
          day_rate?: number
          assigned_to?: string | null
          category?: string
          cost_per_load?: number
          created_at?: string | null
          estimated_life_years?: number
          fuel_cost_per_hour?: number
          id?: string
          insurance_annual?: number
          is_active?: boolean
          maintenance_annual?: number
          name?: string
          notes?: string | null
          other_annual_costs?: number
          purchase_cost?: number
          purchase_date?: string | null
          registration?: string | null
          registration_annual?: number
          target_hours_per_year?: number
          updated_at?: string | null
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "equipment_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "equipment_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      equipment_documents: {
        Row: {
          created_at: string | null
          equipment_id: string
          file_name: string
          file_size: number | null
          file_type: string | null
          id: string
          storage_path: string
          uploaded_by: string | null
        }
        Insert: {
          created_at?: string | null
          equipment_id: string
          file_name: string
          file_size?: number | null
          file_type?: string | null
          id?: string
          storage_path: string
          uploaded_by?: string | null
        }
        Update: {
          created_at?: string | null
          equipment_id?: string
          file_name?: string
          file_size?: number | null
          file_type?: string | null
          id?: string
          storage_path?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "equipment_documents_equipment_id_fkey"
            columns: ["equipment_id"]
            isOneToOne: false
            referencedRelation: "equipment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "equipment_documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      equipment_service_records: {
        Row: {
          created_at: string
          engine_hours: number | null
          equipment_id: string
          expense_id: string | null
          id: string
          logged_by: string | null
          next_due_date: string | null
          next_due_hours: number | null
          next_due_km: number | null
          odometer_km: number | null
          provider: string | null
          service_date: string
          service_type: string
          updated_at: string
          work_done: string | null
        }
        Insert: {
          created_at?: string
          engine_hours?: number | null
          equipment_id: string
          expense_id?: string | null
          id?: string
          logged_by?: string | null
          next_due_date?: string | null
          next_due_hours?: number | null
          next_due_km?: number | null
          odometer_km?: number | null
          provider?: string | null
          service_date?: string
          service_type?: string
          updated_at?: string
          work_done?: string | null
        }
        Update: {
          created_at?: string
          engine_hours?: number | null
          equipment_id?: string
          expense_id?: string | null
          id?: string
          logged_by?: string | null
          next_due_date?: string | null
          next_due_hours?: number | null
          next_due_km?: number | null
          odometer_km?: number | null
          provider?: string | null
          service_date?: string
          service_type?: string
          updated_at?: string
          work_done?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "equipment_service_records_equipment_id_fkey"
            columns: ["equipment_id"]
            isOneToOne: false
            referencedRelation: "equipment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "equipment_service_records_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: true
            referencedRelation: "equipment_expenses"
            referencedColumns: ["id"]
          },
        ]
      }
      equipment_expenses: {
        Row: {
          amount: number
          category: string
          created_at: string | null
          description: string | null
          equipment_id: string
          expense_date: string
          gst_amount: number
          id: string
          invoice_number: string | null
          logged_by: string | null
          receipt_storage_path: string | null
          supplier_name: string | null
        }
        Insert: {
          amount?: number
          category?: string
          created_at?: string | null
          description?: string | null
          equipment_id: string
          expense_date?: string
          gst_amount?: number
          id?: string
          invoice_number?: string | null
          logged_by?: string | null
          receipt_storage_path?: string | null
          supplier_name?: string | null
        }
        Update: {
          amount?: number
          category?: string
          created_at?: string | null
          description?: string | null
          equipment_id?: string
          expense_date?: string
          gst_amount?: number
          id?: string
          invoice_number?: string | null
          logged_by?: string | null
          receipt_storage_path?: string | null
          supplier_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "equipment_expenses_equipment_id_fkey"
            columns: ["equipment_id"]
            isOneToOne: false
            referencedRelation: "equipment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "equipment_expenses_logged_by_fkey"
            columns: ["logged_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      equipment_hire_options: {
        Row: {
          cost_centre_id: string | null
          created_at: string
          equipment_id: string
          float_base: number
          float_km_included: number
          float_per_km: number
          fuel_included: boolean
          hire_type: string
          hire_unit: string
          id: string
          is_active: boolean
          notes: string | null
          rate: number
          updated_at: string
          whole_days_only: boolean
        }
        Insert: {
          cost_centre_id?: string | null
          created_at?: string
          equipment_id: string
          float_base?: number
          float_km_included?: number
          float_per_km?: number
          fuel_included?: boolean
          hire_type: string
          hire_unit: string
          id?: string
          is_active?: boolean
          notes?: string | null
          rate?: number
          updated_at?: string
          whole_days_only?: boolean
        }
        Update: {
          cost_centre_id?: string | null
          created_at?: string
          equipment_id?: string
          float_base?: number
          float_km_included?: number
          float_per_km?: number
          fuel_included?: boolean
          hire_type?: string
          hire_unit?: string
          id?: string
          is_active?: boolean
          notes?: string | null
          rate?: number
          updated_at?: string
          whole_days_only?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "equipment_hire_options_cost_centre_id_fkey"
            columns: ["cost_centre_id"]
            isOneToOne: false
            referencedRelation: "cost_centres"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "equipment_hire_options_equipment_id_fkey"
            columns: ["equipment_id"]
            isOneToOne: false
            referencedRelation: "equipment"
            referencedColumns: ["id"]
          },
        ]
      }
      equipment_usage_log: {
        Row: {
          days: number
          cost_center_id: string | null
          created_at: string | null
          equipment_id: string
          hours: number
          id: string
          job_id: string | null
          loads: number
          logged_by: string | null
          notes: string | null
          sync_office: boolean
          usage_date: string
        }
        Insert: {
          days?: number
          cost_center_id?: string | null
          created_at?: string | null
          equipment_id: string
          hours: number
          id?: string
          job_id?: string | null
          loads?: number
          logged_by?: string | null
          notes?: string | null
          sync_office?: boolean
          usage_date?: string
        }
        Update: {
          days?: number
          cost_center_id?: string | null
          created_at?: string | null
          equipment_id?: string
          hours?: number
          id?: string
          job_id?: string | null
          loads?: number
          logged_by?: string | null
          notes?: string | null
          sync_office?: boolean
          usage_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "equipment_usage_log_equipment_id_fkey"
            columns: ["equipment_id"]
            isOneToOne: false
            referencedRelation: "equipment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "equipment_usage_log_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "equipment_usage_log_logged_by_fkey"
            columns: ["logged_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      gmail_invoice_settings: {
        Row: {
          id: boolean
          label_name: string
          gmail_allowed: boolean | null
          last_poll_at: string | null
          last_ok_at: string | null
          last_error: string | null
          last_message_at: string | null
          last_imported: number | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          id?: boolean
          label_name?: string
          gmail_allowed?: boolean | null
          last_poll_at?: string | null
          last_ok_at?: string | null
          last_error?: string | null
          last_message_at?: string | null
          last_imported?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: boolean
          label_name?: string
          gmail_allowed?: boolean | null
          last_poll_at?: string | null
          last_ok_at?: string | null
          last_error?: string | null
          last_message_at?: string | null
          last_imported?: number | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      gmail_supplier_invoices: {
        Row: {
          id: string
          gmail_message_id: string
          part_id: string
          file_name: string | null
          mime_type: string | null
          received_at: string | null
          sender: string | null
          subject: string | null
          storage_path: string | null
          job_document_path: string | null
          status: string
          review_reason: string | null
          error: string | null
          doc_kind: string | null
          supplier_name: string | null
          invoice_number: string | null
          invoice_date: string | null
          amount_ex_gst: number | null
          gst_amount: number | null
          total: number | null
          po_refs: string[]
          job_refs: string[]
          vendor_order_id: string | null
          job_id: string | null
          handled_by: string | null
          handled_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          gmail_message_id: string
          part_id: string
          file_name?: string | null
          mime_type?: string | null
          received_at?: string | null
          sender?: string | null
          subject?: string | null
          storage_path?: string | null
          job_document_path?: string | null
          status?: string
          review_reason?: string | null
          error?: string | null
          doc_kind?: string | null
          supplier_name?: string | null
          invoice_number?: string | null
          invoice_date?: string | null
          amount_ex_gst?: number | null
          gst_amount?: number | null
          total?: number | null
          po_refs?: string[]
          job_refs?: string[]
          vendor_order_id?: string | null
          job_id?: string | null
          handled_by?: string | null
          handled_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          gmail_message_id?: string
          part_id?: string
          file_name?: string | null
          mime_type?: string | null
          received_at?: string | null
          sender?: string | null
          subject?: string | null
          storage_path?: string | null
          job_document_path?: string | null
          status?: string
          review_reason?: string | null
          error?: string | null
          doc_kind?: string | null
          supplier_name?: string | null
          invoice_number?: string | null
          invoice_date?: string | null
          amount_ex_gst?: number | null
          gst_amount?: number | null
          total?: number | null
          po_refs?: string[]
          job_refs?: string[]
          vendor_order_id?: string | null
          job_id?: string | null
          handled_by?: string | null
          handled_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "gmail_supplier_invoices_vendor_order_id_fkey"
            columns: ["vendor_order_id"]
            isOneToOne: false
            referencedRelation: "vendor_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gmail_supplier_invoices_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      google_tokens: {
        Row: {
          access_token: string
          calendar_last_synced_at: string | null
          calendar_sync_token: string | null
          created_at: string | null
          google_email: string | null
          id: string
          refresh_token: string
          token_expiry: string
          updated_at: string | null
        }
        Insert: {
          access_token: string
          calendar_last_synced_at?: string | null
          calendar_sync_token?: string | null
          created_at?: string | null
          google_email?: string | null
          id?: string
          refresh_token: string
          token_expiry: string
          updated_at?: string | null
        }
        Update: {
          access_token?: string
          calendar_last_synced_at?: string | null
          calendar_sync_token?: string | null
          created_at?: string | null
          google_email?: string | null
          id?: string
          refresh_token?: string
          token_expiry?: string
          updated_at?: string | null
        }
        Relationships: []
      }
      hire_attachments: {
        Row: {
          created_at: string
          day_rate: number
          id: string
          is_active: boolean
          name: string
          notes: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          day_rate?: number
          id?: string
          is_active?: boolean
          name: string
          notes?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          day_rate?: number
          id?: string
          is_active?: boolean
          name?: string
          notes?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      hire_entries: {
        Row: {
          cost_centre_id: string | null
          created_at: string
          created_by: string | null
          days: number | null
          description: string | null
          dropoff: string | null
          equipment_id: string
          hire_type: string
          hire_unit: string
          hours: number | null
          id: string
          invoice_id: string | null
          job_id: string
          km: number | null
          meter_close: number | null
          meter_open: number | null
          pickup: string | null
          signature_path: string | null
          signed_at: string | null
          signed_by: string | null
          signer_name: string | null
          status: string
          updated_at: string
          void_reason: string | null
          work_date: string
        }
        Insert: {
          cost_centre_id?: string | null
          created_at?: string
          created_by?: string | null
          days?: number | null
          description?: string | null
          dropoff?: string | null
          equipment_id: string
          hire_type: string
          hire_unit: string
          hours?: number | null
          id?: string
          invoice_id?: string | null
          job_id: string
          km?: number | null
          meter_close?: number | null
          meter_open?: number | null
          pickup?: string | null
          signature_path?: string | null
          signed_at?: string | null
          signed_by?: string | null
          signer_name?: string | null
          status?: string
          updated_at?: string
          void_reason?: string | null
          work_date: string
        }
        Update: {
          cost_centre_id?: string | null
          created_at?: string
          created_by?: string | null
          days?: number | null
          description?: string | null
          dropoff?: string | null
          equipment_id?: string
          hire_type?: string
          hire_unit?: string
          hours?: number | null
          id?: string
          invoice_id?: string | null
          job_id?: string
          km?: number | null
          meter_close?: number | null
          meter_open?: number | null
          pickup?: string | null
          signature_path?: string | null
          signed_at?: string | null
          signed_by?: string | null
          signer_name?: string | null
          status?: string
          updated_at?: string
          void_reason?: string | null
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "hire_entries_cost_centre_id_fkey"
            columns: ["cost_centre_id"]
            isOneToOne: false
            referencedRelation: "cost_centres"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hire_entries_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hire_entries_equipment_id_fkey"
            columns: ["equipment_id"]
            isOneToOne: false
            referencedRelation: "equipment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hire_entries_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hire_entries_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hire_entries_signed_by_fkey"
            columns: ["signed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      hire_entry_attachments: {
        Row: {
          attachment_id: string
          created_at: string
          entry_id: string
        }
        Insert: {
          attachment_id: string
          created_at?: string
          entry_id: string
        }
        Update: {
          attachment_id?: string
          created_at?: string
          entry_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "hire_entry_attachments_attachment_id_fkey"
            columns: ["attachment_id"]
            isOneToOne: false
            referencedRelation: "hire_attachments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hire_entry_attachments_entry_id_fkey"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "hire_entries"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory: {
        Row: {
          category: string | null
          created_at: string | null
          description: string | null
          id: string
          is_active: boolean | null
          name: string
          quantity_on_hand: number | null
          reorder_level: number | null
          sku: string | null
          supplier: string | null
          unit: string | null
          unit_cost: number | null
          unit_sell: number | null
          updated_at: string | null
        }
        Insert: {
          category?: string | null
          created_at?: string | null
          description?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          quantity_on_hand?: number | null
          reorder_level?: number | null
          sku?: string | null
          supplier?: string | null
          unit?: string | null
          unit_cost?: number | null
          unit_sell?: number | null
          updated_at?: string | null
        }
        Update: {
          category?: string | null
          created_at?: string | null
          description?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          quantity_on_hand?: number | null
          reorder_level?: number | null
          sku?: string | null
          supplier?: string | null
          unit?: string | null
          unit_cost?: number | null
          unit_sell?: number | null
          updated_at?: string | null
        }
        Relationships: []
      }
      invoice_credit_note_lines: {
        Row: {
          amount: number
          credit_note_id: string
          description: string | null
          id: string
          name: string
          po_cost_center_id: string | null
          quantity: number
          sort_order: number
          unit_price: number
        }
        Insert: {
          amount: number
          credit_note_id: string
          description?: string | null
          id?: string
          name: string
          po_cost_center_id?: string | null
          quantity: number
          sort_order?: number
          unit_price: number
        }
        Update: {
          amount?: number
          credit_note_id?: string
          description?: string | null
          id?: string
          name?: string
          po_cost_center_id?: string | null
          quantity?: number
          sort_order?: number
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "invoice_credit_note_lines_credit_note_id_fkey"
            columns: ["credit_note_id"]
            isOneToOne: false
            referencedRelation: "invoice_credit_notes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_credit_note_lines_po_cost_center_id_fkey"
            columns: ["po_cost_center_id"]
            isOneToOne: false
            referencedRelation: "po_cost_centers"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_credit_notes: {
        Row: {
          created_at: string
          created_by: string | null
          credit_number: number
          customer_id: string | null
          description: string
          id: string
          invoice_id: string
          issued_on: string
          job_id: string | null
          po_number: string | null
          po_value_after: number | null
          po_value_before: number | null
          purchase_order_id: string | null
          reason: string
          status: string
          subtotal: number
          tax_amount: number
          total: number
          updated_at: string
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
          xero_allocated: boolean
          xero_credit_note_id: string | null
          xero_credit_note_number: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          credit_number?: number
          customer_id?: string | null
          description: string
          id?: string
          invoice_id: string
          issued_on?: string
          job_id?: string | null
          po_number?: string | null
          po_value_after?: number | null
          po_value_before?: number | null
          purchase_order_id?: string | null
          reason: string
          status?: string
          subtotal: number
          tax_amount?: number
          total: number
          updated_at?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
          xero_allocated?: boolean
          xero_credit_note_id?: string | null
          xero_credit_note_number?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          credit_number?: number
          customer_id?: string | null
          description?: string
          id?: string
          invoice_id?: string
          issued_on?: string
          job_id?: string | null
          po_number?: string | null
          po_value_after?: number | null
          po_value_before?: number | null
          purchase_order_id?: string | null
          reason?: string
          status?: string
          subtotal?: number
          tax_amount?: number
          total?: number
          updated_at?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
          xero_allocated?: boolean
          xero_credit_note_id?: string | null
          xero_credit_note_number?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoice_credit_notes_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_credit_notes_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_credit_notes_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            isOneToOne: false
            referencedRelation: "purchase_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_credit_notes_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_events: {
        Row: {
          id: string
          invoice_id: string
          kind: string
          actor_id: string | null
          detail: Json
          created_at: string
        }
        Insert: {
          id?: string
          invoice_id: string
          kind: string
          actor_id?: string | null
          detail?: Json
          created_at?: string
        }
        Update: {
          id?: string
          invoice_id?: string
          kind?: string
          actor_id?: string | null
          detail?: Json
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "invoice_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_events_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_items: {
        Row: {
          created_at: string | null
          description: string | null
          id: string
          invoice_id: string
          name: string
          pricing_item_id: string | null
          quantity: number | null
          source: string | null
          sync_office: boolean
          total: number | null
          unit_price: number
        }
        Insert: {
          created_at?: string | null
          description?: string | null
          id?: string
          invoice_id: string
          name: string
          pricing_item_id?: string | null
          quantity?: number | null
          source?: string | null
          sync_office?: boolean
          total?: number | null
          unit_price: number
        }
        Update: {
          created_at?: string | null
          description?: string | null
          id?: string
          invoice_id?: string
          name?: string
          pricing_item_id?: string | null
          quantity?: number | null
          source?: string | null
          sync_office?: boolean
          total?: number | null
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "invoice_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_items_pricing_item_id_fkey"
            columns: ["pricing_item_id"]
            isOneToOne: false
            referencedRelation: "pricing_items"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_payments: {
        Row: {
          amount: number
          created_at: string
          id: string
          invoice_id: string
          method: string
          notes: string | null
          paid_on: string
          recorded_by: string | null
          reference: string | null
        }
        Insert: {
          amount: number
          created_at?: string
          id?: string
          invoice_id: string
          method?: string
          notes?: string | null
          paid_on?: string
          recorded_by?: string | null
          reference?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          invoice_id?: string
          method?: string
          notes?: string | null
          paid_on?: string
          recorded_by?: string | null
          reference?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoice_payments_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_payments_recorded_by_fkey"
            columns: ["recorded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          amount_paid: number | null
          claim_contract_value: number | null
          claim_number: number | null
          claim_previous: number | null
          contact_name: string | null
          is_progress_claim: boolean
          created_at: string | null
          created_by: string | null
          customer_id: string
          customer_po: string | null
          due_date: string | null
          id: string
          invoice_number: number
          job_id: string | null
          notes: string | null
          paid_at: string | null
          quote_id: string | null
          site_id: string | null
          status: string
          subtotal: number | null
          sync_office: boolean
          tax_amount: number | null
          tax_rate: number | null
          title: string
          total: number | null
          updated_at: string | null
          work_description: string | null
          xero_invoice_id: string | null
        }
        Insert: {
          amount_paid?: number | null
          claim_contract_value?: number | null
          claim_number?: number | null
          claim_previous?: number | null
          contact_name?: string | null
          is_progress_claim?: boolean
          created_at?: string | null
          created_by?: string | null
          customer_id: string
          customer_po?: string | null
          due_date?: string | null
          id?: string
          invoice_number?: number
          job_id?: string | null
          notes?: string | null
          paid_at?: string | null
          quote_id?: string | null
          site_id?: string | null
          status?: string
          subtotal?: number | null
          sync_office?: boolean
          tax_amount?: number | null
          tax_rate?: number | null
          title: string
          total?: number | null
          updated_at?: string | null
          work_description?: string | null
          xero_invoice_id?: string | null
        }
        Update: {
          amount_paid?: number | null
          claim_contract_value?: number | null
          claim_number?: number | null
          claim_previous?: number | null
          contact_name?: string | null
          is_progress_claim?: boolean
          created_at?: string | null
          created_by?: string | null
          customer_id?: string
          customer_po?: string | null
          due_date?: string | null
          id?: string
          invoice_number?: number
          job_id?: string | null
          notes?: string | null
          paid_at?: string | null
          quote_id?: string | null
          site_id?: string | null
          status?: string
          subtotal?: number | null
          sync_office?: boolean
          tax_amount?: number | null
          tax_rate?: number | null
          title?: string
          total?: number | null
          updated_at?: string | null
          work_description?: string | null
          xero_invoice_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_quote_id_fkey"
            columns: ["quote_id"]
            isOneToOne: false
            referencedRelation: "quotes"
            referencedColumns: ["id"]
          },
        ]
      }
      job_assignments: {
        Row: {
          assigned_by: string | null
          created_at: string | null
          id: string
          job_id: string
          staff_id: string
        }
        Insert: {
          assigned_by?: string | null
          created_at?: string | null
          id?: string
          job_id: string
          staff_id: string
        }
        Update: {
          assigned_by?: string | null
          created_at?: string | null
          id?: string
          job_id?: string
          staff_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_assignments_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_assignments_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_assignments_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      job_bookings: {
        Row: {
          all_day: boolean
          clock_entry_id: string | null
          cost_center_id: string | null
          created_at: string
          created_by: string | null
          daily: boolean
          ends_at: string | null
          google_event_id: string | null
          id: string
          job_id: string
          missed_at: string | null
          missed_by: string | null
          missed_note: string | null
          mistake_id: string | null
          is_repair: boolean
          variation_id: string | null
          missed_reason: string | null
          note: string | null
          staff_id: string | null
          starts_at: string
          sync_office: boolean
          updated_at: string
        }
        Insert: {
          all_day?: boolean
          clock_entry_id?: string | null
          cost_center_id?: string | null
          created_at?: string
          created_by?: string | null
          daily?: boolean
          ends_at?: string | null
          google_event_id?: string | null
          id?: string
          job_id: string
          missed_at?: string | null
          missed_by?: string | null
          missed_note?: string | null
          mistake_id?: string | null
          is_repair?: boolean
          variation_id?: string | null
          missed_reason?: string | null
          note?: string | null
          staff_id?: string | null
          starts_at: string
          sync_office?: boolean
          updated_at?: string
        }
        Update: {
          all_day?: boolean
          clock_entry_id?: string | null
          cost_center_id?: string | null
          created_at?: string
          created_by?: string | null
          daily?: boolean
          ends_at?: string | null
          google_event_id?: string | null
          id?: string
          job_id?: string
          missed_at?: string | null
          missed_by?: string | null
          missed_note?: string | null
          mistake_id?: string | null
          is_repair?: boolean
          variation_id?: string | null
          missed_reason?: string | null
          note?: string | null
          staff_id?: string | null
          starts_at?: string
          sync_office?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_bookings_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_bookings_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_bookings_cost_center_id_fkey"
            columns: ["cost_center_id"]
            isOneToOne: false
            referencedRelation: "po_cost_centers"
            referencedColumns: ["id"]
          },
        ]
      }
      job_documents: {
        Row: {
          created_at: string | null
          file_name: string
          file_size: number | null
          file_type: string | null
          folder: string | null
          id: string
          job_id: string
          office_only: boolean
          simpro_file_id: string | null
          storage_path: string
          uploaded_by: string | null
        }
        Insert: {
          created_at?: string | null
          file_name: string
          file_size?: number | null
          file_type?: string | null
          folder?: string | null
          id?: string
          job_id: string
          office_only?: boolean
          simpro_file_id?: string | null
          storage_path: string
          uploaded_by?: string | null
        }
        Update: {
          created_at?: string | null
          file_name?: string
          file_size?: number | null
          file_type?: string | null
          folder?: string | null
          id?: string
          job_id?: string
          office_only?: boolean
          simpro_file_id?: string | null
          storage_path?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_documents_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      job_expenses: {
        Row: {
          amount: number
          category: string
          cost_center_id: string | null
          created_at: string | null
          description: string | null
          entered_by: string | null
          gst_amount: number
          id: string
          invoice_date: string | null
          invoice_number: string | null
          job_id: string
          receipt_storage_path: string | null
          supplier_name: string
          sync_office: boolean
          xero_bill_id: string | null
          xero_synced_at: string | null
        }
        Insert: {
          amount?: number
          category?: string
          cost_center_id?: string | null
          created_at?: string | null
          description?: string | null
          entered_by?: string | null
          gst_amount?: number
          id?: string
          invoice_date?: string | null
          invoice_number?: string | null
          job_id: string
          receipt_storage_path?: string | null
          supplier_name: string
          sync_office?: boolean
          xero_bill_id?: string | null
          xero_synced_at?: string | null
        }
        Update: {
          amount?: number
          category?: string
          cost_center_id?: string | null
          created_at?: string | null
          description?: string | null
          entered_by?: string | null
          gst_amount?: number
          id?: string
          invoice_date?: string | null
          invoice_number?: string | null
          job_id?: string
          receipt_storage_path?: string | null
          supplier_name?: string
          sync_office?: boolean
          xero_bill_id?: string | null
          xero_synced_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_expenses_cost_center_id_fkey"
            columns: ["cost_center_id"]
            isOneToOne: false
            referencedRelation: "po_cost_centers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_expenses_cost_center_id_fkey"
            columns: ["cost_center_id"]
            isOneToOne: false
            referencedRelation: "po_cost_centers_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_expenses_entered_by_fkey"
            columns: ["entered_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_expenses_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      job_items: {
        Row: {
          created_at: string | null
          description: string | null
          id: string
          job_id: string
          name: string
          pricing_item_id: string | null
          quantity: number | null
          source: string
          staff_id: string | null
          sync_office: boolean
          time_entry_id: string | null
          total: number | null
          unit_price: number
        }
        Insert: {
          created_at?: string | null
          description?: string | null
          id?: string
          job_id: string
          name: string
          pricing_item_id?: string | null
          quantity?: number | null
          source?: string
          staff_id?: string | null
          sync_office?: boolean
          time_entry_id?: string | null
          total?: number | null
          unit_price: number
        }
        Update: {
          created_at?: string | null
          description?: string | null
          id?: string
          job_id?: string
          name?: string
          pricing_item_id?: string | null
          quantity?: number | null
          source?: string
          staff_id?: string | null
          sync_office?: boolean
          time_entry_id?: string | null
          total?: number | null
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "job_items_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_items_pricing_item_id_fkey"
            columns: ["pricing_item_id"]
            isOneToOne: false
            referencedRelation: "pricing_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_items_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_items_time_entry_id_fkey"
            columns: ["time_entry_id"]
            isOneToOne: false
            referencedRelation: "time_entries"
            referencedColumns: ["id"]
          },
        ]
      }
      job_mistakes: {
        Row: {
          amount_ex_gst: number | null
          category_id: string | null
          cause: string | null
          cause_code: string | null
          closed_at: string | null
          cost_center_id: string | null
          cost_centre_id: string | null
          created_at: string
          description: string
          entered_by: string | null
          id: string
          job_id: string | null
          occurred_on: string
          raised_at: string | null
          raised_by: string | null
          recovered_ex_gst: number | null
          recovery_claimed_ex_gst: number | null
          recovery_claimed_on: string | null
          recovery_note: string | null
          recovery_source: string | null
          staff_id: string | null
          status: string
          supplier_id: string | null
          updated_at: string
        }
        Insert: {
          amount_ex_gst?: number | null
          category_id?: string | null
          cause?: string | null
          cause_code?: string | null
          closed_at?: string | null
          cost_center_id?: string | null
          cost_centre_id?: string | null
          created_at?: string
          description: string
          entered_by?: string | null
          id?: string
          job_id?: string | null
          occurred_on?: string
          raised_at?: string | null
          raised_by?: string | null
          recovered_ex_gst?: number | null
          recovery_claimed_ex_gst?: number | null
          recovery_claimed_on?: string | null
          recovery_note?: string | null
          recovery_source?: string | null
          staff_id?: string | null
          status?: string
          supplier_id?: string | null
          updated_at?: string
        }
        Update: {
          amount_ex_gst?: number | null
          category_id?: string | null
          cause?: string | null
          cause_code?: string | null
          closed_at?: string | null
          cost_center_id?: string | null
          cost_centre_id?: string | null
          created_at?: string
          description?: string
          entered_by?: string | null
          id?: string
          job_id?: string | null
          occurred_on?: string
          raised_at?: string | null
          raised_by?: string | null
          recovered_ex_gst?: number | null
          recovery_claimed_ex_gst?: number | null
          recovery_claimed_on?: string | null
          recovery_note?: string | null
          recovery_source?: string | null
          staff_id?: string | null
          status?: string
          supplier_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_mistakes_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "mistake_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_mistakes_cost_center_id_fkey"
            columns: ["cost_center_id"]
            isOneToOne: false
            referencedRelation: "po_cost_centers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_mistakes_cost_centre_id_fkey"
            columns: ["cost_centre_id"]
            isOneToOne: false
            referencedRelation: "cost_centres"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_mistakes_entered_by_fkey"
            columns: ["entered_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_mistakes_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_mistakes_raised_by_fkey"
            columns: ["raised_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_mistakes_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_mistakes_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      job_notes: {
        Row: {
          author_id: string | null
          content: string
          created_at: string | null
          id: string
          job_id: string
          source: string | null
          sync_office: boolean
        }
        Insert: {
          author_id?: string | null
          content: string
          created_at?: string | null
          id?: string
          job_id: string
          source?: string | null
          sync_office?: boolean
        }
        Update: {
          author_id?: string | null
          content?: string
          created_at?: string | null
          id?: string
          job_id?: string
          source?: string | null
          sync_office?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "job_notes_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_notes_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      job_photos: {
        Row: {
          caption: string | null
          created_at: string | null
          folder: string | null
          id: string
          job_id: string
          photo_type: string | null
          simpro_file_id: string | null
          storage_path: string
          sync_office: boolean
          uploaded_by: string | null
          vendor_order_id: string | null
        }
        Insert: {
          caption?: string | null
          created_at?: string | null
          folder?: string | null
          id?: string
          job_id: string
          photo_type?: string | null
          simpro_file_id?: string | null
          storage_path: string
          sync_office?: boolean
          uploaded_by?: string | null
          vendor_order_id?: string | null
        }
        Update: {
          caption?: string | null
          created_at?: string | null
          folder?: string | null
          id?: string
          job_id?: string
          photo_type?: string | null
          simpro_file_id?: string | null
          storage_path?: string
          sync_office?: boolean
          uploaded_by?: string | null
          vendor_order_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_photos_vendor_order_id_fkey"
            columns: ["vendor_order_id"]
            isOneToOne: false
            referencedRelation: "vendor_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_photos_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_photos_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      job_office_comments: {
        Row: {
          author_id: string | null
          body: string
          created_at: string
          id: string
          job_id: string
          resolved_at: string | null
          resolved_by: string | null
        }
        Insert: {
          author_id?: string | null
          body: string
          created_at?: string
          id?: string
          job_id: string
          resolved_at?: string | null
          resolved_by?: string | null
        }
        Update: {
          author_id?: string | null
          body?: string
          created_at?: string
          id?: string
          job_id?: string
          resolved_at?: string | null
          resolved_by?: string | null
        }
        Relationships: []
      }
      job_return_requests: {
        Row: {
          created_at: string
          handled_at: string | null
          handled_by: string | null
          id: string
          job_id: string
          note: string | null
          po_needed: boolean
          po_received_at: string | null
          po_received_by: string | null
          reason: string
          requested_by: string | null
          status: string
          wanted_on: string | null
        }
        Insert: {
          created_at?: string
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          job_id: string
          note?: string | null
          po_needed?: boolean
          po_received_at?: string | null
          po_received_by?: string | null
          reason: string
          requested_by?: string | null
          status?: string
          wanted_on?: string | null
        }
        Update: {
          created_at?: string
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          job_id?: string
          note?: string | null
          po_needed?: boolean
          po_received_at?: string | null
          po_received_by?: string | null
          reason?: string
          requested_by?: string | null
          status?: string
          wanted_on?: string | null
        }
        Relationships: []
      }
      job_stage_notes: {
        Row: {
          author_id: string | null
          content: string
          created_at: string | null
          id: string
          job_id: string
          stage: string
          sync_office: boolean
        }
        Insert: {
          author_id?: string | null
          content: string
          created_at?: string | null
          id?: string
          job_id: string
          stage: string
          sync_office?: boolean
        }
        Update: {
          author_id?: string | null
          content?: string
          created_at?: string | null
          id?: string
          job_id?: string
          stage?: string
          sync_office?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "job_stage_notes_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_stage_notes_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      job_template_lines: {
        Row: {
          allocated_amount: number | null
          allocated_hours: number
          cost_centre_id: string | null
          id: string
          sort_order: number
          stage: string | null
          template_id: string
        }
        Insert: {
          allocated_amount?: number | null
          allocated_hours?: number
          cost_centre_id?: string | null
          id?: string
          sort_order?: number
          stage?: string | null
          template_id: string
        }
        Update: {
          allocated_amount?: number | null
          allocated_hours?: number
          cost_centre_id?: string | null
          id?: string
          sort_order?: number
          stage?: string | null
          template_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_template_lines_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "job_templates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_template_lines_cost_centre_id_fkey"
            columns: ["cost_centre_id"]
            isOneToOne: false
            referencedRelation: "cost_centres"
            referencedColumns: ["id"]
          },
        ]
      }
      job_templates: {
        Row: {
          created_at: string
          created_by: string | null
          customer_id: string | null
          description: string | null
          id: string
          is_active: boolean
          job_type: string | null
          name: string
          priority: string | null
          title_pattern: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          job_type?: string | null
          name: string
          priority?: string | null
          title_pattern?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          description?: string | null
          id?: string
          is_active?: boolean
          job_type?: string | null
          name?: string
          priority?: string | null
          title_pattern?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_templates_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_templates_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      job_variations: {
        Row: {
          admin_notes: string | null
          approved_at: string | null
          approved_by: string | null
          attachment_file_name: string | null
          attachment_storage_path: string | null
          created_at: string | null
          custom_name: string | null
          description: string | null
          id: string
          invoice_id: string | null
          is_hourly: boolean | null
          builder_po_number: string | null
          job_id: string
          logged_at: string | null
          logged_by: string | null
          photo_storage_path: string | null
          quantity: number
          rate: number | null
          status: string
          sync_office: boolean
          total_amount: number | null
          unit: string
          variation_type_id: string | null
        }
        Insert: {
          admin_notes?: string | null
          approved_at?: string | null
          approved_by?: string | null
          attachment_file_name?: string | null
          attachment_storage_path?: string | null
          created_at?: string | null
          custom_name?: string | null
          description?: string | null
          id?: string
          invoice_id?: string | null
          is_hourly?: boolean | null
          builder_po_number?: string | null
          job_id: string
          logged_at?: string | null
          logged_by?: string | null
          photo_storage_path?: string | null
          quantity?: number
          rate?: number | null
          status?: string
          sync_office?: boolean
          total_amount?: number | null
          unit?: string
          variation_type_id?: string | null
        }
        Update: {
          admin_notes?: string | null
          approved_at?: string | null
          approved_by?: string | null
          attachment_file_name?: string | null
          attachment_storage_path?: string | null
          created_at?: string | null
          custom_name?: string | null
          description?: string | null
          id?: string
          invoice_id?: string | null
          is_hourly?: boolean | null
          builder_po_number?: string | null
          job_id?: string
          logged_at?: string | null
          logged_by?: string | null
          photo_storage_path?: string | null
          quantity?: number
          rate?: number | null
          status?: string
          sync_office?: boolean
          total_amount?: number | null
          unit?: string
          variation_type_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_variations_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_variations_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_variations_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_variations_logged_by_fkey"
            columns: ["logged_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_variations_variation_type_id_fkey"
            columns: ["variation_type_id"]
            isOneToOne: false
            referencedRelation: "variation_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_variations_variation_type_id_fkey"
            columns: ["variation_type_id"]
            isOneToOne: false
            referencedRelation: "variation_types_public"
            referencedColumns: ["id"]
          },
        ]
      }
      jobs: {
        Row: {
          actual_end: string | null
          actual_start: string | null
          admin_notes: string | null
          admin_status: string | null
          assigned_to: string | null
          completion_notes: string | null
          created_at: string | null
          created_by: string | null
          customer_id: string
          customer_po: string | null
          description: string | null
          estimated_hours: number | null
          google_event_id: string | null
          id: string
          job_number: number
          job_type: string | null
          notes: string | null
          overtime_category: string | null
          overtime_logged_at: string | null
          overtime_logged_by: string | null
          overtime_reason: string | null
          priority: string
          quarry_included: boolean | null
          ready_to_invoice: boolean
          schedule_all_day: boolean
          schedule_daily: boolean
          scheduled_cost_center_id: string | null
          scheduled_end: string | null
          scheduled_start: string | null
          sent_back_at: string | null
          sent_back_note: string | null
          site_contact_name: string | null
          site_contact_phone: string | null
          simpro_job_id: number | null
          site_id: string | null
          status: string
          sync_office: boolean
          sync_tech: boolean
          title: string
          todo_listed_at: string | null
          todo_listed_by: string | null
          updated_at: string | null
          voice_report_recorded_at: string | null
          voice_report_recorded_by: string | null
          voice_report_storage_path: string | null
          voice_report_transcript: string | null
        }
        Insert: {
          actual_end?: string | null
          actual_start?: string | null
          admin_notes?: string | null
          admin_status?: string | null
          assigned_to?: string | null
          completion_notes?: string | null
          created_at?: string | null
          created_by?: string | null
          customer_id: string
          customer_po?: string | null
          description?: string | null
          estimated_hours?: number | null
          google_event_id?: string | null
          id?: string
          job_number?: number
          job_type?: string | null
          notes?: string | null
          overtime_category?: string | null
          overtime_logged_at?: string | null
          overtime_logged_by?: string | null
          overtime_reason?: string | null
          priority?: string
          quarry_included?: boolean | null
          ready_to_invoice?: boolean
          schedule_all_day?: boolean
          schedule_daily?: boolean
          scheduled_cost_center_id?: string | null
          scheduled_end?: string | null
          scheduled_start?: string | null
          sent_back_at?: string | null
          sent_back_note?: string | null
          site_contact_name?: string | null
          site_contact_phone?: string | null
          simpro_job_id?: number | null
          site_id?: string | null
          status?: string
          sync_office?: boolean
          sync_tech?: boolean
          title: string
          todo_listed_at?: string | null
          todo_listed_by?: string | null
          updated_at?: string | null
          voice_report_recorded_at?: string | null
          voice_report_recorded_by?: string | null
          voice_report_storage_path?: string | null
          voice_report_transcript?: string | null
        }
        Update: {
          actual_end?: string | null
          actual_start?: string | null
          admin_notes?: string | null
          admin_status?: string | null
          assigned_to?: string | null
          completion_notes?: string | null
          created_at?: string | null
          created_by?: string | null
          customer_id?: string
          customer_po?: string | null
          description?: string | null
          estimated_hours?: number | null
          google_event_id?: string | null
          id?: string
          job_number?: number
          job_type?: string | null
          notes?: string | null
          overtime_category?: string | null
          overtime_logged_at?: string | null
          overtime_logged_by?: string | null
          overtime_reason?: string | null
          priority?: string
          quarry_included?: boolean | null
          ready_to_invoice?: boolean
          schedule_all_day?: boolean
          schedule_daily?: boolean
          scheduled_cost_center_id?: string | null
          scheduled_end?: string | null
          scheduled_start?: string | null
          sent_back_at?: string | null
          sent_back_note?: string | null
          site_contact_name?: string | null
          site_contact_phone?: string | null
          simpro_job_id?: number | null
          site_id?: string | null
          status?: string
          sync_office?: boolean
          sync_tech?: boolean
          title?: string
          todo_listed_at?: string | null
          todo_listed_by?: string | null
          updated_at?: string | null
          voice_report_recorded_at?: string | null
          voice_report_recorded_by?: string | null
          voice_report_storage_path?: string | null
          voice_report_transcript?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "jobs_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_overtime_logged_by_fkey"
            columns: ["overtime_logged_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_scheduled_cost_center_id_fkey"
            columns: ["scheduled_cost_center_id"]
            isOneToOne: false
            referencedRelation: "po_cost_centers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_scheduled_cost_center_id_fkey"
            columns: ["scheduled_cost_center_id"]
            isOneToOne: false
            referencedRelation: "po_cost_centers_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_site_id_fkey"
            columns: ["site_id"]
            isOneToOne: false
            referencedRelation: "sites"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_todo_listed_by_fkey"
            columns: ["todo_listed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_voice_report_recorded_by_fkey"
            columns: ["voice_report_recorded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      komtrax_faults: {
        Row: {
          code: string
          description: string | null
          first_seen_at: string
          id: string
          machine_id: string
          occurred_at: string
          severity: string | null
          source: string | null
        }
        Insert: {
          code: string
          description?: string | null
          first_seen_at?: string
          id?: string
          machine_id: string
          occurred_at: string
          severity?: string | null
          source?: string | null
        }
        Update: {
          code?: string
          description?: string | null
          first_seen_at?: string
          id?: string
          machine_id?: string
          occurred_at?: string
          severity?: string | null
          source?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "komtrax_faults_machine_id_fkey"
            columns: ["machine_id"]
            isOneToOne: false
            referencedRelation: "komtrax_machines"
            referencedColumns: ["id"]
          },
        ]
      }
      komtrax_hour_readings: {
        Row: {
          hours: number
          machine_id: string
          read_at: string
        }
        Insert: {
          hours: number
          machine_id: string
          read_at: string
        }
        Update: {
          hours?: number
          machine_id?: string
          read_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "komtrax_hour_readings_machine_id_fkey"
            columns: ["machine_id"]
            isOneToOne: false
            referencedRelation: "komtrax_machines"
            referencedColumns: ["id"]
          },
        ]
      }
      komtrax_machines: {
        Row: {
          def_remaining_pct: number | null
          equipment_id: string | null
          first_seen_at: string
          fuel_remaining_pct: number | null
          fuel_units: string | null
          fuel_used_at: string | null
          fuel_used_cumulative: number | null
          fuel_used_last24: number | null
          hours: number | null
          hours_at: string | null
          id: string
          idle_hours: number | null
          komtrax_label: string | null
          last_seen_at: string
          lat: number | null
          lng: number | null
          location_at: string | null
          make_code: string
          matched_by: string | null
          model: string
          oem_name: string | null
          serial: string
          updated_at: string
        }
        Insert: {
          def_remaining_pct?: number | null
          equipment_id?: string | null
          first_seen_at?: string
          fuel_remaining_pct?: number | null
          fuel_units?: string | null
          fuel_used_at?: string | null
          fuel_used_cumulative?: number | null
          fuel_used_last24?: number | null
          hours?: number | null
          hours_at?: string | null
          id?: string
          idle_hours?: number | null
          komtrax_label?: string | null
          last_seen_at?: string
          lat?: number | null
          lng?: number | null
          location_at?: string | null
          make_code: string
          matched_by?: string | null
          model: string
          oem_name?: string | null
          serial: string
          updated_at?: string
        }
        Update: {
          def_remaining_pct?: number | null
          equipment_id?: string | null
          first_seen_at?: string
          fuel_remaining_pct?: number | null
          fuel_units?: string | null
          fuel_used_at?: string | null
          fuel_used_cumulative?: number | null
          fuel_used_last24?: number | null
          hours?: number | null
          hours_at?: string | null
          id?: string
          idle_hours?: number | null
          komtrax_label?: string | null
          last_seen_at?: string
          lat?: number | null
          lng?: number | null
          location_at?: string | null
          make_code?: string
          matched_by?: string | null
          model?: string
          oem_name?: string | null
          serial?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "komtrax_machines_equipment_id_fkey"
            columns: ["equipment_id"]
            isOneToOne: false
            referencedRelation: "equipment"
            referencedColumns: ["id"]
          },
        ]
      }
      komtrax_sync_state: {
        Row: {
          id: boolean
          last_error: string | null
          last_machines: number | null
          last_ok_at: string | null
          last_requests: number | null
          last_run_at: string | null
          url_calls: Json
        }
        Insert: {
          id?: boolean
          last_error?: string | null
          last_machines?: number | null
          last_ok_at?: string | null
          last_requests?: number | null
          last_run_at?: string | null
          url_calls?: Json
        }
        Update: {
          id?: boolean
          last_error?: string | null
          last_machines?: number | null
          last_ok_at?: string | null
          last_requests?: number | null
          last_run_at?: string | null
          url_calls?: Json
        }
        Relationships: []
      }
      login_lockouts: {
        Row: {
          failed_count: number
          first_failed_at: string
          locked_until: string | null
          user_id: string
        }
        Insert: {
          failed_count?: number
          first_failed_at?: string
          locked_until?: string | null
          user_id: string
        }
        Update: {
          failed_count?: number
          first_failed_at?: string
          locked_until?: string | null
          user_id?: string
        }
        Relationships: []
      }
      mistake_categories: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          name: string
          sort_order: number
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          sort_order?: number
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          sort_order?: number
        }
        Relationships: [
        ]
      }
      mistake_cost_lines: {
        Row: {
          amount_ex_gst: number | null
          booking_id: string | null
          created_at: string
          created_by: string | null
          hours: number | null
          id: string
          kind: string
          legacy: boolean
          mistake_id: string
          note: string | null
          source: string
          source_id: string | null
          updated_at: string
        }
        Insert: {
          amount_ex_gst?: number | null
          booking_id?: string | null
          created_at?: string
          created_by?: string | null
          hours?: number | null
          id?: string
          kind: string
          legacy?: boolean
          mistake_id: string
          note?: string | null
          source: string
          source_id?: string | null
          updated_at?: string
        }
        Update: {
          amount_ex_gst?: number | null
          booking_id?: string | null
          created_at?: string
          created_by?: string | null
          hours?: number | null
          id?: string
          kind?: string
          legacy?: boolean
          mistake_id?: string
          note?: string | null
          source?: string
          source_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mistake_cost_lines_mistake_id_fkey"
            columns: ["mistake_id"]
            isOneToOne: false
            referencedRelation: "job_mistakes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mistake_cost_lines_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mistake_photos: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          mistake_id: string
          storage_path: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          mistake_id: string
          storage_path: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          mistake_id?: string
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "mistake_photos_mistake_id_fkey"
            columns: ["mistake_id"]
            isOneToOne: false
            referencedRelation: "job_mistakes"
            referencedColumns: ["id"]
          },
        ]
      }
      mistake_responsibility: {
        Row: {
          mistake_id: string
          note: string | null
          set_at: string
          set_by: string | null
          staff_id: string
        }
        Insert: {
          mistake_id: string
          note?: string | null
          set_at?: string
          set_by?: string | null
          staff_id: string
        }
        Update: {
          mistake_id?: string
          note?: string | null
          set_at?: string
          set_by?: string | null
          staff_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mistake_responsibility_mistake_id_fkey"
            columns: ["mistake_id"]
            isOneToOne: false
            referencedRelation: "job_mistakes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mistake_responsibility_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      overhead_items: {
        Row: {
          active: boolean
          annual_amount: number
          category: string
          created_at: string
          id: string
          name: string
          notes: string | null
          sort_order: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          active?: boolean
          annual_amount?: number
          category: string
          created_at?: string
          id?: string
          name: string
          notes?: string | null
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          active?: boolean
          annual_amount?: number
          category?: string
          created_at?: string
          id?: string
          name?: string
          notes?: string | null
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      po_cost_centers: {
        Row: {
          allocated_amount: number | null
          allocated_hours: number | null
          code: string | null
          completed_at: string | null
          completed_by: string | null
          cost_centre_id: string | null
          created_at: string | null
          id: string
          name: string
          po_id: string
          simpro_cost_center_id: number | null
          sort_order: number | null
        }
        Insert: {
          allocated_amount?: number | null
          allocated_hours?: number | null
          code?: string | null
          completed_at?: string | null
          completed_by?: string | null
          cost_centre_id?: string | null
          created_at?: string | null
          id?: string
          name: string
          po_id: string
          simpro_cost_center_id?: number | null
          sort_order?: number | null
        }
        Update: {
          allocated_amount?: number | null
          allocated_hours?: number | null
          code?: string | null
          completed_at?: string | null
          completed_by?: string | null
          cost_centre_id?: string | null
          created_at?: string | null
          id?: string
          name?: string
          po_id?: string
          simpro_cost_center_id?: number | null
          sort_order?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "po_cost_centers_completed_by_fkey"
            columns: ["completed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "po_cost_centers_po_id_fkey"
            columns: ["po_id"]
            isOneToOne: false
            referencedRelation: "purchase_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "po_cost_centers_po_id_fkey"
            columns: ["po_id"]
            isOneToOne: false
            referencedRelation: "purchase_orders_public"
            referencedColumns: ["id"]
          },
        ]
      }
      pricing_items: {
        Row: {
          category: string
          created_at: string | null
          description: string | null
          id: string
          is_active: boolean | null
          name: string
          pricing_type: string
          unit: string | null
          unit_price: number
          updated_at: string | null
        }
        Insert: {
          category: string
          created_at?: string | null
          description?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          pricing_type: string
          unit?: string | null
          unit_price: number
          updated_at?: string | null
        }
        Update: {
          category?: string
          created_at?: string | null
          description?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          pricing_type?: string
          unit?: string | null
          unit_price?: number
          updated_at?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          auto_clock: boolean | null
          avatar_url: string | null
          created_at: string | null
          email: string
          full_name: string
          id: string
          is_active: boolean | null
          limited_access: boolean
          is_director: boolean
          phone: string | null
          role: string
          updated_at: string | null
        }
        Insert: {
          auto_clock?: boolean | null
          avatar_url?: string | null
          created_at?: string | null
          email: string
          full_name: string
          id: string
          is_active?: boolean | null
          limited_access?: boolean
          is_director?: boolean
          phone?: string | null
          role: string
          updated_at?: string | null
        }
        Update: {
          auto_clock?: boolean | null
          avatar_url?: string | null
          created_at?: string | null
          email?: string
          full_name?: string
          id?: string
          is_active?: boolean | null
          limited_access?: boolean
          is_director?: boolean
          phone?: string | null
          role?: string
          updated_at?: string | null
        }
        Relationships: []
      }
      purchase_orders: {
        Row: {
          client_reference: string | null
          created_at: string | null
          id: string
          job_id: string
          notes: string | null
          po_number: string
          simpro_job_id: number | null
          site_address: string | null
          site_lat: number | null
          site_lng: number | null
          total_hours: number | null
          total_value: number | null
          updated_at: string | null
        }
        Insert: {
          client_reference?: string | null
          created_at?: string | null
          id?: string
          job_id: string
          notes?: string | null
          po_number: string
          simpro_job_id?: number | null
          site_address?: string | null
          site_lat?: number | null
          site_lng?: number | null
          total_hours?: number | null
          total_value?: number | null
          updated_at?: string | null
        }
        Update: {
          client_reference?: string | null
          created_at?: string | null
          id?: string
          job_id?: string
          notes?: string | null
          po_number?: string
          simpro_job_id?: number | null
          site_address?: string | null
          site_lat?: number | null
          site_lng?: number | null
          total_hours?: number | null
          total_value?: number | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchase_orders_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_items: {
        Row: {
          created_at: string | null
          description: string | null
          id: string
          name: string
          pricing_item_id: string | null
          quantity: number | null
          quote_id: string
          sync_office: boolean
          total: number | null
          unit_price: number
        }
        Insert: {
          created_at?: string | null
          description?: string | null
          id?: string
          name: string
          pricing_item_id?: string | null
          quantity?: number | null
          quote_id: string
          sync_office?: boolean
          total?: number | null
          unit_price: number
        }
        Update: {
          created_at?: string | null
          description?: string | null
          id?: string
          name?: string
          pricing_item_id?: string | null
          quantity?: number | null
          quote_id?: string
          sync_office?: boolean
          total?: number | null
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "quote_items_pricing_item_id_fkey"
            columns: ["pricing_item_id"]
            isOneToOne: false
            referencedRelation: "pricing_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_items_quote_id_fkey"
            columns: ["quote_id"]
            isOneToOne: false
            referencedRelation: "quotes"
            referencedColumns: ["id"]
          },
        ]
      }
      quotes: {
        Row: {
          created_at: string | null
          created_by: string | null
          customer_id: string
          description: string | null
          id: string
          job_id: string | null
          notes: string | null
          quote_number: number
          site_id: string | null
          status: string
          subtotal: number | null
          sync_office: boolean
          tax_amount: number | null
          tax_rate: number | null
          title: string
          total: number | null
          updated_at: string | null
          valid_until: string | null
          xero_quote_id: string | null
        }
        Insert: {
          created_at?: string | null
          created_by?: string | null
          customer_id: string
          description?: string | null
          id?: string
          job_id?: string | null
          notes?: string | null
          quote_number?: number
          site_id?: string | null
          status?: string
          subtotal?: number | null
          sync_office?: boolean
          tax_amount?: number | null
          tax_rate?: number | null
          title: string
          total?: number | null
          updated_at?: string | null
          valid_until?: string | null
          xero_quote_id?: string | null
        }
        Update: {
          created_at?: string | null
          created_by?: string | null
          customer_id?: string
          description?: string | null
          id?: string
          job_id?: string | null
          notes?: string | null
          quote_number?: number
          site_id?: string | null
          status?: string
          subtotal?: number | null
          sync_office?: boolean
          tax_amount?: number | null
          tax_rate?: number | null
          title?: string
          total?: number | null
          updated_at?: string | null
          valid_until?: string | null
          xero_quote_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quotes_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_site_id_fkey"
            columns: ["site_id"]
            isOneToOne: false
            referencedRelation: "sites"
            referencedColumns: ["id"]
          },
        ]
      }
      sites: {
        Row: {
          address_line1: string
          address_line2: string | null
          created_at: string | null
          customer_id: string
          geofence_radius_m: number | null
          geocode_attempted_at: string | null
          id: string
          is_active: boolean
          location_set_at: string | null
          location_set_by: string | null
          name: string
          notes: string | null
          postcode: string
          simpro_site_id: number | null
          site_lat: number | null
          site_lng: number | null
          state: string
          suburb: string
          sync_backflow: boolean
          updated_at: string | null
        }
        Insert: {
          address_line1: string
          address_line2?: string | null
          created_at?: string | null
          customer_id: string
          geofence_radius_m?: number | null
          geocode_attempted_at?: string | null
          id?: string
          is_active?: boolean
          location_set_at?: string | null
          location_set_by?: string | null
          name: string
          notes?: string | null
          postcode: string
          simpro_site_id?: number | null
          site_lat?: number | null
          site_lng?: number | null
          state: string
          suburb: string
          sync_backflow?: boolean
          updated_at?: string | null
        }
        Update: {
          address_line1?: string
          address_line2?: string | null
          created_at?: string | null
          customer_id?: string
          geofence_radius_m?: number | null
          geocode_attempted_at?: string | null
          id?: string
          is_active?: boolean
          location_set_at?: string | null
          location_set_by?: string | null
          name?: string
          notes?: string | null
          postcode?: string
          simpro_site_id?: number | null
          site_lat?: number | null
          site_lng?: number | null
          state?: string
          suburb?: string
          sync_backflow?: boolean
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sites_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_cost_profiles: {
        Row: {
          annual_salary: number | null
          billable: boolean | null
          pay_basis: string
          phone_annual: number | null
          productive_hours_override: number | null
          tools_annual: number | null
          training_annual: number | null
          vehicle_annual: number | null
          workers_comp_class: string | null
          xero_employee_id: string | null
          annual_fixed_oncosts: number
          charge_out_rate: number | null
          hourly_rate: number
          leave_loading_rate: number
          staff_id: string
          super_rate: number
          target_hours_per_week: number
          trade_level: string
          updated_at: string | null
          updated_by: string | null
          workers_comp_rate: number
        }
        Insert: {
          annual_salary?: number | null
          billable?: boolean | null
          pay_basis?: string
          phone_annual?: number | null
          productive_hours_override?: number | null
          tools_annual?: number | null
          training_annual?: number | null
          vehicle_annual?: number | null
          workers_comp_class?: string | null
          xero_employee_id?: string | null
          annual_fixed_oncosts?: number
          charge_out_rate?: number | null
          hourly_rate?: number
          leave_loading_rate?: number
          staff_id: string
          super_rate?: number
          target_hours_per_week?: number
          trade_level?: string
          updated_at?: string | null
          updated_by?: string | null
          workers_comp_rate?: number
        }
        Update: {
          annual_salary?: number | null
          billable?: boolean | null
          pay_basis?: string
          phone_annual?: number | null
          productive_hours_override?: number | null
          tools_annual?: number | null
          training_annual?: number | null
          vehicle_annual?: number | null
          workers_comp_class?: string | null
          xero_employee_id?: string | null
          annual_fixed_oncosts?: number
          charge_out_rate?: number | null
          hourly_rate?: number
          leave_loading_rate?: number
          staff_id?: string
          super_rate?: number
          target_hours_per_week?: number
          trade_level?: string
          updated_at?: string | null
          updated_by?: string | null
          workers_comp_rate?: number
        }
        Relationships: [
          {
            foreignKeyName: "staff_cost_profiles_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_cost_profiles_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_leave_balances: {
        Row: {
          as_of: string
          hours: number
          imported_by: string | null
          leave_name: string
          leave_type: string
          staff_id: string
          updated_at: string
          xero_leave_type_id: string
        }
        Insert: {
          as_of?: string
          hours: number
          imported_by?: string | null
          leave_name: string
          leave_type?: string
          staff_id: string
          updated_at?: string
          xero_leave_type_id: string
        }
        Update: {
          as_of?: string
          hours?: number
          imported_by?: string | null
          leave_name?: string
          leave_type?: string
          staff_id?: string
          updated_at?: string
          xero_leave_type_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_leave_balances_imported_by_fkey"
            columns: ["imported_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_leave_balances_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      schedule_settings: {
        Row: {
          id: boolean
          leave_type_visible_to: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          id?: boolean
          leave_type_visible_to?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: boolean
          leave_type_visible_to?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      staff_departures: {
        Row: {
          left_at: string
          staff_id: string
        }
        Insert: {
          left_at?: string
          staff_id: string
        }
        Update: {
          left_at?: string
          staff_id?: string
        }
        Relationships: []
      }
      staff_licences: {
        Row: {
          classes: string[]
          created_at: string
          created_by: string | null
          custom_name: string | null
          expiry_date: string | null
          issued_on: string | null
          issuer: string | null
          id: string
          licence_number: string | null
          licence_type: string
          photo_path: string | null
          reminder_days_sent: number | null
          reminder_expiry: string | null
          staff_id: string
          updated_at: string
          verified_at: string | null
          verified_by: string | null
        }
        Insert: {
          classes?: string[]
          created_at?: string
          created_by?: string | null
          custom_name?: string | null
          expiry_date?: string | null
          issued_on?: string | null
          issuer?: string | null
          id?: string
          licence_number?: string | null
          licence_type: string
          photo_path?: string | null
          reminder_days_sent?: number | null
          reminder_expiry?: string | null
          staff_id: string
          updated_at?: string
          verified_at?: string | null
          verified_by?: string | null
        }
        Update: {
          classes?: string[]
          created_at?: string
          created_by?: string | null
          custom_name?: string | null
          expiry_date?: string | null
          issued_on?: string | null
          issuer?: string | null
          id?: string
          licence_number?: string | null
          licence_type?: string
          photo_path?: string | null
          reminder_days_sent?: number | null
          reminder_expiry?: string | null
          staff_id?: string
          updated_at?: string
          verified_at?: string | null
          verified_by?: string | null
        }
        Relationships: []
      }
      staff_leave: {
        Row: {
          xero_leave_application_id: string | null
          created_at: string | null
          created_by: string | null
          end_date: string
          hours: number
          id: string
          leave_type: string
          notes: string | null
          staff_id: string
          start_date: string
          start_time: string | null
          unpaid: boolean
          end_time: string | null
        }
        Insert: {
          xero_leave_application_id?: string | null
          created_at?: string | null
          created_by?: string | null
          end_date: string
          hours: number
          id?: string
          leave_type: string
          notes?: string | null
          staff_id: string
          start_date: string
          start_time?: string | null
          unpaid?: boolean
          end_time?: string | null
        }
        Update: {
          xero_leave_application_id?: string | null
          created_at?: string | null
          created_by?: string | null
          end_date?: string
          hours?: number
          id?: string
          leave_type?: string
          notes?: string | null
          staff_id?: string
          start_date?: string
          start_time?: string | null
          unpaid?: boolean
          end_time?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "staff_leave_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_leave_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      supplier_invoices: {
        Row: {
          amount_ex_gst: number | null
          costed_at: string | null
          costed_by: string | null
          created_at: string
          doc_kind: string | null
          duplicate_of: string | null
          extracted: Json | null
          file_name: string
          file_sha256: string
          gst_amount: number | null
          id: string
          index_in_file: number
          invoice_date: string | null
          invoice_number: string | null
          job_expense_id: string | null
          job_id: string | null
          job_refs: string[]
          po_refs: string[]
          read_error: string | null
          site_text: string | null
          status: string
          storage_path: string
          supplier_abn: string | null
          supplier_name: string | null
          total: number | null
          uploaded_by: string | null
          vendor_order_id: string | null
        }
        Insert: {
          amount_ex_gst?: number | null
          costed_at?: string | null
          costed_by?: string | null
          created_at?: string
          doc_kind?: string | null
          duplicate_of?: string | null
          extracted?: Json | null
          file_name: string
          file_sha256: string
          gst_amount?: number | null
          id?: string
          index_in_file?: number
          invoice_date?: string | null
          invoice_number?: string | null
          job_expense_id?: string | null
          job_id?: string | null
          job_refs?: string[]
          po_refs?: string[]
          read_error?: string | null
          site_text?: string | null
          status?: string
          storage_path: string
          supplier_abn?: string | null
          supplier_name?: string | null
          total?: number | null
          uploaded_by?: string | null
          vendor_order_id?: string | null
        }
        Update: {
          amount_ex_gst?: number | null
          costed_at?: string | null
          costed_by?: string | null
          created_at?: string
          doc_kind?: string | null
          duplicate_of?: string | null
          extracted?: Json | null
          file_name?: string
          file_sha256?: string
          gst_amount?: number | null
          id?: string
          index_in_file?: number
          invoice_date?: string | null
          invoice_number?: string | null
          job_expense_id?: string | null
          job_id?: string | null
          job_refs?: string[]
          po_refs?: string[]
          read_error?: string | null
          site_text?: string | null
          status?: string
          storage_path?: string
          supplier_abn?: string | null
          supplier_name?: string | null
          total?: number | null
          uploaded_by?: string | null
          vendor_order_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "supplier_invoices_costed_by_fkey"
            columns: ["costed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_invoices_duplicate_of_fkey"
            columns: ["duplicate_of"]
            isOneToOne: false
            referencedRelation: "supplier_invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_invoices_job_expense_id_fkey"
            columns: ["job_expense_id"]
            isOneToOne: false
            referencedRelation: "job_expenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_invoices_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_invoices_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_invoices_vendor_order_id_fkey"
            columns: ["vendor_order_id"]
            isOneToOne: false
            referencedRelation: "vendor_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      suppliers: {
        Row: {
          account_number: string | null
          created_at: string | null
          default_cost_centre_id: string | null
          email: string | null
          id: string
          is_active: boolean
          name: string
          phone: string | null
          pin_order: number | null
          updated_at: string | null
          xero_contact_id: string | null
        }
        Insert: {
          account_number?: string | null
          created_at?: string | null
          default_cost_centre_id?: string | null
          email?: string | null
          id?: string
          is_active?: boolean
          name: string
          phone?: string | null
          pin_order?: number | null
          updated_at?: string | null
          xero_contact_id?: string | null
        }
        Update: {
          account_number?: string | null
          created_at?: string | null
          default_cost_centre_id?: string | null
          email?: string | null
          id?: string
          is_active?: boolean
          name?: string
          phone?: string | null
          pin_order?: number | null
          updated_at?: string | null
          xero_contact_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "suppliers_default_cost_centre_id_fkey"
            columns: ["default_cost_centre_id"]
            isOneToOne: false
            referencedRelation: "cost_centres"
            referencedColumns: ["id"]
          },
        ]
      }
      sync_horizon: {
        Row: {
          backflow_cutoff: string
          id: string
          office_cutoff: string
          refreshed_at: string
          tech_cutoff: string
        }
        Insert: {
          backflow_cutoff: string
          id?: string
          office_cutoff: string
          refreshed_at?: string
          tech_cutoff: string
        }
        Update: {
          backflow_cutoff?: string
          id?: string
          office_cutoff?: string
          refreshed_at?: string
          tech_cutoff?: string
        }
        Relationships: []
      }
      time_entries: {
        Row: {
          auto_clocked: boolean | null
          clock_in: string
          clock_in_accuracy: number | null
          clock_in_lat: number | null
          clock_in_lng: number | null
          clock_out: string | null
          clock_out_accuracy: number | null
          clock_out_lat: number | null
          clock_out_lng: number | null
          cost_center_id: string | null
          created_at: string | null
          edited_at: string | null
          edited_by: string | null
          entry_type: string
          hours: number | null
          id: string
          invoice_id: string | null
          job_id: string
          notes: string | null
          rate_override: string | null
          staff_id: string
          sync_office: boolean
          travel_from_job_id: string | null
          variation_id: string | null
        }
        Insert: {
          auto_clocked?: boolean | null
          clock_in?: string
          clock_in_accuracy?: number | null
          clock_in_lat?: number | null
          clock_in_lng?: number | null
          clock_out?: string | null
          clock_out_accuracy?: number | null
          clock_out_lat?: number | null
          clock_out_lng?: number | null
          cost_center_id?: string | null
          created_at?: string | null
          edited_at?: string | null
          edited_by?: string | null
          entry_type?: string
          hours?: number | null
          id?: string
          invoice_id?: string | null
          job_id: string
          notes?: string | null
          rate_override?: string | null
          staff_id: string
          sync_office?: boolean
          travel_from_job_id?: string | null
          variation_id?: string | null
        }
        Update: {
          auto_clocked?: boolean | null
          clock_in?: string
          clock_in_accuracy?: number | null
          clock_in_lat?: number | null
          clock_in_lng?: number | null
          clock_out?: string | null
          clock_out_accuracy?: number | null
          clock_out_lat?: number | null
          clock_out_lng?: number | null
          cost_center_id?: string | null
          created_at?: string | null
          edited_at?: string | null
          edited_by?: string | null
          entry_type?: string
          hours?: number | null
          id?: string
          invoice_id?: string | null
          job_id?: string
          notes?: string | null
          rate_override?: string | null
          staff_id?: string
          sync_office?: boolean
          travel_from_job_id?: string | null
          variation_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "time_entries_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_entries_cost_center_id_fkey"
            columns: ["cost_center_id"]
            isOneToOne: false
            referencedRelation: "po_cost_centers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_entries_cost_center_id_fkey"
            columns: ["cost_center_id"]
            isOneToOne: false
            referencedRelation: "po_cost_centers_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_entries_edited_by_fkey"
            columns: ["edited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_entries_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_entries_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_entries_travel_from_job_id_fkey"
            columns: ["travel_from_job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      time_entry_changes: {
        Row: {
          changed_at: string
          changed_by: string | null
          id: number
          new_row: Json | null
          old_row: Json
          operation: string
          time_entry_id: string
        }
        Insert: {
          changed_at?: string
          changed_by?: string | null
          id?: never
          new_row?: Json | null
          old_row: Json
          operation: string
          time_entry_id: string
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          id?: never
          new_row?: Json | null
          old_row?: Json
          operation?: string
          time_entry_id?: string
        }
        Relationships: []
      }
      variation_cost_links: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          source: string
          source_id: string
          variation_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          source: string
          source_id: string
          variation_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          source?: string
          source_id?: string
          variation_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "variation_cost_links_variation_id_fkey"
            columns: ["variation_id"]
            isOneToOne: false
            referencedRelation: "job_variations"
            referencedColumns: ["id"]
          },
        ]
      }
      variation_types: {
        Row: {
          auto_approve: boolean
          created_at: string | null
          id: string
          is_active: boolean
          name: string
          rate: number
          unit: string
        }
        Insert: {
          auto_approve?: boolean
          created_at?: string | null
          id?: string
          is_active?: boolean
          name: string
          rate?: number
          unit?: string
        }
        Update: {
          auto_approve?: boolean
          created_at?: string | null
          id?: string
          is_active?: boolean
          name?: string
          rate?: number
          unit?: string
        }
        Relationships: []
      }
      vendor_order_credits: {
        Row: {
          amount_ex_gst: number
          created_at: string
          credit_date: string | null
          credit_number: string | null
          entered_by: string | null
          file_path: string | null
          gmail_invoice_id: string | null
          gst_amount: number
          id: string
          vendor_order_id: string
        }
        Insert: {
          amount_ex_gst: number
          created_at?: string
          credit_date?: string | null
          credit_number?: string | null
          entered_by?: string | null
          file_path?: string | null
          gmail_invoice_id?: string | null
          gst_amount?: number
          id?: string
          vendor_order_id: string
        }
        Update: {
          amount_ex_gst?: number
          created_at?: string
          credit_date?: string | null
          credit_number?: string | null
          entered_by?: string | null
          file_path?: string | null
          gmail_invoice_id?: string | null
          gst_amount?: number
          id?: string
          vendor_order_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_order_credits_vendor_order_id_fkey"
            columns: ["vendor_order_id"]
            isOneToOne: false
            referencedRelation: "vendor_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_order_credits_gmail_invoice_id_fkey"
            columns: ["gmail_invoice_id"]
            isOneToOne: true
            referencedRelation: "gmail_supplier_invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_order_credits_entered_by_fkey"
            columns: ["entered_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      vendor_order_items: {
        Row: {
          description: string
          id: string
          quantity: number
          sort_order: number
          vendor_order_id: string
        }
        Insert: {
          description: string
          id?: string
          quantity?: number
          sort_order?: number
          vendor_order_id: string
        }
        Update: {
          description?: string
          id?: string
          quantity?: number
          sort_order?: number
          vendor_order_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_order_items_vendor_order_id_fkey"
            columns: ["vendor_order_id"]
            isOneToOne: false
            referencedRelation: "vendor_orders"
            referencedColumns: ["id"]
          },
        ]
      }
      vendor_orders: {
        Row: {
          amount: number
          cost_center_id: string
          created_at: string | null
          delivered_at: string | null
          delivered_by: string | null
          delivery_address: string | null
          description: string | null
          emailed_at: string | null
          entered_by: string | null
          gst_amount: number
          id: string
          invoice_date: string | null
          invoice_needs_check: boolean
          invoice_number: string | null
          invoice_storage_path: string | null
          job_id: string
          notes: string | null
          order_date: string | null
          order_number: string | null
          po_number: string
          required_by: string | null
          status: string
          supplier_email: string | null
          supplier_id: string | null
          vendor_name: string
          xero_bill_id: string | null
          xero_synced_at: string | null
        }
        Insert: {
          amount?: number
          cost_center_id: string
          created_at?: string | null
          delivered_at?: string | null
          delivered_by?: string | null
          delivery_address?: string | null
          description?: string | null
          emailed_at?: string | null
          entered_by?: string | null
          gst_amount?: number
          id?: string
          invoice_date?: string | null
          invoice_needs_check?: boolean
          invoice_number?: string | null
          invoice_storage_path?: string | null
          job_id: string
          notes?: string | null
          order_date?: string | null
          order_number?: string | null
          po_number?: string
          required_by?: string | null
          status?: string
          supplier_email?: string | null
          supplier_id?: string | null
          vendor_name: string
          xero_bill_id?: string | null
          xero_synced_at?: string | null
        }
        Update: {
          amount?: number
          cost_center_id?: string
          created_at?: string | null
          delivered_at?: string | null
          delivered_by?: string | null
          delivery_address?: string | null
          description?: string | null
          emailed_at?: string | null
          entered_by?: string | null
          gst_amount?: number
          id?: string
          invoice_date?: string | null
          invoice_needs_check?: boolean
          invoice_number?: string | null
          invoice_storage_path?: string | null
          job_id?: string
          notes?: string | null
          order_date?: string | null
          order_number?: string | null
          po_number?: string
          required_by?: string | null
          status?: string
          supplier_email?: string | null
          supplier_id?: string | null
          vendor_name?: string
          xero_bill_id?: string | null
          xero_synced_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "vendor_orders_cost_center_id_fkey"
            columns: ["cost_center_id"]
            isOneToOne: false
            referencedRelation: "po_cost_centers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_orders_cost_center_id_fkey"
            columns: ["cost_center_id"]
            isOneToOne: false
            referencedRelation: "po_cost_centers_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_orders_entered_by_fkey"
            columns: ["entered_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_orders_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      xero_bill_allocations: {
        Row: {
          allocated_at: string
          allocated_by: string | null
          cost_centre_id: string | null
          job_id: string | null
          kind: string
          note: string | null
          xero_invoice_id: string
        }
        Insert: {
          allocated_at?: string
          allocated_by?: string | null
          cost_centre_id?: string | null
          job_id?: string | null
          kind: string
          note?: string | null
          xero_invoice_id: string
        }
        Update: {
          allocated_at?: string
          allocated_by?: string | null
          cost_centre_id?: string | null
          job_id?: string | null
          kind?: string
          note?: string | null
          xero_invoice_id?: string
        }
        Relationships: []
      }
      xero_invoices: {
        Row: {
          amount_due: number
          amount_paid: number
          contact_name: string | null
          currency_code: string | null
          due_date: string | null
          fully_paid_on: string | null
          invoice_date: string | null
          invoice_number: string | null
          reference: string | null
          status: string
          sub_total: number
          synced_at: string
          total: number
          total_tax: number
          type: string
          xero_contact_id: string | null
          xero_invoice_id: string
          xero_updated_at: string | null
        }
        Insert: {
          amount_due?: number
          amount_paid?: number
          contact_name?: string | null
          currency_code?: string | null
          due_date?: string | null
          fully_paid_on?: string | null
          invoice_date?: string | null
          invoice_number?: string | null
          reference?: string | null
          status: string
          sub_total?: number
          synced_at?: string
          total?: number
          total_tax?: number
          type: string
          xero_contact_id?: string | null
          xero_invoice_id: string
          xero_updated_at?: string | null
        }
        Update: {
          amount_due?: number
          amount_paid?: number
          contact_name?: string | null
          currency_code?: string | null
          due_date?: string | null
          fully_paid_on?: string | null
          invoice_date?: string | null
          invoice_number?: string | null
          reference?: string | null
          status?: string
          sub_total?: number
          synced_at?: string
          total?: number
          total_tax?: number
          type?: string
          xero_contact_id?: string | null
          xero_invoice_id?: string
          xero_updated_at?: string | null
        }
        Relationships: []
      }
      xero_payments: {
        Row: {
          account_code: string | null
          amount: number
          payment_date: string | null
          payment_type: string | null
          reference: string | null
          status: string | null
          synced_at: string
          xero_invoice_id: string | null
          xero_payment_id: string
          xero_updated_at: string | null
        }
        Insert: {
          account_code?: string | null
          amount?: number
          payment_date?: string | null
          payment_type?: string | null
          reference?: string | null
          status?: string | null
          synced_at?: string
          xero_invoice_id?: string | null
          xero_payment_id: string
          xero_updated_at?: string | null
        }
        Update: {
          account_code?: string | null
          amount?: number
          payment_date?: string | null
          payment_type?: string | null
          reference?: string | null
          status?: string | null
          synced_at?: string
          xero_invoice_id?: string | null
          xero_payment_id?: string
          xero_updated_at?: string | null
        }
        Relationships: []
      }
      xero_pl_monthly: {
        Row: {
          account_name: string
          amount: number
          month: string
          section: string
          synced_at: string
          xero_account_id: string | null
        }
        Insert: {
          account_name: string
          amount?: number
          month: string
          section: string
          synced_at?: string
          xero_account_id?: string | null
        }
        Update: {
          account_name?: string
          amount?: number
          month?: string
          section?: string
          synced_at?: string
          xero_account_id?: string | null
        }
        Relationships: []
      }
      xero_sync_state: {
        Row: {
          cursor: string | null
          entity: string
          last_error: string | null
          last_rows: number | null
          last_run_at: string | null
        }
        Insert: {
          cursor?: string | null
          entity: string
          last_error?: string | null
          last_rows?: number | null
          last_run_at?: string | null
        }
        Update: {
          cursor?: string | null
          entity?: string
          last_error?: string | null
          last_rows?: number | null
          last_run_at?: string | null
        }
        Relationships: []
      }
      xero_tokens: {
        Row: {
          access_token: string
          created_at: string | null
          default_expense_account_code: string | null
          default_sales_account_code: string | null
          id: string
          refresh_token: string
          tenant_id: string | null
          tenant_name: string | null
          token_expiry: string
          updated_at: string | null
          xero_invoice_last_synced_at: string | null
        }
        Insert: {
          access_token: string
          created_at?: string | null
          default_expense_account_code?: string | null
          default_sales_account_code?: string | null
          id?: string
          refresh_token: string
          tenant_id?: string | null
          tenant_name?: string | null
          token_expiry: string
          updated_at?: string | null
          xero_invoice_last_synced_at?: string | null
        }
        Update: {
          access_token?: string
          created_at?: string | null
          default_expense_account_code?: string | null
          default_sales_account_code?: string | null
          id?: string
          refresh_token?: string
          tenant_id?: string | null
          tenant_name?: string | null
          token_expiry?: string
          updated_at?: string | null
          xero_invoice_last_synced_at?: string | null
        }
        Relationships: []
      }
      // 0145 (draft — added by hand; regenerate after applying).
      hours_gap_director_settings: {
        Row: {
          id: boolean
          on_cost_pct: number
          updated_at: string
        }
        Insert: {
          id?: boolean
          on_cost_pct?: number
          updated_at?: string
        }
        Update: {
          id?: boolean
          on_cost_pct?: number
          updated_at?: string
        }
        Relationships: []
      }
      hours_gap_emails: {
        Row: {
          period_start: string
          sent_at: string
        }
        Insert: {
          period_start: string
          sent_at?: string
        }
        Update: {
          period_start?: string
          sent_at?: string
        }
        Relationships: []
      }
      hours_gap_settings: {
        Row: {
          id: boolean
          flag_pct: number
          updated_at: string
        }
        Insert: {
          id?: boolean
          flag_pct?: number
          updated_at?: string
        }
        Update: {
          id?: boolean
          flag_pct?: number
          updated_at?: string
        }
        Relationships: []
      }
      hours_gap_state: {
        Row: {
          id: boolean
          last_error: string | null
          last_ok_at: string | null
          last_sync_at: string | null
        }
        Insert: {
          id?: boolean
          last_error?: string | null
          last_ok_at?: string | null
          last_sync_at?: string | null
        }
        Update: {
          id?: boolean
          last_error?: string | null
          last_ok_at?: string | null
          last_sync_at?: string | null
        }
        Relationships: []
      }
      non_job_time: {
        Row: {
          clock_in: string
          clock_out: string | null
          code: string
          created_at: string
          id: string
          notes: string | null
          staff_id: string
        }
        Insert: {
          clock_in?: string
          clock_out?: string | null
          code: string
          created_at?: string
          id?: string
          notes?: string | null
          staff_id: string
        }
        Update: {
          clock_in?: string
          clock_out?: string | null
          code?: string
          created_at?: string
          id?: string
          notes?: string | null
          staff_id?: string
        }
        Relationships: []
      }
      time_entry_edits: {
        Row: {
          action: string
          after: Json | null
          before: Json
          edited_at: string
          edited_by: string | null
          id: number
          row_id: string
          staff_id: string | null
          table_name: string
        }
        Insert: {
          action: string
          after?: Json | null
          before: Json
          edited_at?: string
          edited_by?: string | null
          id?: number
          row_id: string
          staff_id?: string | null
          table_name: string
        }
        Update: {
          action?: string
          after?: Json | null
          before?: Json
          edited_at?: string
          edited_by?: string | null
          id?: number
          row_id?: string
          staff_id?: string | null
          table_name?: string
        }
        Relationships: []
      }
      xero_pay_calendars: {
        Row: {
          calendar_type: string
          id: string
          name: string | null
          start_date: string
          synced_at: string
        }
        Insert: {
          calendar_type: string
          id: string
          name?: string | null
          start_date: string
          synced_at?: string
        }
        Update: {
          calendar_type?: string
          id?: string
          name?: string | null
          start_date?: string
          synced_at?: string
        }
        Relationships: []
      }
      xero_pay_runs: {
        Row: {
          calendar_id: string | null
          id: string
          payslips_listed: boolean
          period_end: string
          period_start: string
          status: string
          synced_at: string
        }
        Insert: {
          calendar_id?: string | null
          id: string
          payslips_listed?: boolean
          period_end: string
          period_start: string
          status: string
          synced_at?: string
        }
        Update: {
          calendar_id?: string | null
          id?: string
          payslips_listed?: boolean
          period_end?: string
          period_start?: string
          status?: string
          synced_at?: string
        }
        Relationships: []
      }
      xero_payroll_employees: {
        Row: {
          calendar_id: string | null
          email: string | null
          first_name: string | null
          id: string
          is_current: boolean
          last_name: string | null
          match_how: string | null
          staff_id: string | null
          synced_at: string
        }
        Insert: {
          calendar_id?: string | null
          email?: string | null
          first_name?: string | null
          id: string
          is_current?: boolean
          last_name?: string | null
          match_how?: string | null
          staff_id?: string | null
          synced_at?: string
        }
        Update: {
          calendar_id?: string | null
          email?: string | null
          first_name?: string | null
          id?: string
          is_current?: boolean
          last_name?: string | null
          match_how?: string | null
          staff_id?: string | null
          synced_at?: string
        }
        Relationships: []
      }
      xero_payslip_hours: {
        Row: {
          fetched: boolean
          holiday_hours: number
          leave_hours: number
          other_hours: number
          pay_run_id: string
          payslip_id: string
          synced_at: string
          work_hours: number
          xero_employee_id: string
        }
        Insert: {
          fetched?: boolean
          holiday_hours?: number
          leave_hours?: number
          other_hours?: number
          pay_run_id: string
          payslip_id: string
          synced_at?: string
          work_hours?: number
          xero_employee_id: string
        }
        Update: {
          fetched?: boolean
          holiday_hours?: number
          leave_hours?: number
          other_hours?: number
          pay_run_id?: string
          payslip_id?: string
          synced_at?: string
          work_hours?: number
          xero_employee_id?: string
        }
        Relationships: []
      }
      xero_timesheet_hours: {
        Row: {
          holiday_hours: number
          leave_hours: number
          other_hours: number
          status: string
          synced_at: string
          timesheet_id: string
          work_date: string
          work_hours: number
          xero_employee_id: string
        }
        Insert: {
          holiday_hours?: number
          leave_hours?: number
          other_hours?: number
          status: string
          synced_at?: string
          timesheet_id: string
          work_date: string
          work_hours?: number
          xero_employee_id: string
        }
        Update: {
          holiday_hours?: number
          leave_hours?: number
          other_hours?: number
          status?: string
          synced_at?: string
          timesheet_id?: string
          work_date?: string
          work_hours?: number
          xero_employee_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      job_variations_public: {
        Row: {
          approved_at: string | null
          attachment_file_name: string | null
          attachment_storage_path: string | null
          created_at: string | null
          custom_name: string | null
          description: string | null
          id: string | null
          invoice_id: string | null
          job_id: string | null
          logged_at: string | null
          logged_by: string | null
          photo_storage_path: string | null
          quantity: number | null
          status: string | null
          unit: string | null
          variation_type_id: string | null
        }
        Insert: {
          approved_at?: string | null
          attachment_file_name?: string | null
          attachment_storage_path?: string | null
          created_at?: string | null
          custom_name?: string | null
          description?: string | null
          id?: string | null
          invoice_id?: string | null
          job_id?: string | null
          logged_at?: string | null
          logged_by?: string | null
          photo_storage_path?: string | null
          quantity?: number | null
          status?: string | null
          unit?: string | null
          variation_type_id?: string | null
        }
        Update: {
          approved_at?: string | null
          attachment_file_name?: string | null
          attachment_storage_path?: string | null
          created_at?: string | null
          custom_name?: string | null
          description?: string | null
          id?: string | null
          invoice_id?: string | null
          job_id?: string | null
          logged_at?: string | null
          logged_by?: string | null
          photo_storage_path?: string | null
          quantity?: number | null
          status?: string | null
          unit?: string | null
          variation_type_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_variations_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_variations_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_variations_logged_by_fkey"
            columns: ["logged_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_variations_variation_type_id_fkey"
            columns: ["variation_type_id"]
            isOneToOne: false
            referencedRelation: "variation_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_variations_variation_type_id_fkey"
            columns: ["variation_type_id"]
            isOneToOne: false
            referencedRelation: "variation_types_public"
            referencedColumns: ["id"]
          },
        ]
      }
      po_cost_centers_public: {
        Row: {
          allocated_hours: number | null
          code: string | null
          completed_at: string | null
          created_at: string | null
          id: string | null
          name: string | null
          po_id: string | null
          sort_order: number | null
        }
        Insert: {
          allocated_hours?: number | null
          code?: string | null
          completed_at?: string | null
          created_at?: string | null
          id?: string | null
          name?: string | null
          po_id?: string | null
          sort_order?: number | null
        }
        Update: {
          allocated_hours?: number | null
          code?: string | null
          completed_at?: string | null
          created_at?: string | null
          id?: string | null
          name?: string | null
          po_id?: string | null
          sort_order?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "po_cost_centers_po_id_fkey"
            columns: ["po_id"]
            isOneToOne: false
            referencedRelation: "purchase_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "po_cost_centers_po_id_fkey"
            columns: ["po_id"]
            isOneToOne: false
            referencedRelation: "purchase_orders_public"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_orders_public: {
        Row: {
          client_reference: string | null
          created_at: string | null
          id: string | null
          job_id: string | null
          po_number: string | null
          total_hours: number | null
        }
        Insert: {
          client_reference?: string | null
          created_at?: string | null
          id?: string | null
          job_id?: string | null
          po_number?: string | null
          total_hours?: number | null
        }
        Update: {
          client_reference?: string | null
          created_at?: string | null
          id?: string | null
          job_id?: string | null
          po_number?: string | null
          total_hours?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "purchase_orders_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      variation_types_public: {
        Row: {
          auto_approve: boolean | null
          created_at: string | null
          id: string | null
          is_active: boolean | null
          name: string | null
          unit: string | null
        }
        Insert: {
          auto_approve?: boolean | null
          created_at?: string | null
          id?: string | null
          is_active?: boolean | null
          name?: string | null
          unit?: string | null
        }
        Update: {
          auto_approve?: boolean | null
          created_at?: string | null
          id?: string | null
          is_active?: boolean | null
          name?: string | null
          unit?: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      apply_invoice_hours: {
        Args: { p_invoice_id: string; p_lines: Json }
        Returns: Json
      }
      check_login_lockout: { Args: { p_user_id: string }; Returns: Json }
      clear_login_lockout: { Args: { p_user_id: string }; Returns: undefined }
      consume_rate_limit: {
        Args: {
          p_bucket: string
          p_max: number
          p_user_id: string
          p_window_seconds: number
        }
        Returns: boolean
      }
      issue_invoice_credit_note: {
        Args: { p_lines: Json; p_lower_po?: boolean; p_note: Json }
        Returns: string
      }
      save_job_template: {
        Args: { p_lines: Json; p_template: Json }
        Returns: string
      }
      hook_password_verification_attempt: {
        Args: { event: Json }
        Returns: Json
      }
      is_admin: { Args: { uid: string }; Returns: boolean }
      is_office_or_admin: { Args: { uid: string }; Returns: boolean }
      is_limited_account: { Args: never; Returns: boolean }
      limited_account_can_see_customer: {
        Args: { p_customer_id: string }
        Returns: boolean
      }
      limited_account_can_see_site: { Args: { p_site_id: string }; Returns: boolean }
      reapply_time_entries_grants: { Args: never; Returns: undefined }
      record_login_failure: { Args: { p_user_id: string }; Returns: Json }
      replace_google_tokens: {
        Args: {
          p_access_token: string
          p_google_email: string
          p_refresh_token: string
          p_token_expiry: string
        }
        Returns: undefined
      }
      replace_line_items: {
        Args: { p_items: Json; p_parent_id: string; p_table: string }
        Returns: number
      }
      replace_xero_tokens: {
        Args: {
          p_access_token: string
          p_refresh_token: string
          p_tenant_id: string
          p_tenant_name: string
          p_token_expiry: string
        }
        Returns: undefined
      }
      set_job_assignments: {
        Args: { p_job_id: string; p_staff_ids: string[] }
        Returns: {
          staff_id: string
        }[]
      }
      storage_object_is_money_document: {
        Args: { object_name: string }
        Returns: boolean
      }
      user_can_manage_job: { Args: { job_id_text: string }; Returns: boolean }
      // 0145 (draft — added by hand).
      is_director_caller: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      hours_gap_costs: {
        Args: Record<PropertyKey, never>
        Returns: { staff_id: string; hourly: number; on_cost_pct: number }[]
      }
      schedule_leave: {
        Args: { p_from: string; p_to: string }
        Returns: {
          id: string | null
          staff_id: string
          start_date: string
          end_date: string
          hours: number | null
          start_time: string | null
          end_time: string | null
          leave_type: string | null
        }[]
      }
    }
    Enums: {
      [_ in never]: never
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
    Enums: {},
  },
} as const
