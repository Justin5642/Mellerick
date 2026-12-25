// GENERATED FILE — do not edit by hand.
// Regenerate: node mobile/scripts/generate-powersync-schema.mjs
//
// The device-side SQLite schema, derived from the DEPLOYED sync streams
// (mobile/powersync/sync-streams.yaml) and the live Postgres column types.
//
// SECURITY NOTE — read before assuming this file enforces the money contract:
// this schema is the UNION of every stream, so money columns DO appear here
// (e.g. job_variations.rate). That is not a leak: a technician matches only
// the rate-stripped tech streams, so those columns stay NULL on their device,
// and the office streams yield them zero rows. The guarantee is "no money
// VALUES for a technician", not "no money columns in the schema".
//
// Numeric columns are declared `real` so local reads return JS numbers,
// matching what the Supabase/PostgREST fallback returns.
//
// Indexes are merged from mobile/powersync/device-indexes.js (hand-maintained,
// so regeneration keeps them). Add or change one there, then regenerate.

import { column, Schema, Table } from '@powersync/common';

const backflow_devices = new Table({
  // id (text) is implicit
  customer_id: column.text,
  site_id: column.text,
  water_authority: column.text,
  device_type: column.text,
  protection_type: column.text,
  make: column.text,
  model: column.text,
  serial_number: column.text,
  size_mm: column.real,
  location_description: column.text,
  water_authority_property_number: column.text,
  water_meter_number: column.text,
  fire_service_meter_number: column.text,
  address_line1: column.text,
  suburb: column.text,
  postcode: column.text,
  test_frequency_months: column.real,
  is_active: column.integer,
  notes: column.text,
  created_by: column.text,
  created_at: column.text,
  updated_at: column.text,
});

const backflow_tests = new Table({
  // id (text) is implicit
  device_id: column.text,
  job_id: column.text,
  test_type: column.text,
  test_date: column.text,
  result: column.text,
  tester_name: column.text,
  tested_by: column.text,
  submitted_to_water_authority_at: column.text,
  certificate_storage_path: column.text,
  created_at: column.text,
}, {
  indexes: {
    device: ['device_id'],
  },
});

const customers = new Table({
  // id (text) is implicit
  name: column.text,
  email: column.text,
  phone: column.text,
  mobile: column.text,
  company: column.text,
  abn: column.text,
  notes: column.text,
  is_active: column.integer,
  is_favorite: column.integer,
});

const equipment = new Table({
  // id (text) is implicit
  name: column.text,
  category: column.text,
  registration: column.text,
  is_active: column.integer,
  purchase_cost: column.real,
  purchase_date: column.text,
  estimated_life_years: column.real,
  insurance_annual: column.real,
  maintenance_annual: column.real,
  registration_annual: column.real,
  other_annual_costs: column.real,
  fuel_cost_per_hour: column.real,
  target_hours_per_year: column.real,
  notes: column.text,
  created_at: column.text,
  updated_at: column.text,
  updated_by: column.text,
  assigned_to: column.text,
  cost_per_load: column.real,
  day_rate: column.real,
});

const equipment_expenses = new Table({
  // id (text) is implicit
  equipment_id: column.text,
  category: column.text,
  supplier_name: column.text,
  description: column.text,
  invoice_number: column.text,
  expense_date: column.text,
  amount: column.real,
  gst_amount: column.real,
  receipt_storage_path: column.text,
  logged_by: column.text,
  created_at: column.text,
}, {
  indexes: {
    equipment: ['equipment_id'],
  },
});

const equipment_usage_log = new Table({
  // id (text) is implicit
  equipment_id: column.text,
  job_id: column.text,
  usage_date: column.text,
  hours: column.real,
  notes: column.text,
  logged_by: column.text,
  created_at: column.text,
  sync_office: column.integer,
  cost_center_id: column.text,
  loads: column.integer,
  days: column.integer,
}, {
  indexes: {
    job: ['job_id'],
    equipment_date: ['equipment_id', 'usage_date'],
  },
});

// 0144 (draft — added by hand; the generator needs a linked CLI; regenerate
// after applying): the crew's extra work (tech_extra_work_entries — no outcome
// or decision columns), the materials they used (no docket path, no money) and
// the short pick list.
const extra_work_entries = new Table({
  // id (text) is implicit
  job_id: column.text,
  raised_by: column.text,
  status: column.text,
  note: column.text,
  started_at: column.text,
  finished_at: column.text,
  open_reason: column.text,
  ok_requested_at: column.text,
  ok_answered_at: column.text,
  ok_reply_note: column.text,
  sent_at: column.text,
  created_at: column.text,
  updated_at: column.text,
}, {
  indexes: {
    job: ['job_id'],
  },
});

const extra_work_material_options = new Table({
  // id (text) is implicit
  name: column.text,
  unit: column.text,
  sort_order: column.integer,
  is_active: column.integer,
});

const extra_work_materials = new Table({
  // id (text) is implicit
  entry_id: column.text,
  job_id: column.text,
  option_id: column.text,
  name: column.text,
  quantity: column.real,
  unit: column.text,
  created_by: column.text,
  created_at: column.text,
}, {
  indexes: {
    job: ['job_id'],
  },
});

const inventory = new Table({
  // id (text) is implicit
  name: column.text,
  sku: column.text,
  description: column.text,
  category: column.text,
  unit: column.text,
  quantity_on_hand: column.real,
  reorder_level: column.real,
  unit_cost: column.real,
  unit_sell: column.real,
  supplier: column.text,
  is_active: column.integer,
  created_at: column.text,
  updated_at: column.text,
});

const invoice_items = new Table({
  // id (text) is implicit
  invoice_id: column.text,
  pricing_item_id: column.text,
  name: column.text,
  description: column.text,
  quantity: column.real,
  unit_price: column.real,
  total: column.real,
  created_at: column.text,
  sync_office: column.integer,
  source: column.text,
}, {
  indexes: {
    invoice: ['invoice_id'],
  },
});

const invoices = new Table({
  // id (text) is implicit
  invoice_number: column.integer,
  customer_id: column.text,
  job_id: column.text,
  quote_id: column.text,
  title: column.text,
  status: column.text,
  subtotal: column.real,
  tax_rate: column.real,
  tax_amount: column.real,
  total: column.real,
  amount_paid: column.real,
  due_date: column.text,
  paid_at: column.text,
  notes: column.text,
  xero_invoice_id: column.text,
  created_by: column.text,
  created_at: column.text,
  updated_at: column.text,
  work_description: column.text,
  sync_office: column.integer,
  customer_po: column.text,
  is_progress_claim: column.integer,
  claim_number: column.integer,
  claim_contract_value: column.real,
  claim_previous: column.real,
  contact_name: column.text,
  site_id: column.text,
}, {
  indexes: {
    customer: ['customer_id'],
    created: ['created_at'],
  },
});

const job_assignments = new Table({
  // id (text) is implicit
  job_id: column.text,
  staff_id: column.text,
  assigned_by: column.text,
  created_at: column.text,
}, {
  indexes: {
    staff: ['staff_id'],
  },
});

const job_bookings = new Table({
  // id (text) is implicit
  job_id: column.text,
  staff_id: column.text,
  cost_center_id: column.text,
  starts_at: column.text,
  ends_at: column.text,
  daily: column.integer,
  all_day: column.integer,
  google_event_id: column.text,
  created_by: column.text,
  created_at: column.text,
  updated_at: column.text,
  sync_office: column.integer,
  // 0109 (DRAFT): added by hand, as the generator emits it once applied.
  note: column.text,
  // 0118 (DRAFT): added by hand, as the generator emits it once applied
  // (office_job_bookings is job_bookings.*; tech_job_bookings lists its columns
  // and does not carry it).
  clock_entry_id: column.text,
  // 0121 (applied 2026-11-27): "Didn't make it" — added by hand, as the generator emits it
  // once applied. tech_job_bookings lists missed_at / missed_reason /
  // missed_note (not missed_by); office_job_bookings is job_bookings.*.
  missed_at: column.text,
  missed_by: column.text,
  missed_reason: column.text,
  missed_note: column.text,
  // 0131 (DRAFT): rework for a mistake — added by hand; office_job_bookings is
  // job_bookings.*, tech_job_bookings doesn't name it.
  mistake_id: column.text,
  // 0140 (DRAFT — added by hand; regenerate after applying): repair visit and
  // the variation the booking is for. tech_job_bookings lists both.
  is_repair: column.integer,
  variation_id: column.text,
}, {
  indexes: {
    job_start: ['job_id', 'starts_at'],
    staff: ['staff_id'],
  },
});

const job_expenses = new Table({
  // id (text) is implicit
  job_id: column.text,
  supplier_name: column.text,
  category: column.text,
  description: column.text,
  invoice_number: column.text,
  invoice_date: column.text,
  amount: column.real,
  gst_amount: column.real,
  receipt_storage_path: column.text,
  entered_by: column.text,
  created_at: column.text,
  xero_bill_id: column.text,
  xero_synced_at: column.text,
  cost_center_id: column.text,
  sync_office: column.integer,
}, {
  indexes: {
    job: ['job_id'],
  },
});

const job_items = new Table({
  // id (text) is implicit
  job_id: column.text,
  pricing_item_id: column.text,
  name: column.text,
  description: column.text,
  quantity: column.real,
  unit_price: column.real,
  total: column.real,
  created_at: column.text,
  source: column.text,
  staff_id: column.text,
  time_entry_id: column.text,
  sync_office: column.integer,
}, {
  indexes: {
    job: ['job_id'],
  },
});

const job_notes = new Table({
  // id (text) is implicit
  job_id: column.text,
  author_id: column.text,
  content: column.text,
  created_at: column.text,
  source: column.text,
  sync_office: column.integer,
}, {
  indexes: {
    author: ['author_id'],
  },
});

const job_photos = new Table({
  // id (text) is implicit
  job_id: column.text,
  uploaded_by: column.text,
  storage_path: column.text,
  caption: column.text,
  photo_type: column.text,
  created_at: column.text,
  simpro_file_id: column.text,
  sync_office: column.integer,
  vendor_order_id: column.text,
  // 0116 (draft): the photo's folder. Added by hand (the generator needs a linked CLI).
  folder: column.text,
  // 0144 (draft — added by hand; regenerate after applying): the extra work a before / after photo is for.
  extra_work_id: column.text,
}, {
  indexes: {
    job: ['job_id'],
  },
});

const job_stage_notes = new Table({
  // id (text) is implicit
  job_id: column.text,
  stage: column.text,
  author_id: column.text,
  content: column.text,
  created_at: column.text,
  sync_office: column.integer,
}, {
  indexes: {
    job_created: ['job_id', 'created_at'],
  },
});

const job_variations = new Table({
  // id (text) is implicit
  job_id: column.text,
  variation_type_id: column.text,
  custom_name: column.text,
  description: column.text,
  quantity: column.real,
  unit: column.text,
  rate: column.real,
  total_amount: column.real,
  photo_storage_path: column.text,
  status: column.text,
  logged_by: column.text,
  logged_at: column.text,
  approved_by: column.text,
  approved_at: column.text,
  admin_notes: column.text,
  created_at: column.text,
  invoice_id: column.text,
  attachment_storage_path: column.text,
  attachment_file_name: column.text,
  // 0120 (draft — added by hand; regenerate after applying): office stream job_variations.*
  is_hourly: column.integer,
  // 0140 (DRAFT — added by hand): the builder's PO for the variation (office stream only)
  builder_po_number: column.text,
  sync_office: column.integer,
  // 0144 (draft — added by hand; regenerate after applying): office stream job_variations.*
  extra_work_id: column.text,
  estimated_cost_ex_gst: column.real,
  client_approved_name: column.text,
  client_approved_at: column.text,
  client_approval_method: column.text,
  client_approval_doc_path: column.text,
}, {
  indexes: {
    job: ['job_id'],
  },
});

const jobs = new Table({
  // id (text) is implicit
  job_number: column.integer,
  customer_id: column.text,
  site_id: column.text,
  assigned_to: column.text,
  title: column.text,
  description: column.text,
  status: column.text,
  priority: column.text,
  job_type: column.text,
  scheduled_start: column.text,
  scheduled_end: column.text,
  actual_start: column.text,
  actual_end: column.text,
  google_event_id: column.text,
  notes: column.text,
  completion_notes: column.text,
  created_by: column.text,
  created_at: column.text,
  updated_at: column.text,
  admin_status: column.text,
  admin_notes: column.text,
  simpro_job_id: column.integer,
  overtime_reason: column.text,
  overtime_category: column.text,
  overtime_logged_by: column.text,
  overtime_logged_at: column.text,
  voice_report_storage_path: column.text,
  voice_report_transcript: column.text,
  voice_report_recorded_by: column.text,
  voice_report_recorded_at: column.text,
  ready_to_invoice: column.integer,
  scheduled_cost_center_id: column.text,
  todo_listed_at: column.text,
  todo_listed_by: column.text,
  estimated_hours: column.real,
  sync_tech: column.integer,
  sync_office: column.integer,
  schedule_daily: column.integer,
  schedule_all_day: column.integer,
  customer_po: column.text,
  // 0111 (DRAFT, not applied): added by hand, as the generator emits it once applied.
  quarry_included: column.integer,
  // 0122 (applied 2026-11-27): added by hand. tech_jobs streams them (with admin_status).
  sent_back_note: column.text,
  sent_back_at: column.text,
  // 0130 (applied 2026-12-02): added by hand; office_jobs (jobs.*) carries them, tech_jobs doesn't.
  site_contact_name: column.text,
  site_contact_phone: column.text,
}, {
  indexes: {
    assigned_scheduled: ['assigned_to', 'scheduled_start'],
    customer: ['customer_id'],
    created: ['created_at'],
  },
});

const po_cost_centers = new Table({
  // id (text) is implicit
  po_id: column.text,
  name: column.text,
  code: column.text,
  allocated_amount: column.real,
  allocated_hours: column.real,
  sort_order: column.integer,
  created_at: column.text,
  simpro_cost_center_id: column.integer,
  cost_centre_id: column.text,
  completed_at: column.text,
  completed_by: column.text,
}, {
  indexes: {
    po: ['po_id'],
  },
});

const pricing_items = new Table({
  // id (text) is implicit
  name: column.text,
  description: column.text,
  category: column.text,
  pricing_type: column.text,
  unit_price: column.real,
  unit: column.text,
  is_active: column.integer,
  created_at: column.text,
  updated_at: column.text,
});

const profiles = new Table({
  // id (text) is implicit
  full_name: column.text,
  role: column.text,
  is_active: column.integer,
});

const purchase_orders = new Table({
  // id (text) is implicit
  po_number: column.text,
  job_id: column.text,
  client_reference: column.text,
  site_address: column.text,
  site_lat: column.real,
  site_lng: column.real,
  total_value: column.real,
  total_hours: column.real,
  notes: column.text,
  created_at: column.text,
  updated_at: column.text,
  simpro_job_id: column.integer,
}, {
  indexes: {
    job: ['job_id'],
  },
});

const quote_items = new Table({
  // id (text) is implicit
  quote_id: column.text,
  pricing_item_id: column.text,
  name: column.text,
  description: column.text,
  quantity: column.real,
  unit_price: column.real,
  total: column.real,
  created_at: column.text,
  sync_office: column.integer,
}, {
  indexes: {
    quote: ['quote_id'],
  },
});

const quotes = new Table({
  // id (text) is implicit
  quote_number: column.integer,
  customer_id: column.text,
  site_id: column.text,
  job_id: column.text,
  title: column.text,
  description: column.text,
  status: column.text,
  subtotal: column.real,
  tax_rate: column.real,
  tax_amount: column.real,
  total: column.real,
  valid_until: column.text,
  notes: column.text,
  xero_quote_id: column.text,
  created_by: column.text,
  created_at: column.text,
  updated_at: column.text,
  sync_office: column.integer,
}, {
  indexes: {
    customer: ['customer_id'],
    created: ['created_at'],
  },
});

const sites = new Table({
  // id (text) is implicit
  customer_id: column.text,
  name: column.text,
  address_line1: column.text,
  address_line2: column.text,
  suburb: column.text,
  state: column.text,
  postcode: column.text,
  notes: column.text,
  site_lat: column.real,
  site_lng: column.real,
  is_active: column.integer,
  geofence_radius_m: column.integer,
}, {
  indexes: {
    customer: ['customer_id'],
  },
});

const sync_horizon = new Table({
  // id (text) is implicit
  tech_cutoff: column.text,
  office_cutoff: column.text,
  backflow_cutoff: column.text,
  refreshed_at: column.text,
});

const time_entries = new Table({
  // id (text) is implicit
  job_id: column.text,
  staff_id: column.text,
  clock_in: column.text,
  clock_out: column.text,
  hours: column.real,
  notes: column.text,
  auto_clocked: column.integer,
  created_at: column.text,
  entry_type: column.text,
  travel_from_job_id: column.text,
  cost_center_id: column.text,
  edited_by: column.text,
  edited_at: column.text,
  rate_override: column.text,
  sync_office: column.integer,
  clock_in_lat: column.real,
  clock_in_lng: column.real,
  clock_in_accuracy: column.real,
  clock_out_lat: column.real,
  clock_out_lng: column.real,
  clock_out_accuracy: column.real,
  invoice_id: column.text,
  // 0120 (draft — added by hand; regenerate after applying): tech_time_entries lists it, office time_entries.*
  variation_id: column.text,
  // 0144 (draft — added by hand; regenerate after applying): the extra work this time is for.
  extra_work_id: column.text,
}, {
  indexes: {
    job_staff: ['job_id', 'staff_id'],
    staff: ['staff_id'],
  },
});

const variation_types = new Table({
  // id (text) is implicit
  name: column.text,
  unit: column.text,
  auto_approve: column.integer,
  is_active: column.integer,
});

export const AppSchema = new Schema({
  backflow_devices,
  backflow_tests,
  customers,
  equipment,
  equipment_expenses,
  equipment_usage_log,
  extra_work_entries,
  extra_work_material_options,
  extra_work_materials,
  inventory,
  invoice_items,
  invoices,
  job_assignments,
  job_bookings,
  job_expenses,
  job_items,
  job_notes,
  job_photos,
  job_stage_notes,
  job_variations,
  jobs,
  po_cost_centers,
  pricing_items,
  profiles,
  purchase_orders,
  quote_items,
  quotes,
  sites,
  sync_horizon,
  time_entries,
  variation_types,
});

export type Database = (typeof AppSchema)["types"];
