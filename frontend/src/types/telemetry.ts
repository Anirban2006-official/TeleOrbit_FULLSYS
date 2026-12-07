export type MissionPhase =
  | 'PRE_LAUNCH'
  | 'ASCENT'
  | 'FREE_FALL'
  | 'IMPACT'
  | 'ROVER_NAV'
  | 'MISSION_COMPLETE';

export interface ParserConfig {
  format_mode: 'auto' | 'csv' | 'json' | 'kv' | 'custom_csv';
  accel_unit: 'g' | 'ms2';
  pressure_unit: 'auto' | 'hpa' | 'pa';
  csv_delimiter: string;
  custom_columns: Record<string, number>;
}

export interface RFConfig {
  telemetry_freq_mhz: number;
  telemetry_modulation: string;
  bandwidth_khz: number;
  spreading_factor: number;
  coding_rate: string;
  sync_word: string;
  channel_id: string;
  antenna_type: string;
  video_freq_mhz: number;
  video_channel: string;
  video_antenna_type: string;
  locked_for_mission: boolean;
  interference_log: Array<{
    timestamp: number;
    from_mhz: number;
    to_mhz: number;
    channel: string;
    reason: string;
  }>;
}

export interface GroundStationConfig {
  gs_lat: number;
  gs_lon: number;
  gs_alt_m: number;
  ref_pressure_hpa: number | null;
  egg_shock_warn_g: number;
  egg_shock_crit_g: number;
  rover_arrival_radius_m: number;
  rover_time_limit_s: number;
  drop_alt_min_m: number;
  drop_alt_max_m: number;
  operator_name: string;
  satellite_handler_name: string;
}

export interface TelemetryFrame {
  seq: number;
  received_at: number;
  met_s: number;
  packet_id: number;
  team_id: string;
  mission_time_str: string;
  ax_g: number;
  ay_g: number;
  az_g: number;
  accel_mag_g: number;
  accel_mag_ms2: number;
  lat: number;
  lon: number;
  gps_alt_m: number;
  gps_sats: number;
  gps_fix: boolean;
  gps_hdop: number;
  pressure_hpa: number;
  temperature_c: number;
  battery_v: number | null;
  rssi_dbm: number | null;
  snr_db: number | null;
  onboard_state: string | null;
  rover_heading_deg: number | null;
  rover_speed_ms: number | null;
  baro_alt_m: number;
  vert_vel_ms: number;
  phase: MissionPhase;
  dist_to_gs_m: number | null;
  bearing_to_gs_deg: number | null;
  rover_track_heading_deg: number | null;
  heading_error_deg: number | null;
  rover_dist_traveled_m: number;
  rover_net_progress_m: number;
  rover_elapsed_s: number;
  rover_remaining_s: number;
  raw_line: string;
}

export interface MissionEvent {
  id: string;
  timestamp: number;
  met_s: number;
  severity: 'info' | 'success' | 'warning' | 'critical';
  category: string;
  title: string;
  detail: string;
}

export interface RoverMetrics {
  touchdown_lat: number | null;
  touchdown_lon: number | null;
  initial_dist_to_gs_m: number | null;
  current_dist_to_gs_m: number | null;
  min_dist_to_gs_m: number | null;
  distance_traveled_m: number;
  net_progress_m: number;
  net_progress_pct: number;
  avg_heading_error_deg: number | null;
  current_heading_error_deg: number | null;
  bearing_to_gs_deg: number | null;
  rover_heading_deg: number | null;
  operative_continuity_pct: number;
  active_moving_s: number;
  rover_elapsed_s: number;
  rover_remaining_s: number;
  within_180s_limit: boolean;
  arrived: boolean;
  avg_speed_ms: number;
}

export interface SuccessCriteriaStatus {
  code: string;
  label: string;
  status: 'PENDING' | 'PASS' | 'WARN' | 'FAIL' | 'OPTIONAL';
  detail: string;
}

export interface MissionSummary {
  session_id: string | null;
  team_name: string;
  institution: string;
  contest: string;
  phase: MissionPhase;
  started_at: number | null;
  met_s: number;
  source_connected: boolean;
  source_type: string;
  source_label: string;
  rx_only_compliant: boolean;
  tx_bytes_sent: number;
  packet_count: number;
  malformed_packets: number;
  expected_packets: number;
  packet_loss_pct: number;
  telemetry_rate_hz: number;
  link_alive: boolean;
  seconds_since_last_pkt: number | null;
  interference_alert: boolean;
  ref_pressure_hpa: number | null;
  max_baro_alt_m: number;
  release_alt_m: number | null;
  in_release_window_30_50m: boolean | null;
  free_fall_duration_s: number;
  max_descent_speed_ms: number;
  peak_impact_g: number;
  impact_met_s: number | null;
  egg_impact_status: 'PENDING' | 'NOMINAL' | 'CAUTION' | 'CRITICAL';
  min_temp_c: number | null;
  max_temp_c: number | null;
  min_pressure_hpa: number | null;
  max_pressure_hpa: number | null;
  avg_rssi_dbm: number | null;
  min_rssi_dbm: number | null;
  avg_snr_db: number | null;
  rover: RoverMetrics;
  rf_config: RFConfig;
  gs_config: GroundStationConfig;
  parser_config: ParserConfig;
  egg_post_inspection: 'PENDING' | 'SURVIVED' | 'CRACKED';
  structural_inspection: 'PENDING' | 'INTACT' | 'DAMAGED';
  video_received: boolean;
  video_broadcasted: boolean;
  ram_conclusions: string;
  checklist_state: Record<string, boolean>;
  success_criteria: SuccessCriteriaStatus[];
  events: MissionEvent[];
}

export interface SerialPortInfo {
  device: string;
  description: string;
  hwid: string;
  manufacturer: string | null;
}

export interface SavedSessionInfo {
  session_id: string;
  has_csv: boolean;
  has_jsonl: boolean;
  has_xlsx?: boolean;
  has_video?: boolean;
  video_size_kb?: number;
  size_kb: number;
  created_at: number;
  source_type?: string;
  source_label?: string;
  phase?: MissionPhase;
  packet_count?: number;
  max_baro_alt_m?: number;
  peak_impact_g?: number;
  rover_final_dist_m?: number | null;
  rover_elapsed_s?: number;
  egg_post_inspection?: string;
}

export type ActiveTab =
  | 'mission'
  | 'map'
  | 'analytics'
  | 'video'
  | 'ram'
  | 'setup';
