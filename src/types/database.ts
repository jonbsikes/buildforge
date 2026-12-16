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
    PostgrestVersion: "14.4"
  }
  public: {
    Tables: {
      bank_accounts: {
        Row: {
          account_last_four: string | null
          account_name: string
          account_type: string | null
          bank_name: string
          created_at: string
          id: string
          is_active: boolean
          notes: string | null
        }
        Insert: {
          account_last_four?: string | null
          account_name: string
          account_type?: string | null
          bank_name: string
          created_at?: string
          id?: string
          is_active?: boolean
          notes?: string | null
        }
        Update: {
          account_last_four?: string | null
          account_name?: string
          account_type?: string | null
          bank_name?: string
          created_at?: string
          id?: string
          is_active?: boolean
          notes?: string | null
        }
        Relationships: []
      }
      bank_transactions: {
        Row: {
          balance: number | null
          bank_account_id: string
          category: string | null
          check_ref: string | null
          created_at: string | null
          credit: number | null
          debit: number | null
          description: string
          id: string
          import_hash: string
          match_status: string
          matched_invoice_id: string | null
          matched_journal_entry_id: string | null
          notes: string | null
          transaction_date: string
        }
        Insert: {
          balance?: number | null
          bank_account_id: string
          category?: string | null
          check_ref?: string | null
          created_at?: string | null
          credit?: number | null
          debit?: number | null
          description: string
          id?: string
          import_hash: string
          match_status?: string
          matched_invoice_id?: string | null
          matched_journal_entry_id?: string | null
          notes?: string | null
          transaction_date: string
        }
        Update: {
          balance?: number | null
          bank_account_id?: string
          category?: string | null
          check_ref?: string | null
          created_at?: string | null
          credit?: number | null
          debit?: number | null
          description?: string
          id?: string
          import_hash?: string
          match_status?: string
          matched_invoice_id?: string | null
          matched_journal_entry_id?: string | null
          notes?: string | null
          transaction_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_transactions_bank_account_id_fkey"
            columns: ["bank_account_id"]
            isOneToOne: false
            referencedRelation: "bank_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bank_transactions_matched_invoice_id_fkey"
            columns: ["matched_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bank_transactions_matched_journal_entry_id_fkey"
            columns: ["matched_journal_entry_id"]
            isOneToOne: false
            referencedRelation: "journal_entries"
            referencedColumns: ["id"]
          },
        ]
      }
      build_stages: {
        Row: {
          actual_end_date: string | null
          actual_start_date: string | null
          baseline_end_date: string | null
          baseline_start_date: string | null
          created_at: string
          id: string
          notes: string | null
          planned_end_date: string | null
          planned_start_date: string | null
          project_id: string
          stage_name: string
          stage_number: number
          status: string
          track: string | null
          updated_at: string
        }
        Insert: {
          actual_end_date?: string | null
          actual_start_date?: string | null
          baseline_end_date?: string | null
          baseline_start_date?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          planned_end_date?: string | null
          planned_start_date?: string | null
          project_id: string
          stage_name: string
          stage_number: number
          status?: string
          track?: string | null
          updated_at?: string
        }
        Update: {
          actual_end_date?: string | null
          actual_start_date?: string | null
          baseline_end_date?: string | null
          baseline_start_date?: string | null
          created_at?: string
          id?: string
          notes?: string | null
          planned_end_date?: string | null
          planned_start_date?: string | null
          project_id?: string
          stage_name?: string
          stage_number?: number
          status?: string
          track?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "build_stages_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      chart_of_accounts: {
        Row: {
          account_number: string
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          is_system: boolean
          name: string
          subtype: string | null
          type: string
          user_id: string | null
        }
        Insert: {
          account_number: string
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          is_system?: boolean
          name: string
          subtype?: string | null
          type: string
          user_id?: string | null
        }
        Update: {
          account_number?: string
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          is_system?: boolean
          name?: string
          subtype?: string | null
          type?: string
          user_id?: string | null
        }
        Relationships: []
      }
      contacts: {
        Row: {
          company: string | null
          created_at: string
          email: string | null
          id: string
          name: string
          notes: string | null
          phone: string | null
          type: string
          updated_at: string
          user_id: string
        }
        Insert: {
          company?: string | null
          created_at?: string
          email?: string | null
          id?: string
          name: string
          notes?: string | null
          phone?: string | null
          type?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          company?: string | null
          created_at?: string
          email?: string | null
          id?: string
          name?: string
          notes?: string | null
          phone?: string | null
          type?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      contracts: {
        Row: {
          amount: number
          cost_code_id: string | null
          created_at: string
          description: string
          id: string
          notes: string | null
          project_id: string
          signed_date: string | null
          status: string
          updated_at: string
          vendor_id: string | null
        }
        Insert: {
          amount?: number
          cost_code_id?: string | null
          created_at?: string
          description: string
          id?: string
          notes?: string | null
          project_id: string
          signed_date?: string | null
          status?: string
          updated_at?: string
          vendor_id?: string | null
        }
        Update: {
          amount?: number
          cost_code_id?: string | null
          created_at?: string
          description?: string
          id?: string
          notes?: string | null
          project_id?: string
          signed_date?: string | null
          status?: string
          updated_at?: string
          vendor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contracts_cost_code_id_fkey"
            columns: ["cost_code_id"]
            isOneToOne: false
            referencedRelation: "cost_codes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contracts_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contracts_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      cost_codes: {
        Row: {
          category: Database["public"]["Enums"]["cost_category"]
          code: string
          created_at: string
          gl_account_id: string | null
          id: string
          is_active: boolean
          name: string
          project_type: Database["public"]["Enums"]["project_type"] | null
          sort_order: number | null
          updated_at: string
          user_id: string | null
          wip_treatment: string | null
        }
        Insert: {
          category?: Database["public"]["Enums"]["cost_category"]
          code: string
          created_at?: string
          gl_account_id?: string | null
          id?: string
          is_active?: boolean
          name: string
          project_type?: Database["public"]["Enums"]["project_type"] | null
          sort_order?: number | null
          updated_at?: string
          user_id?: string | null
          wip_treatment?: string | null
        }
        Update: {
          category?: Database["public"]["Enums"]["cost_category"]
          code?: string
          created_at?: string
          gl_account_id?: string | null
          id?: string
          is_active?: boolean
          name?: string
          project_type?: Database["public"]["Enums"]["project_type"] | null
          sort_order?: number | null
          updated_at?: string
          user_id?: string | null
          wip_treatment?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cost_codes_gl_account_id_fkey"
            columns: ["gl_account_id"]
            isOneToOne: false
            referencedRelation: "chart_of_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_applications: {
        Row: {
          amount_applied: number
          applied_at: string
          applied_by: string | null
          credit_id: string
          id: string
          invoice_id: string
        }
        Insert: {
          amount_applied: number
          applied_at?: string
          applied_by?: string | null
          credit_id: string
          id?: string
          invoice_id: string
        }
        Update: {
          amount_applied?: number
          applied_at?: string
          applied_by?: string | null
          credit_id?: string
          id?: string
          invoice_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "credit_applications_credit_id_fkey"
            columns: ["credit_id"]
            isOneToOne: false
            referencedRelation: "vendor_credits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_applications_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          created_at: string
          field_log_id: string | null
          file_name: string
          file_size_kb: number | null
          folder: string
          id: string
          mime_type: string | null
          notes: string | null
          project_id: string | null
          storage_path: string
          uploaded_by: string | null
          vendor_id: string | null
        }
        Insert: {
          created_at?: string
          field_log_id?: string | null
          file_name: string
          file_size_kb?: number | null
          folder?: string
          id?: string
          mime_type?: string | null
          notes?: string | null
          project_id?: string | null
          storage_path: string
          uploaded_by?: string | null
          vendor_id?: string | null
        }
        Update: {
          created_at?: string
          field_log_id?: string | null
          file_name?: string
          file_size_kb?: number | null
          folder?: string
          id?: string
          mime_type?: string | null
          notes?: string | null
          project_id?: string | null
          storage_path?: string
          uploaded_by?: string | null
          vendor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "documents_field_log_id_fkey"
            columns: ["field_log_id"]
            isOneToOne: false
            referencedRelation: "field_logs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      draw_invoices: {
        Row: {
          draw_id: string
          id: string
          invoice_id: string
        }
        Insert: {
          draw_id: string
          id?: string
          invoice_id: string
        }
        Update: {
          draw_id?: string
          id?: string
          invoice_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "draw_invoices_draw_id_fkey"
            columns: ["draw_id"]
            isOneToOne: false
            referencedRelation: "loan_draws"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "draw_invoices_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      field_logs: {
        Row: {
          created_at: string
          created_by: string
          id: string
          log_date: string
          notes: string
          project_id: string
          project_stage_id: string | null
        }
        Insert: {
          created_at?: string
          created_by: string
          id?: string
          log_date?: string
          notes: string
          project_id: string
          project_stage_id?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          log_date?: string
          notes?: string
          project_id?: string
          project_stage_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "field_logs_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      field_todos: {
        Row: {
          created_at: string
          created_by: string
          description: string
          due_date: string | null
          field_log_id: string | null
          id: string
          priority: string
          project_id: string
          resolved_date: string | null
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by: string
          description: string
          due_date?: string | null
          field_log_id?: string | null
          id?: string
          priority?: string
          project_id: string
          resolved_date?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          description?: string
          due_date?: string | null
          field_log_id?: string | null
          id?: string
          priority?: string
          project_id?: string
          resolved_date?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "field_todos_field_log_id_fkey"
            columns: ["field_log_id"]
            isOneToOne: false
            referencedRelation: "field_logs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "field_todos_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      gl_entries: {
        Row: {
          amount: number
          cost_code_id: string | null
          created_at: string
          credit_account: string
          debit_account: string
          description: string
          entry_date: string
          id: string
          loan_id: string | null
          project_id: string | null
          source_id: string | null
          source_type: string
          transaction_group_id: string | null
        }
        Insert: {
          amount: number
          cost_code_id?: string | null
          created_at?: string
          credit_account: string
          debit_account: string
          description: string
          entry_date?: string
          id?: string
          loan_id?: string | null
          project_id?: string | null
          source_id?: string | null
          source_type?: string
          transaction_group_id?: string | null
        }
        Update: {
          amount?: number
          cost_code_id?: string | null
          created_at?: string
          credit_account?: string
          debit_account?: string
          description?: string
          entry_date?: string
          id?: string
          loan_id?: string | null
          project_id?: string | null
          source_id?: string | null
          source_type?: string
          transaction_group_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gl_entries_cost_code_id_fkey"
            columns: ["cost_code_id"]
            isOneToOne: false
            referencedRelation: "cost_codes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gl_entries_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "loans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gl_entries_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      gmail_sync_state: {
        Row: {
          id: number
          last_checked_at: string
          updated_at: string
        }
        Insert: {
          id?: number
          last_checked_at?: string
          updated_at?: string
        }
        Update: {
          id?: number
          last_checked_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      invoice_line_items: {
        Row: {
          amount: number | null
          cost_code: string | null
          created_at: string
          description: string | null
          id: string
          invoice_id: string
          project_id: string | null
        }
        Insert: {
          amount?: number | null
          cost_code?: string | null
          created_at?: string
          description?: string | null
          id?: string
          invoice_id: string
          project_id?: string | null
        }
        Update: {
          amount?: number | null
          cost_code?: string | null
          created_at?: string
          description?: string | null
          id?: string
          invoice_id?: string
          project_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoice_line_items_cost_code_fkey"
            columns: ["cost_code"]
            isOneToOne: false
            referencedRelation: "cost_codes"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "invoice_line_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_line_items_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          ai_confidence: string
          ai_notes: string | null
          amount: number | null
          check_number: string | null
          cleared_date: string | null
          contract_id: string | null
          cost_code_id: string | null
          cost_item_id: string | null
          created_at: string
          direct_cash_payment: boolean
          discount_taken: number
          dispute_reason: string | null
          dispute_resolved_date: string | null
          disputed_amount: number | null
          due_date: string | null
          email_message_id: string | null
          extracted_data: Json | null
          file_name: string | null
          file_path: string | null
          id: string
          invoice_date: string | null
          invoice_number: string | null
          manually_reviewed: boolean
          owner_equity_account_id: string | null
          parent_invoice_id: string | null
          payment_date: string | null
          payment_method: string | null
          payment_type: string | null
          pending_draw: boolean
          processed: boolean
          project_id: string | null
          released_date: string | null
          source: string
          status: string
          total_amount: number | null
          type: string
          updated_at: string
          user_id: string | null
          vendor: string | null
          vendor_id: string | null
          wip_ap_posted: boolean
        }
        Insert: {
          ai_confidence?: string
          ai_notes?: string | null
          amount?: number | null
          check_number?: string | null
          cleared_date?: string | null
          contract_id?: string | null
          cost_code_id?: string | null
          cost_item_id?: string | null
          created_at?: string
          direct_cash_payment?: boolean
          discount_taken?: number
          dispute_reason?: string | null
          dispute_resolved_date?: string | null
          disputed_amount?: number | null
          due_date?: string | null
          email_message_id?: string | null
          extracted_data?: Json | null
          file_name?: string | null
          file_path?: string | null
          id?: string
          invoice_date?: string | null
          invoice_number?: string | null
          manually_reviewed?: boolean
          owner_equity_account_id?: string | null
          parent_invoice_id?: string | null
          payment_date?: string | null
          payment_method?: string | null
          payment_type?: string | null
          pending_draw?: boolean
          processed?: boolean
          project_id?: string | null
          released_date?: string | null
          source?: string
          status?: string
          total_amount?: number | null
          type?: string
          updated_at?: string
          user_id?: string | null
          vendor?: string | null
          vendor_id?: string | null
          wip_ap_posted?: boolean
        }
        Update: {
          ai_confidence?: string
          ai_notes?: string | null
          amount?: number | null
          check_number?: string | null
          cleared_date?: string | null
          contract_id?: string | null
          cost_code_id?: string | null
          cost_item_id?: string | null
          created_at?: string
          direct_cash_payment?: boolean
          discount_taken?: number
          dispute_reason?: string | null
          dispute_resolved_date?: string | null
          disputed_amount?: number | null
          due_date?: string | null
          email_message_id?: string | null
          extracted_data?: Json | null
          file_name?: string | null
          file_path?: string | null
          id?: string
          invoice_date?: string | null
          invoice_number?: string | null
          manually_reviewed?: boolean
          owner_equity_account_id?: string | null
          parent_invoice_id?: string | null
          payment_date?: string | null
          payment_method?: string | null
          payment_type?: string | null
          pending_draw?: boolean
          processed?: boolean
          project_id?: string | null
          released_date?: string | null
          source?: string
          status?: string
          total_amount?: number | null
          type?: string
          updated_at?: string
          user_id?: string | null
          vendor?: string | null
          vendor_id?: string | null
          wip_ap_posted?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "invoices_contract_id_fkey"
            columns: ["contract_id"]
            isOneToOne: false
            referencedRelation: "contracts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_cost_code_id_fkey"
            columns: ["cost_code_id"]
            isOneToOne: false
            referencedRelation: "cost_codes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_owner_equity_account_id_fkey"
            columns: ["owner_equity_account_id"]
            isOneToOne: false
            referencedRelation: "chart_of_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_parent_invoice_id_fkey"
            columns: ["parent_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      journal_entries: {
        Row: {
          created_at: string
          description: string
          entry_date: string
          id: string
          loan_id: string | null
          reference: string | null
          source_id: string | null
          source_type: string | null
          status: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          description: string
          entry_date: string
          id?: string
          loan_id?: string | null
          reference?: string | null
          source_id?: string | null
          source_type?: string | null
          status?: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          description?: string
          entry_date?: string
          id?: string
          loan_id?: string | null
          reference?: string | null
          source_id?: string | null
          source_type?: string | null
          status?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "journal_entries_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "loans"
            referencedColumns: ["id"]
          },
        ]
      }
      journal_entry_lines: {
        Row: {
          account_id: string
          cost_code_id: string | null
          created_at: string
          credit: number
          debit: number
          description: string | null
          id: string
          journal_entry_id: string
          loan_id: string | null
          project_id: string | null
        }
        Insert: {
          account_id: string
          cost_code_id?: string | null
          created_at?: string
          credit?: number
          debit?: number
          description?: string | null
          id?: string
          journal_entry_id: string
          loan_id?: string | null
          project_id?: string | null
        }
        Update: {
          account_id?: string
          cost_code_id?: string | null
          created_at?: string
          credit?: number
          debit?: number
          description?: string | null
          id?: string
          journal_entry_id?: string
          loan_id?: string | null
          project_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "journal_entry_lines_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "chart_of_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "journal_entry_lines_cost_code_id_fkey"
            columns: ["cost_code_id"]
            isOneToOne: false
            referencedRelation: "cost_codes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "journal_entry_lines_journal_entry_id_fkey"
            columns: ["journal_entry_id"]
            isOneToOne: false
            referencedRelation: "journal_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "journal_entry_lines_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "loans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "journal_entry_lines_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      loan_draws: {
        Row: {
          created_at: string
          draw_date: string
          draw_number: number
          id: string
          lender_id: string | null
          loan_id: string | null
          notes: string | null
          project_id: string | null
          status: string
          total_amount: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          draw_date?: string
          draw_number: number
          id?: string
          lender_id?: string | null
          loan_id?: string | null
          notes?: string | null
          project_id?: string | null
          status?: string
          total_amount?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          draw_date?: string
          draw_number?: number
          id?: string
          lender_id?: string | null
          loan_id?: string | null
          notes?: string | null
          project_id?: string | null
          status?: string
          total_amount?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "loan_draws_lender_id_fkey"
            columns: ["lender_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loan_draws_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "loans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loan_draws_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      loans: {
        Row: {
          coa_account_id: string | null
          created_at: string
          credit_limit: number | null
          current_balance: number | null
          id: string
          interest_rate: number | null
          lender_id: string
          loan_amount: number
          loan_number: string
          loan_type: string
          maturity_date: string | null
          notes: string | null
          origination_date: string | null
          project_id: string
          status: string
        }
        Insert: {
          coa_account_id?: string | null
          created_at?: string
          credit_limit?: number | null
          current_balance?: number | null
          id?: string
          interest_rate?: number | null
          lender_id: string
          loan_amount: number
          loan_number: string
          loan_type?: string
          maturity_date?: string | null
          notes?: string | null
          origination_date?: string | null
          project_id: string
          status?: string
        }
        Update: {
          coa_account_id?: string | null
          created_at?: string
          credit_limit?: number | null
          current_balance?: number | null
          id?: string
          interest_rate?: number | null
          lender_id?: string
          loan_amount?: number
          loan_number?: string
          loan_type?: string
          maturity_date?: string | null
          notes?: string | null
          origination_date?: string | null
          project_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "loans_coa_account_id_fkey"
            columns: ["coa_account_id"]
            isOneToOne: false
            referencedRelation: "chart_of_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loans_lender_id_fkey"
            columns: ["lender_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loans_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          created_at: string
          id: string
          is_read: boolean
          message: string
          reference_id: string | null
          reference_type: string | null
          type: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_read?: boolean
          message: string
          reference_id?: string | null
          reference_type?: string | null
          type: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_read?: boolean
          message?: string
          reference_id?: string | null
          reference_type?: string | null
          type?: string
          user_id?: string
        }
        Relationships: []
      }
      payment_invoices: {
        Row: {
          amount: number
          created_at: string
          id: string
          invoice_id: string
          payment_id: string
        }
        Insert: {
          amount: number
          created_at?: string
          id?: string
          invoice_id: string
          payment_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          invoice_id?: string
          payment_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_invoices_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_invoices_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          cleared_date: string | null
          created_at: string
          credits_applied: number | null
          discount_amount: number | null
          draw_id: string | null
          funding_source: string
          id: string
          notes: string | null
          owner_equity_account_id: string | null
          payee: string
          payment_date: string
          payment_method: string
          payment_number: string | null
          status: string
          user_id: string
          vendor_id: string | null
          vendor_payment_id: string | null
        }
        Insert: {
          amount: number
          cleared_date?: string | null
          created_at?: string
          credits_applied?: number | null
          discount_amount?: number | null
          draw_id?: string | null
          funding_source?: string
          id?: string
          notes?: string | null
          owner_equity_account_id?: string | null
          payee: string
          payment_date: string
          payment_method: string
          payment_number?: string | null
          status?: string
          user_id: string
          vendor_id?: string | null
          vendor_payment_id?: string | null
        }
        Update: {
          amount?: number
          cleared_date?: string | null
          created_at?: string
          credits_applied?: number | null
          discount_amount?: number | null
          draw_id?: string | null
          funding_source?: string
          id?: string
          notes?: string | null
          owner_equity_account_id?: string | null
          payee?: string
          payment_date?: string
          payment_method?: string
          payment_number?: string | null
          status?: string
          user_id?: string
          vendor_id?: string | null
          vendor_payment_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_draw_id_fkey"
            columns: ["draw_id"]
            isOneToOne: false
            referencedRelation: "loan_draws"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_owner_equity_account_id_fkey"
            columns: ["owner_equity_account_id"]
            isOneToOne: false
            referencedRelation: "chart_of_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_vendor_payment_id_fkey"
            columns: ["vendor_payment_id"]
            isOneToOne: false
            referencedRelation: "vendor_payments"
            referencedColumns: ["id"]
          },
        ]
      }
      project_cost_codes: {
        Row: {
          budget_amount: number
          budgeted_amount: number
          cost_code_id: string
          created_at: string
          enabled: boolean
          id: string
          notes: string | null
          project_id: string
          updated_at: string
        }
        Insert: {
          budget_amount?: number
          budgeted_amount?: number
          cost_code_id: string
          created_at?: string
          enabled?: boolean
          id?: string
          notes?: string | null
          project_id: string
          updated_at?: string
        }
        Update: {
          budget_amount?: number
          budgeted_amount?: number
          cost_code_id?: string
          created_at?: string
          enabled?: boolean
          id?: string
          notes?: string | null
          project_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_cost_codes_cost_code_id_fkey"
            columns: ["cost_code_id"]
            isOneToOne: false
            referencedRelation: "cost_codes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_cost_codes_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      project_phases: {
        Row: {
          created_at: string
          id: string
          lots_sold: number
          name: string | null
          notes: string | null
          number_of_lots: number | null
          phase_number: number | null
          project_id: string
          size_acres: number | null
          status: string
        }
        Insert: {
          created_at?: string
          id?: string
          lots_sold?: number
          name?: string | null
          notes?: string | null
          number_of_lots?: number | null
          phase_number?: number | null
          project_id: string
          size_acres?: number | null
          status?: string
        }
        Update: {
          created_at?: string
          id?: string
          lots_sold?: number
          name?: string | null
          notes?: string | null
          number_of_lots?: number | null
          phase_number?: number | null
          project_id?: string
          size_acres?: number | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_phases_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          address: string | null
          block: string | null
          created_at: string
          description: string | null
          end_date: string | null
          home_size_sf: number | null
          id: string
          lender_id: string | null
          lot: string | null
          lot_size_acres: number | null
          name: string
          number_of_lots: number | null
          number_of_phases: number | null
          plan: string | null
          project_type: Database["public"]["Enums"]["project_type"]
          size_acres: number | null
          start_date: string | null
          status: Database["public"]["Enums"]["project_status"]
          subdivision: string | null
          total_budget: number
          updated_at: string
          user_id: string
        }
        Insert: {
          address?: string | null
          block?: string | null
          created_at?: string
          description?: string | null
          end_date?: string | null
          home_size_sf?: number | null
          id?: string
          lender_id?: string | null
          lot?: string | null
          lot_size_acres?: number | null
          name: string
          number_of_lots?: number | null
          number_of_phases?: number | null
          plan?: string | null
          project_type?: Database["public"]["Enums"]["project_type"]
          size_acres?: number | null
          start_date?: string | null
          status?: Database["public"]["Enums"]["project_status"]
          subdivision?: string | null
          total_budget?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          address?: string | null
          block?: string | null
          created_at?: string
          description?: string | null
          end_date?: string | null
          home_size_sf?: number | null
          id?: string
          lender_id?: string | null
          lot?: string | null
          lot_size_acres?: number | null
          name?: string
          number_of_lots?: number | null
          number_of_phases?: number | null
          plan?: string | null
          project_type?: Database["public"]["Enums"]["project_type"]
          size_acres?: number | null
          start_date?: string | null
          status?: Database["public"]["Enums"]["project_status"]
          subdivision?: string | null
          total_budget?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "projects_lender_id_fkey"
            columns: ["lender_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
        ]
      }
      selections: {
        Row: {
          category: string
          cost_code_id: string | null
          created_at: string
          id: string
          item_name: string
          notes: string | null
          project_id: string
          status: string
          updated_at: string
        }
        Insert: {
          category: string
          cost_code_id?: string | null
          created_at?: string
          id?: string
          item_name: string
          notes?: string | null
          project_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          category?: string
          cost_code_id?: string | null
          created_at?: string
          id?: string
          item_name?: string
          notes?: string | null
          project_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "selections_cost_code_id_fkey"
            columns: ["cost_code_id"]
            isOneToOne: false
            referencedRelation: "cost_codes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "selections_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      user_profiles: {
        Row: {
          created_at: string | null
          display_name: string
          id: string
          role: string
        }
        Insert: {
          created_at?: string | null
          display_name: string
          id: string
          role?: string
        }
        Update: {
          created_at?: string | null
          display_name?: string
          id?: string
          role?: string
        }
        Relationships: []
      }
      vendor_credits: {
        Row: {
          amount: number
          applied_amount: number
          cost_code: string | null
          created_at: string
          credit_date: string
          credit_number: string | null
          id: string
          journal_entry_id: string | null
          notes: string | null
          original_invoice_id: string | null
          project_id: string | null
          reason: string | null
          status: string
          user_id: string
          vendor_id: string
        }
        Insert: {
          amount: number
          applied_amount?: number
          cost_code?: string | null
          created_at?: string
          credit_date: string
          credit_number?: string | null
          id?: string
          journal_entry_id?: string | null
          notes?: string | null
          original_invoice_id?: string | null
          project_id?: string | null
          reason?: string | null
          status?: string
          user_id: string
          vendor_id: string
        }
        Update: {
          amount?: number
          applied_amount?: number
          cost_code?: string | null
          created_at?: string
          credit_date?: string
          credit_number?: string | null
          id?: string
          journal_entry_id?: string | null
          notes?: string | null
          original_invoice_id?: string | null
          project_id?: string | null
          reason?: string | null
          status?: string
          user_id?: string
          vendor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_credits_journal_entry_id_fkey"
            columns: ["journal_entry_id"]
            isOneToOne: false
            referencedRelation: "journal_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_credits_original_invoice_id_fkey"
            columns: ["original_invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_credits_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_credits_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      vendor_payment_adjustments: {
        Row: {
          amount: number
          created_at: string
          description: string
          id: string
          vendor_payment_id: string
        }
        Insert: {
          amount: number
          created_at?: string
          description: string
          id?: string
          vendor_payment_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          description?: string
          id?: string
          vendor_payment_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_payment_adjustments_vendor_payment_id_fkey"
            columns: ["vendor_payment_id"]
            isOneToOne: false
            referencedRelation: "vendor_payments"
            referencedColumns: ["id"]
          },
        ]
      }
      vendor_payment_invoices: {
        Row: {
          id: string
          invoice_id: string
          vendor_payment_id: string
        }
        Insert: {
          id?: string
          invoice_id: string
          vendor_payment_id: string
        }
        Update: {
          id?: string
          invoice_id?: string
          vendor_payment_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_payment_invoices_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_payment_invoices_vendor_payment_id_fkey"
            columns: ["vendor_payment_id"]
            isOneToOne: false
            referencedRelation: "vendor_payments"
            referencedColumns: ["id"]
          },
        ]
      }
      vendor_payments: {
        Row: {
          amount: number
          check_number: string | null
          created_at: string
          draw_id: string
          id: string
          payment_date: string | null
          status: string
          vendor_id: string | null
          vendor_name: string
        }
        Insert: {
          amount: number
          check_number?: string | null
          created_at?: string
          draw_id: string
          id?: string
          payment_date?: string | null
          status?: string
          vendor_id?: string | null
          vendor_name: string
        }
        Update: {
          amount?: number
          check_number?: string | null
          created_at?: string
          draw_id?: string
          id?: string
          payment_date?: string | null
          status?: string
          vendor_id?: string | null
          vendor_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_payments_draw_id_fkey"
            columns: ["draw_id"]
            isOneToOne: false
            referencedRelation: "loan_draws"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_payments_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      vendors: {
        Row: {
          accounting_contact_email: string | null
          accounting_contact_name: string | null
          accounting_contact_phone: string | null
          ach_account_number: string | null
          ach_account_type: string | null
          ach_bank_name: string | null
          ach_routing_number: string | null
          address: string | null
          auto_draft: boolean
          coi_expiry_date: string | null
          created_at: string
          email: string | null
          id: string
          is_active: boolean
          license_expiry_date: string | null
          name: string
          notes: string | null
          phone: string | null
          primary_contact_email: string | null
          primary_contact_name: string | null
          primary_contact_phone: string | null
          trade: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          accounting_contact_email?: string | null
          accounting_contact_name?: string | null
          accounting_contact_phone?: string | null
          ach_account_number?: string | null
          ach_account_type?: string | null
          ach_bank_name?: string | null
          ach_routing_number?: string | null
          address?: string | null
          auto_draft?: boolean
          coi_expiry_date?: string | null
          created_at?: string
          email?: string | null
          id?: string
          is_active?: boolean
          license_expiry_date?: string | null
          name: string
          notes?: string | null
          phone?: string | null
          primary_contact_email?: string | null
          primary_contact_name?: string | null
          primary_contact_phone?: string | null
          trade?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          accounting_contact_email?: string | null
          accounting_contact_name?: string | null
          accounting_contact_phone?: string | null
          ach_account_number?: string | null
          ach_account_type?: string | null
          ach_bank_name?: string | null
          ach_routing_number?: string | null
          address?: string | null
          auto_draft?: boolean
          coi_expiry_date?: string | null
          created_at?: string
          email?: string | null
          id?: string
          is_active?: boolean
          license_expiry_date?: string | null
          name?: string
          notes?: string | null
          phone?: string | null
          primary_contact_email?: string | null
          primary_contact_name?: string | null
          primary_contact_phone?: string | null
          trade?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      current_user_owns_any_project: { Args: never; Returns: boolean }
      generate_notifications: { Args: never; Returns: Json }
      get_my_role: { Args: never; Returns: Json }
      get_user_role: { Args: never; Returns: string }
      is_admin: { Args: never; Returns: boolean }
      is_viewer: { Args: never; Returns: boolean }
      // ── Report / accounting RPCs (migrations 032, 035, 039, 041, 044) ──
      // Postgres `numeric` arrives as a JSON string over PostgREST, so money
      // columns are typed `number | string`; always wrap reads in Number().
      apply_vendor_credits: { Args: { p_applications: Json }; Returns: undefined }
      post_journal_entry: {
        Args: {
          p_entry_date: string
          p_reference: string | null
          p_description: string
          p_status: string
          p_source_type: string
          p_source_id?: string | null
          p_loan_id?: string | null
          p_user_id?: string | null
          p_lines?: Json
        }
        Returns: string
      }
      fund_draw_apply: {
        Args: {
          p_draw_id: string
          p_fund_reference: string
          p_journal_entries: Json
          p_loan_increments: Json
          p_wip_posted_invoice_ids: string[]
          p_lock_invoice_ids: string[]
          p_vendor_payments: Json
          p_final_status: string
        }
        Returns: undefined
      }
      get_balance_sheet_data: {
        Args: { p_as_of_date?: string; p_project_id?: string | null }
        Returns: {
          account_number: string
          account_name: string
          account_type: string
          account_subtype: string | null
          total_debit: number | string
          total_credit: number | string
          project_id: string | null
          project_name: string | null
        }[]
      }
      get_income_statement_data: {
        Args: { p_start: string; p_end: string }
        Returns: {
          account_number: string
          account_name: string
          account_type: string
          total_debit: number | string
          total_credit: number | string
        }[]
      }
      get_cash_flow_data: {
        Args: { p_start: string; p_end: string }
        Returns: {
          account_number: string
          account_name: string
          account_type: string
          total_debit: number | string
          total_credit: number | string
        }[]
      }
      get_cash_flow_categorized: {
        Args: { p_start: string; p_end: string }
        Returns: {
          cash_from_customers: number | string
          cash_to_vendors: number | string
          cash_from_draws: number | string
          capital_contributions: number | string
          loan_payments: number | string
          owner_draws: number | string
        }[]
      }
      get_cash_flow_statement: {
        Args: { p_start: string; p_end: string }
        Returns: {
          operating_receipts: number | string
          check_float_adjustments: number | string
          vendor_payments: number | string
          draws_received: number | string
          lender_funded_checks: number | string
          owner_contributions: number | string
          loan_principal_payments: number | string
          owner_distributions: number | string
          transfers_in: number | string
          transfers_out: number | string
          beginning_cash: number | string
          ending_cash: number | string
        }[]
      }
      get_cash_flow_lines: {
        Args: { p_start: string; p_end: string }
        Returns: {
          line_id: string
          entry_date: string
          reference: string | null
          description: string | null
          bucket: string
          amount: number | string
        }[]
      }
      get_cash_flow_noncash: {
        Args: { p_start: string; p_end: string }
        Returns: {
          bucket: string
          journal_entry_id: string
          entry_date: string
          reference: string | null
          description: string | null
          amount: number | string
        }[]
      }
      get_project_budget_totals: {
        Args: never
        Returns: { project_id: string; total_budget: number | string }[]
      }
      get_project_invoice_actuals: {
        Args: never
        Returns: { project_id: string; actual_amount: number | string }[]
      }
      get_invoice_line_actuals_by_project: {
        Args: never
        Returns: { project_id: string; total_amount: number | string }[]
      }
      get_vendor_invoice_stats: {
        Args: { p_year_start: string }
        Returns: {
          vendor_id: string
          ytd_spend: number | string
          open_invoices: number
          open_amount: number | string
          last_invoice_date: string | null
        }[]
      }
      get_wip_balances: {
        Args: { p_project_id?: string | null }
        Returns: {
          project_id: string | null
          account_number: string
          total_debit: number | string
          total_credit: number | string
        }[]
      }
      get_wip_balances_asof: {
        Args: { p_as_of?: string; p_project_id?: string | null }
        Returns: {
          project_id: string | null
          account_number: string
          total_debit: number | string
          total_credit: number | string
        }[]
      }
    }
    Enums: {
      cost_category:
        | "land"
        | "siteworks"
        | "foundation"
        | "framing"
        | "roofing"
        | "electrical"
        | "plumbing"
        | "hvac"
        | "insulation"
        | "drywall"
        | "flooring"
        | "cabinetry"
        | "painting"
        | "landscaping"
        | "permits"
        | "professional_fees"
        | "contingency"
        | "other"
        | "general_admin"
      project_status:
        | "planning"
        | "active"
        | "on_hold"
        | "completed"
        | "cancelled"
        | "pre_construction"
      project_type: "land_development" | "home_construction" | "general_admin"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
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
      cost_category: [
        "land",
        "siteworks",
        "foundation",
        "framing",
        "roofing",
        "electrical",
        "plumbing",
        "hvac",
        "insulation",
        "drywall",
        "flooring",
        "cabinetry",
        "painting",
        "landscaping",
        "permits",
        "professional_fees",
        "contingency",
        "other",
        "general_admin",
      ],
      project_status: [
        "planning",
        "active",
        "on_hold",
        "completed",
        "cancelled",
        "pre_construction",
      ],
      project_type: ["land_development", "home_construction", "general_admin"],
    },
  },
} as const
