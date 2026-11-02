// Generated from the live Supabase schema via the Supabase MCP
// `generate_typescript_types` tool. To regenerate after a migration: call
// the MCP tool again and replace this file's body. Do not edit by hand.
//
// PENDING REGEN (2026-09-20): rehearsal job/RPC fields are migration-derived;
// regenerate from the migrated deployment. Existing pending additions below.
// PENDING REGEN (2026-07-14): three hand-additions ahead of the
// not-yet-applied migrations — `events` table + `profiles.attribution`
// (20260714000100), `sessions.debited_at` (20260714100000), and
// `speeches.event_date` (20260714120000). Regenerate this file once the
// migrations are applied at integration and this note disappears.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      session_processing_jobs: { Row: { session_id: string; user_id: string; stage: string; status: string; attempt_count: number; available_at: string; lease_token: string | null; lease_expires_at: string | null; last_error_code: string | null; analysis: Json | null; created_at: string; updated_at: string; transcription_started_at: string | null; metrics_ready_at: string | null; coaching_started_at: string | null; completed_at: string | null }; Insert: {session_id:string;user_id:string}; Update: Partial<{ session_id: string; user_id: string; stage: string; status: string; attempt_count: number; available_at: string; lease_token: string | null; lease_expires_at: string | null; last_error_code: string | null; analysis: Json | null; created_at: string; updated_at: string; transcription_started_at: string | null; metrics_ready_at: string | null; coaching_started_at: string | null; completed_at: string | null }>; Relationships: [] }
      demo_usage_buckets: { Row: {bucket_key:string;used:number;expires_at:string}; Insert: {bucket_key:string;used:number;expires_at:string}; Update: {used?:number;expires_at?:string}; Relationships: [] }
      ai_reports: {
        Row: {
          rehearsal: Json | null
          cached_input_tokens: number | null
          created_at: string
          headline: string | null
          id: string
          input_tokens: number | null
          model: string | null
          output_tokens: number | null
          per_section: Json
          prompt_version: number
          provider: string
          raw: Json | null
          session_id: string
          suggested_edits: Json
          summary: string
          user_id: string
        }
        Insert: {
          rehearsal?: Json | null
          cached_input_tokens?: number | null
          created_at?: string
          headline?: string | null
          id?: string
          input_tokens?: number | null
          model?: string | null
          output_tokens?: number | null
          per_section?: Json
          prompt_version?: number
          provider?: string
          raw?: Json | null
          session_id: string
          suggested_edits?: Json
          summary?: string
          user_id: string
        }
        Update: {
          rehearsal?: Json | null
          cached_input_tokens?: number | null
          created_at?: string
          headline?: string | null
          id?: string
          input_tokens?: number | null
          model?: string | null
          output_tokens?: number | null
          per_section?: Json
          prompt_version?: number
          provider?: string
          raw?: Json | null
          session_id?: string
          suggested_edits?: Json
          summary?: string
          user_id?: string
        }
        Relationships: []
      }
      events: {
        Row: {
          anon_id: string | null
          created_at: string
          id: string
          name: string
          props: Json
          user_id: string | null
        }
        Insert: {
          anon_id?: string | null
          created_at?: string
          id?: string
          name: string
          props?: Json
          user_id?: string | null
        }
        Update: {
          anon_id?: string | null
          created_at?: string
          id?: string
          name?: string
          props?: Json
          user_id?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          attribution: Json | null
          created_at: string
          current_period_end: string | null
          display_name: string | null
          email: string
          id: string
          one_shot_speech_id: string | null
          plan: string
          sessions_used: number
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          subscription_status: string | null
          updated_at: string
        }
        Insert: {
          attribution?: Json | null
          created_at?: string
          current_period_end?: string | null
          display_name?: string | null
          email: string
          id: string
          one_shot_speech_id?: string | null
          plan?: string
          sessions_used?: number
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          subscription_status?: string | null
          updated_at?: string
        }
        Update: {
          attribution?: Json | null
          created_at?: string
          current_period_end?: string | null
          display_name?: string | null
          email?: string
          id?: string
          one_shot_speech_id?: string | null
          plan?: string
          sessions_used?: number
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          subscription_status?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      script_versions: {
        Row: {
          created_at: string
          id: string
          parent_version_id: string | null
          speech_id: string
          summary: string | null
          v: number
        }
        Insert: {
          created_at?: string
          id?: string
          parent_version_id?: string | null
          speech_id: string
          summary?: string | null
          v: number
        }
        Update: {
          created_at?: string
          id?: string
          parent_version_id?: string | null
          speech_id?: string
          summary?: string | null
          v?: number
        }
        Relationships: []
      }
      sections: {
        Row: {
          body: string
          created_at: string
          id: string
          name: string
          position: number
          script_version_id: string
          target_seconds: number
        }
        Insert: {
          body?: string
          created_at?: string
          id?: string
          name?: string
          position: number
          script_version_id: string
          target_seconds?: number
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          name?: string
          position?: number
          script_version_id?: string
          target_seconds?: number
        }
        Relationships: []
      }
      section_metrics: {
        Row: {
          actual_seconds: number
          created_at: string
          delta_seconds: number
          filler_count: number
          id: string
          pause_ms_total: number
          position: number
          section_id: string
          session_id: string
          target_seconds: number
          user_id: string
          word_end_idx: number | null
          word_start_idx: number | null
          wpm: number | null
        }
        Insert: {
          actual_seconds: number
          created_at?: string
          delta_seconds: number
          filler_count?: number
          id?: string
          pause_ms_total?: number
          position: number
          section_id: string
          session_id: string
          target_seconds: number
          user_id: string
          word_end_idx?: number | null
          word_start_idx?: number | null
          wpm?: number | null
        }
        Update: {
          actual_seconds?: number
          created_at?: string
          delta_seconds?: number
          filler_count?: number
          id?: string
          pause_ms_total?: number
          position?: number
          section_id?: string
          session_id?: string
          target_seconds?: number
          user_id?: string
          word_end_idx?: number | null
          word_start_idx?: number | null
          wpm?: number | null
        }
        Relationships: []
      }
      sessions: {
        Row: {
          practice_context: Json | null
          audio_analysis: Json | null
          audio_bytes: number | null
          audio_mime: string | null
          audio_path: string | null
          created_at: string
          debited_at: string | null
          duration_ms: number | null
          id: string
          mode: string
          script_version_id: string
          speech_id: string
          status: string
          tags: Json
          updated_at: string
          user_id: string
        }
        Insert: {
          practice_context?: Json | null
          audio_analysis?: Json | null
          audio_bytes?: number | null
          audio_mime?: string | null
          audio_path?: string | null
          created_at?: string
          debited_at?: string | null
          duration_ms?: number | null
          id?: string
          mode?: string
          script_version_id: string
          speech_id: string
          status?: string
          tags?: Json
          updated_at?: string
          user_id: string
        }
        Update: {
          practice_context?: Json | null
          audio_analysis?: Json | null
          audio_bytes?: number | null
          audio_mime?: string | null
          audio_path?: string | null
          created_at?: string
          debited_at?: string | null
          duration_ms?: number | null
          id?: string
          mode?: string
          script_version_id?: string
          speech_id?: string
          status?: string
          tags?: Json
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      speeches: {
        Row: {
          created_at: string
          current_version: number
          event_date: string | null
          id: string
          occasion: string | null
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          current_version?: number
          event_date?: string | null
          id?: string
          occasion?: string | null
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          current_version?: number
          event_date?: string | null
          id?: string
          occasion?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      transcripts: {
        Row: {
          created_at: string
          filler_count: number
          id: string
          language: string | null
          model: string | null
          pause_count: number
          provider: string
          raw: Json | null
          session_id: string
          text: string
          user_id: string
          words: Json
        }
        Insert: {
          created_at?: string
          filler_count?: number
          id?: string
          language?: string | null
          model?: string | null
          pause_count?: number
          provider?: string
          raw?: Json | null
          session_id: string
          text?: string
          user_id: string
          words?: Json
        }
        Update: {
          created_at?: string
          filler_count?: number
          id?: string
          language?: string | null
          model?: string | null
          pause_count?: number
          provider?: string
          raw?: Json | null
          session_id?: string
          text?: string
          user_id?: string
          words?: Json
        }
        Relationships: []
      }
    }
    Views: {
      current_script: {
        Row: {
          body: string | null
          current_version: number | null
          occasion: string | null
          position: number | null
          script_version_id: string | null
          section_id: string | null
          section_name: string | null
          speech_id: string | null
          target_seconds: number | null
          title: string | null
          user_id: string | null
        }
        Relationships: []
      }
      entitlements: {
        Row: {
          current_period_end: string | null
          free_sessions_remaining: number | null
          is_entitled: boolean | null
          one_shot_speech_id: string | null
          plan: string | null
          sessions_used: number | null
          subscription_status: string | null
          user_id: string | null
        }
        Relationships: []
      }
      session_summaries: {
        Row: {
          created_at: string | null
          duration_ms: number | null
          mode: string | null
          script_version_id: string | null
          session_id: string | null
          speech_id: string | null
          status: string | null
          total_actual_seconds: number | null
          total_filler_count: number | null
          total_target_seconds: number | null
          user_id: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      finalize_rehearsal: { Args: {p_session_id:string;p_user_id:string;p_audio_path:string;p_audio_mime:string;p_audio_bytes:number;p_duration_ms:number;p_tags:Json;p_audio_analysis?:Json}; Returns: string }
      enqueue_rehearsal: { Args: {p_session_id:string;p_user_id:string;p_retry?:boolean}; Returns: undefined }
      claim_rehearsal: { Args: {p_session_id?:string}; Returns: { session_id: string; user_id: string; stage: string; status: string; attempt_count: number; available_at: string; lease_token: string | null; lease_expires_at: string | null; last_error_code: string | null; analysis: Json | null; created_at: string; updated_at: string; transcription_started_at: string | null; metrics_ready_at: string | null; coaching_started_at: string | null; completed_at: string | null }[] }
      checkpoint_rehearsal: { Args: {p_session_id:string;p_lease_token:string;p_transcript:Json;p_metrics:Json;p_analysis:Json}; Returns: boolean }
      complete_rehearsal: { Args: {p_session_id:string;p_lease_token:string;p_feedback:Json;p_model:string;p_input_tokens:number;p_output_tokens:number}; Returns: boolean }
      fail_rehearsal: { Args: {p_session_id:string;p_lease_token:string;p_error_code:string;p_retryable:boolean}; Returns: boolean }
      reserve_demo_usage: { Args: {p_ip_hash:string;p_kind?:string}; Returns: boolean }
    }
    Enums: { [_ in never]: never }
    CompositeTypes: { [_ in never]: never }
  }
}
