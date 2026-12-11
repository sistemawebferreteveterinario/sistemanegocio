// ARCHIVO GENERADO — no editar a mano. Ver scripts/gen_db_types.py
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  public: {
    Tables: {
      audit_logs: {
        Row: {
          id: number
          store_id: string | null
          user_id: string | null
          action: string
          entity: string
          entity_id: string | null
          reason: string | null
          details: Json
          created_at: string
        }
        Insert: {
          id?: never
          store_id?: string | null
          user_id?: string | null
          action: string
          entity: string
          entity_id?: string | null
          reason?: string | null
          details?: Json
          created_at?: string
        }
        Update: {
          id?: number
          store_id?: string | null
          user_id?: string | null
          action?: string
          entity?: string
          entity_id?: string | null
          reason?: string | null
          details?: Json
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_accounts: {
        Row: {
          id: string
          store_id: string
          name: string
          bank_name: string
          account_number: string | null
          opening_balance: number
          accepts_card: boolean
          accepts_transfer: boolean
          active: boolean
          created_at: string
          created_by: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          id?: string
          store_id: string
          name: string
          bank_name: string
          account_number?: string | null
          opening_balance?: number
          accepts_card?: boolean
          accepts_transfer?: boolean
          active?: boolean
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          name?: string
          bank_name?: string
          account_number?: string | null
          opening_balance?: number
          accepts_card?: boolean
          accepts_transfer?: boolean
          active?: boolean
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bank_accounts_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      bank_movements: {
        Row: {
          id: number
          store_id: string
          account_id: string
          movement_type: string
          amount: number
          description: string | null
          reference_type: string | null
          reference_id: string | null
          client_op_id: string | null
          created_by: string | null
          created_at: string
        }
        Insert: {
          id?: never
          store_id: string
          account_id: string
          movement_type: string
          amount: number
          description?: string | null
          reference_type?: string | null
          reference_id?: string | null
          client_op_id?: string | null
          created_by?: string | null
          created_at?: string
        }
        Update: {
          id?: number
          store_id?: string
          account_id?: string
          movement_type?: string
          amount?: number
          description?: string | null
          reference_type?: string | null
          reference_id?: string | null
          client_op_id?: string | null
          created_by?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bank_movements_store_id_account_id_fkey"
            columns: ["store_id", "account_id"]
            isOneToOne: false
            referencedRelation: "bank_accounts"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      business_settings: {
        Row: {
          store_id: string
          allow_negative_stock: boolean
          default_credit_limit: number
          default_credit_days: number | null
          max_discount_percent: number
          ticket_paper_width: string
          ticket_header: string | null
          ticket_footer: string | null
          ticket_show_logo: boolean
          invoice_prefix: string
          session_idle_minutes: number
          require_open_cash_for_sales: boolean
          updated_at: string
          updated_by: string | null
          default_card_account_id: string | null
          default_transfer_account_id: string | null
          owner_cut_percent: number
        }
        Insert: {
          store_id: string
          allow_negative_stock?: boolean
          default_credit_limit?: number
          default_credit_days?: number | null
          max_discount_percent?: number
          ticket_paper_width?: string
          ticket_header?: string | null
          ticket_footer?: string | null
          ticket_show_logo?: boolean
          invoice_prefix?: string
          session_idle_minutes?: number
          require_open_cash_for_sales?: boolean
          updated_at?: string
          updated_by?: string | null
          default_card_account_id?: string | null
          default_transfer_account_id?: string | null
          owner_cut_percent?: number
        }
        Update: {
          store_id?: string
          allow_negative_stock?: boolean
          default_credit_limit?: number
          default_credit_days?: number | null
          max_discount_percent?: number
          ticket_paper_width?: string
          ticket_header?: string | null
          ticket_footer?: string | null
          ticket_show_logo?: boolean
          invoice_prefix?: string
          session_idle_minutes?: number
          require_open_cash_for_sales?: boolean
          updated_at?: string
          updated_by?: string | null
          default_card_account_id?: string | null
          default_transfer_account_id?: string | null
          owner_cut_percent?: number
        }
        Relationships: [
          {
            foreignKeyName: "business_settings_card_acc_fk"
            columns: ["store_id", "default_card_account_id"]
            isOneToOne: false
            referencedRelation: "bank_accounts"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "business_settings_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: true
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "business_settings_transfer_acc_fk"
            columns: ["store_id", "default_transfer_account_id"]
            isOneToOne: false
            referencedRelation: "bank_accounts"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      cash_movements: {
        Row: {
          id: number
          store_id: string
          session_id: string
          movement_type: string
          amount: number
          description: string | null
          reference_type: string | null
          reference_id: string | null
          created_by: string | null
          created_at: string
          client_op_id: string | null
          from_profit: boolean
          reverses_id: number | null
        }
        Insert: {
          id?: never
          store_id: string
          session_id: string
          movement_type: string
          amount: number
          description?: string | null
          reference_type?: string | null
          reference_id?: string | null
          created_by?: string | null
          created_at?: string
          client_op_id?: string | null
          from_profit?: boolean
          reverses_id?: number | null
        }
        Update: {
          id?: number
          store_id?: string
          session_id?: string
          movement_type?: string
          amount?: number
          description?: string | null
          reference_type?: string | null
          reference_id?: string | null
          created_by?: string | null
          created_at?: string
          client_op_id?: string | null
          from_profit?: boolean
          reverses_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "cash_movements_reverses_id_fkey"
            columns: ["reverses_id"]
            isOneToOne: true
            referencedRelation: "cash_movements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_movements_store_id_session_id_fkey"
            columns: ["store_id", "session_id"]
            isOneToOne: false
            referencedRelation: "cash_sessions"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      cash_open_permits: {
        Row: {
          id: string
          store_id: string
          user_id: string
          work_date: string
          opening_amount: number | null
          used_session_id: string | null
          created_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          store_id: string
          user_id: string
          work_date: string
          opening_amount?: number | null
          used_session_id?: string | null
          created_by?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          store_id?: string
          user_id?: string
          work_date?: string
          opening_amount?: number | null
          used_session_id?: string | null
          created_by?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_open_permits_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_open_permits_used_session_id_fkey"
            columns: ["used_session_id"]
            isOneToOne: false
            referencedRelation: "cash_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_open_permits_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_registers: {
        Row: {
          id: string
          store_id: string
          name: string
          active: boolean
          created_at: string
          created_by: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          id?: string
          store_id: string
          name: string
          active?: boolean
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          name?: string
          active?: boolean
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cash_registers_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_sessions: {
        Row: {
          id: string
          store_id: string
          register_id: string
          status: string
          opened_by: string
          opened_at: string
          opening_amount: number
          closed_by: string | null
          closed_at: string | null
          expected_amount: number | null
          counted_amount: number | null
          difference: number | null
          notes: string | null
          close_notes: string | null
        }
        Insert: {
          id?: string
          store_id: string
          register_id: string
          status?: string
          opened_by: string
          opened_at?: string
          opening_amount: number
          closed_by?: string | null
          closed_at?: string | null
          expected_amount?: number | null
          counted_amount?: number | null
          difference?: number | null
          notes?: string | null
          close_notes?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          register_id?: string
          status?: string
          opened_by?: string
          opened_at?: string
          opening_amount?: number
          closed_by?: string | null
          closed_at?: string | null
          expected_amount?: number | null
          counted_amount?: number | null
          difference?: number | null
          notes?: string | null
          close_notes?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cash_sessions_store_id_register_id_fkey"
            columns: ["store_id", "register_id"]
            isOneToOne: false
            referencedRelation: "cash_registers"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      categories: {
        Row: {
          id: string
          store_id: string
          parent_id: string | null
          name: string
          description: string | null
          active: boolean
          sort_order: number
          created_at: string
          created_by: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          id?: string
          store_id: string
          parent_id?: string | null
          name: string
          description?: string | null
          active?: boolean
          sort_order?: number
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          parent_id?: string | null
          name?: string
          description?: string | null
          active?: boolean
          sort_order?: number
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "categories_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "categories_store_id_parent_id_fkey"
            columns: ["store_id", "parent_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      customer_account_movements: {
        Row: {
          id: number
          store_id: string
          customer_id: string
          movement_type: string
          amount: number
          balance_before: number
          balance_after: number
          sale_id: string | null
          payment_id: string | null
          description: string | null
          created_by: string | null
          created_at: string
        }
        Insert: {
          id?: never
          store_id: string
          customer_id: string
          movement_type: string
          amount: number
          balance_before?: number
          balance_after?: number
          sale_id?: string | null
          payment_id?: string | null
          description?: string | null
          created_by?: string | null
          created_at?: string
        }
        Update: {
          id?: number
          store_id?: string
          customer_id?: string
          movement_type?: string
          amount?: number
          balance_before?: number
          balance_after?: number
          sale_id?: string | null
          payment_id?: string | null
          description?: string | null
          created_by?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_account_movements_store_id_customer_id_fkey"
            columns: ["store_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "customer_account_movements_store_id_payment_id_fkey"
            columns: ["store_id", "payment_id"]
            isOneToOne: false
            referencedRelation: "customer_payments"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "customer_account_movements_store_id_sale_id_fkey"
            columns: ["store_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      customer_accounts: {
        Row: {
          customer_id: string
          store_id: string
          balance: number
          updated_at: string
        }
        Insert: {
          customer_id: string
          store_id: string
          balance?: number
          updated_at?: string
        }
        Update: {
          customer_id?: string
          store_id?: string
          balance?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_accounts_store_id_customer_id_fkey"
            columns: ["store_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      customer_payments: {
        Row: {
          id: string
          store_id: string
          payment_number: number
          client_op_id: string
          customer_id: string
          amount: number
          method: string
          reference: string | null
          notes: string | null
          cash_session_id: string | null
          balance_before: number
          balance_after: number
          status: string
          created_by: string
          created_at: string
          voided_by: string | null
          voided_at: string | null
          void_reason: string | null
          bank_account_id: string | null
          offline_code: string | null
          offline_device_id: string | null
          replaces_payment_id: string | null
        }
        Insert: {
          id?: string
          store_id: string
          payment_number: number
          client_op_id: string
          customer_id: string
          amount: number
          method: string
          reference?: string | null
          notes?: string | null
          cash_session_id?: string | null
          balance_before: number
          balance_after: number
          status?: string
          created_by: string
          created_at?: string
          voided_by?: string | null
          voided_at?: string | null
          void_reason?: string | null
          bank_account_id?: string | null
          offline_code?: string | null
          offline_device_id?: string | null
          replaces_payment_id?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          payment_number?: number
          client_op_id?: string
          customer_id?: string
          amount?: number
          method?: string
          reference?: string | null
          notes?: string | null
          cash_session_id?: string | null
          balance_before?: number
          balance_after?: number
          status?: string
          created_by?: string
          created_at?: string
          voided_by?: string | null
          voided_at?: string | null
          void_reason?: string | null
          bank_account_id?: string | null
          offline_code?: string | null
          offline_device_id?: string | null
          replaces_payment_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customer_payments_bank_fk"
            columns: ["store_id", "bank_account_id"]
            isOneToOne: false
            referencedRelation: "bank_accounts"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "customer_payments_offline_device_id_fkey"
            columns: ["offline_device_id"]
            isOneToOne: false
            referencedRelation: "pos_devices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_payments_replaces_fk"
            columns: ["replaces_payment_id"]
            isOneToOne: true
            referencedRelation: "customer_payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_payments_store_id_cash_session_id_fkey"
            columns: ["store_id", "cash_session_id"]
            isOneToOne: false
            referencedRelation: "cash_sessions"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "customer_payments_store_id_customer_id_fkey"
            columns: ["store_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      customers: {
        Row: {
          id: string
          store_id: string
          full_name: string
          phone: string | null
          address: string | null
          id_number: string | null
          credit_limit: number
          credit_days: number | null
          credit_blocked: boolean
          active: boolean
          notes: string | null
          created_at: string
          created_by: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          id?: string
          store_id: string
          full_name: string
          phone?: string | null
          address?: string | null
          id_number?: string | null
          credit_limit?: number
          credit_days?: number | null
          credit_blocked?: boolean
          active?: boolean
          notes?: string | null
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          full_name?: string
          phone?: string | null
          address?: string | null
          id_number?: string | null
          credit_limit?: number
          credit_days?: number | null
          credit_blocked?: boolean
          active?: boolean
          notes?: string | null
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customers_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_attendance: {
        Row: {
          id: number
          store_id: string
          employee_id: string
          work_date: string
          payment_id: string | null
          created_at: string
          created_by: string | null
        }
        Insert: {
          id?: never
          store_id: string
          employee_id: string
          work_date: string
          payment_id?: string | null
          created_at?: string
          created_by?: string | null
        }
        Update: {
          id?: number
          store_id?: string
          employee_id?: string
          work_date?: string
          payment_id?: string | null
          created_at?: string
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_attendance_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_attendance_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "employee_payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_attendance_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_charges: {
        Row: {
          id: string
          store_id: string
          employee_id: string
          client_op_id: string
          kind: string
          amount: number
          description: string
          sale_id: string | null
          cash_movement_id: number | null
          payment_id: string | null
          voided_at: string | null
          created_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          store_id: string
          employee_id: string
          client_op_id: string
          kind: string
          amount: number
          description: string
          sale_id?: string | null
          cash_movement_id?: number | null
          payment_id?: string | null
          voided_at?: string | null
          created_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          employee_id?: string
          client_op_id?: string
          kind?: string
          amount?: number
          description?: string
          sale_id?: string | null
          cash_movement_id?: number | null
          payment_id?: string | null
          voided_at?: string | null
          created_at?: string
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_charges_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_charges_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "employee_payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_charges_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_charges_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_payments: {
        Row: {
          id: string
          store_id: string
          employee_id: string
          client_op_id: string
          days: number
          pay_period: string
          pay_amount: number
          gross: number
          products_total: number
          cash_total: number
          net: number
          notes: string | null
          cash_movement_id: number | null
          created_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          store_id: string
          employee_id: string
          client_op_id: string
          days: number
          pay_period: string
          pay_amount: number
          gross: number
          products_total?: number
          cash_total?: number
          net: number
          notes?: string | null
          cash_movement_id?: number | null
          created_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          employee_id?: string
          client_op_id?: string
          days?: number
          pay_period?: string
          pay_amount?: number
          gross?: number
          products_total?: number
          cash_total?: number
          net?: number
          notes?: string | null
          cash_movement_id?: number | null
          created_at?: string
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employee_payments_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_payments_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      employees: {
        Row: {
          id: string
          store_id: string
          full_name: string
          phone: string | null
          pay_period: string
          pay_amount: number
          active: boolean
          created_at: string
          created_by: string | null
          user_id: string | null
        }
        Insert: {
          id?: string
          store_id: string
          full_name: string
          phone?: string | null
          pay_period?: string
          pay_amount: number
          active?: boolean
          created_at?: string
          created_by?: string | null
          user_id?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          full_name?: string
          phone?: string | null
          pay_period?: string
          pay_amount?: number
          active?: boolean
          created_at?: string
          created_by?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "employees_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employees_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_balances: {
        Row: {
          product_id: string
          store_id: string
          quantity: number
          updated_at: string
        }
        Insert: {
          product_id: string
          store_id: string
          quantity?: number
          updated_at?: string
        }
        Update: {
          product_id?: string
          store_id?: string
          quantity?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_balances_store_id_product_id_fkey"
            columns: ["store_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      inventory_movements: {
        Row: {
          id: number
          store_id: string
          product_id: string
          movement_type: string
          quantity: number
          balance_before: number
          balance_after: number
          unit_cost: number | null
          avg_cost_after: number | null
          product_unit_id: string | null
          unit_quantity: number | null
          unit_factor: number | null
          reference_type: string | null
          reference_id: string | null
          reason: string | null
          allow_negative: boolean
          created_by: string | null
          created_at: string
          client_op_id: string | null
        }
        Insert: {
          id?: never
          store_id: string
          product_id: string
          movement_type: string
          quantity: number
          balance_before?: number
          balance_after?: number
          unit_cost?: number | null
          avg_cost_after?: number | null
          product_unit_id?: string | null
          unit_quantity?: number | null
          unit_factor?: number | null
          reference_type?: string | null
          reference_id?: string | null
          reason?: string | null
          allow_negative?: boolean
          created_by?: string | null
          created_at?: string
          client_op_id?: string | null
        }
        Update: {
          id?: number
          store_id?: string
          product_id?: string
          movement_type?: string
          quantity?: number
          balance_before?: number
          balance_after?: number
          unit_cost?: number | null
          avg_cost_after?: number | null
          product_unit_id?: string | null
          unit_quantity?: number | null
          unit_factor?: number | null
          reference_type?: string | null
          reference_id?: string | null
          reason?: string | null
          allow_negative?: boolean
          created_by?: string | null
          created_at?: string
          client_op_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_movements_store_id_product_id_fkey"
            columns: ["store_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "inventory_movements_store_id_product_unit_id_fkey"
            columns: ["store_id", "product_unit_id"]
            isOneToOne: false
            referencedRelation: "product_units"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      offline_ops: {
        Row: {
          id: string
          store_id: string
          device_id: string
          kind: string
          seller_id: string
          synced_by: string
          occurred_at: string
          received_at: string
          status: string
          issues: Json
          error: string | null
          sale_id: string | null
          invoice_code: string | null
          payload: Json
          reviewed_by: string | null
          reviewed_at: string | null
          result_id: string | null
          review_note: string | null
        }
        Insert: {
          id: string
          store_id: string
          device_id: string
          kind: string
          seller_id: string
          synced_by: string
          occurred_at: string
          received_at?: string
          status: string
          issues?: Json
          error?: string | null
          sale_id?: string | null
          invoice_code?: string | null
          payload: Json
          reviewed_by?: string | null
          reviewed_at?: string | null
          result_id?: string | null
          review_note?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          device_id?: string
          kind?: string
          seller_id?: string
          synced_by?: string
          occurred_at?: string
          received_at?: string
          status?: string
          issues?: Json
          error?: string | null
          sale_id?: string | null
          invoice_code?: string | null
          payload?: Json
          reviewed_by?: string | null
          reviewed_at?: string | null
          result_id?: string | null
          review_note?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "offline_ops_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "pos_devices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "offline_ops_sale_id_fkey"
            columns: ["sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "offline_ops_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      owner_payments: {
        Row: {
          id: string
          store_id: string
          client_op_id: string
          amount: number
          notes: string | null
          voided_at: string | null
          voided_by: string | null
          void_reason: string | null
          created_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          store_id: string
          client_op_id: string
          amount: number
          notes?: string | null
          voided_at?: string | null
          voided_by?: string | null
          void_reason?: string | null
          created_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          client_op_id?: string
          amount?: number
          notes?: string | null
          voided_at?: string | null
          voided_by?: string | null
          void_reason?: string | null
          created_at?: string
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_payments_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      owner_takes: {
        Row: {
          id: string
          store_id: string
          client_op_id: string
          line_no: number
          product_id: string
          product_unit_id: string
          product_name: string
          unit_name: string
          quantity: number
          base_quantity: number
          unit_cost: number
          amount: number
          movement_id: number | null
          voided_at: string | null
          voided_by: string | null
          void_reason: string | null
          created_at: string
          created_by: string | null
        }
        Insert: {
          id?: string
          store_id: string
          client_op_id: string
          line_no: number
          product_id: string
          product_unit_id: string
          product_name: string
          unit_name: string
          quantity: number
          base_quantity: number
          unit_cost: number
          amount: number
          movement_id?: number | null
          voided_at?: string | null
          voided_by?: string | null
          void_reason?: string | null
          created_at?: string
          created_by?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          client_op_id?: string
          line_no?: number
          product_id?: string
          product_unit_id?: string
          product_name?: string
          unit_name?: string
          quantity?: number
          base_quantity?: number
          unit_cost?: number
          amount?: number
          movement_id?: number | null
          voided_at?: string | null
          voided_by?: string | null
          void_reason?: string | null
          created_at?: string
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "owner_takes_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "owner_takes_store_id_product_id_fkey"
            columns: ["store_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "owner_takes_store_id_product_unit_id_fkey"
            columns: ["store_id", "product_unit_id"]
            isOneToOne: false
            referencedRelation: "product_units"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      payment_allocations: {
        Row: {
          id: string
          store_id: string
          payment_id: string
          receivable_id: string
          amount: number
        }
        Insert: {
          id?: string
          store_id: string
          payment_id: string
          receivable_id: string
          amount: number
        }
        Update: {
          id?: string
          store_id?: string
          payment_id?: string
          receivable_id?: string
          amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "payment_allocations_store_id_payment_id_fkey"
            columns: ["store_id", "payment_id"]
            isOneToOne: false
            referencedRelation: "customer_payments"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "payment_allocations_store_id_receivable_id_fkey"
            columns: ["store_id", "receivable_id"]
            isOneToOne: false
            referencedRelation: "receivables"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      permissions: {
        Row: {
          code: string
          module: string
          description: string
          sort_order: number
        }
        Insert: {
          code: string
          module: string
          description: string
          sort_order?: number
        }
        Update: {
          code?: string
          module?: string
          description?: string
          sort_order?: number
        }
        Relationships: []
      }
      pos_devices: {
        Row: {
          id: string
          store_id: string
          token_hash: string
          name: string
          created_by: string
          created_at: string
          last_used_at: string | null
          revoked_at: string | null
          revoked_by: string | null
          invoice_series: string | null
          register_id: string | null
        }
        Insert: {
          id?: string
          store_id: string
          token_hash: string
          name: string
          created_by: string
          created_at?: string
          last_used_at?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          invoice_series?: string | null
          register_id?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          token_hash?: string
          name?: string
          created_by?: string
          created_at?: string
          last_used_at?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          invoice_series?: string | null
          register_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pos_devices_register_fk"
            columns: ["store_id", "register_id"]
            isOneToOne: false
            referencedRelation: "cash_registers"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "pos_devices_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      product_costs: {
        Row: {
          product_id: string
          store_id: string
          avg_cost: number
          last_cost: number | null
          updated_at: string
        }
        Insert: {
          product_id: string
          store_id: string
          avg_cost?: number
          last_cost?: number | null
          updated_at?: string
        }
        Update: {
          product_id?: string
          store_id?: string
          avg_cost?: number
          last_cost?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_costs_store_id_product_id_fkey"
            columns: ["store_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      product_prices: {
        Row: {
          id: number
          store_id: string
          product_unit_id: string
          price: number
          previous_price: number | null
          changed_by: string | null
          created_at: string
        }
        Insert: {
          id?: never
          store_id: string
          product_unit_id: string
          price: number
          previous_price?: number | null
          changed_by?: string | null
          created_at?: string
        }
        Update: {
          id?: number
          store_id?: string
          product_unit_id?: string
          price?: number
          previous_price?: number | null
          changed_by?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_prices_store_id_product_unit_id_fkey"
            columns: ["store_id", "product_unit_id"]
            isOneToOne: false
            referencedRelation: "product_units"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      product_units: {
        Row: {
          id: string
          store_id: string
          product_id: string
          unit_id: string
          name: string
          factor: number
          price: number
          allows_fraction: boolean
          is_base: boolean
          barcode: string | null
          active: boolean
          sort_order: number
          created_at: string
          created_by: string | null
          updated_at: string
          updated_by: string | null
          deleted_at: string | null
        }
        Insert: {
          id?: string
          store_id: string
          product_id: string
          unit_id: string
          name: string
          factor: number
          price: number
          allows_fraction?: boolean
          is_base?: boolean
          barcode?: string | null
          active?: boolean
          sort_order?: number
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
          deleted_at?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          product_id?: string
          unit_id?: string
          name?: string
          factor?: number
          price?: number
          allows_fraction?: boolean
          is_base?: boolean
          barcode?: string | null
          active?: boolean
          sort_order?: number
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
          deleted_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_units_store_id_product_id_fkey"
            columns: ["store_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "product_units_store_id_unit_id_fkey"
            columns: ["store_id", "unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      products: {
        Row: {
          id: string
          store_id: string
          sku: string
          barcode: string | null
          name: string
          description: string | null
          category_id: string | null
          base_unit_id: string
          supplier_id: string | null
          image_path: string | null
          min_stock: number
          track_inventory: boolean
          active: boolean
          created_at: string
          created_by: string | null
          updated_at: string
          updated_by: string | null
          client_op_id: string | null
          deleted_at: string | null
        }
        Insert: {
          id?: string
          store_id: string
          sku: string
          barcode?: string | null
          name: string
          description?: string | null
          category_id?: string | null
          base_unit_id: string
          supplier_id?: string | null
          image_path?: string | null
          min_stock?: number
          track_inventory?: boolean
          active?: boolean
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
          client_op_id?: string | null
          deleted_at?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          sku?: string
          barcode?: string | null
          name?: string
          description?: string | null
          category_id?: string | null
          base_unit_id?: string
          supplier_id?: string | null
          image_path?: string | null
          min_stock?: number
          track_inventory?: boolean
          active?: boolean
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
          client_op_id?: string | null
          deleted_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "products_store_id_base_unit_id_fkey"
            columns: ["store_id", "base_unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "products_store_id_category_id_fkey"
            columns: ["store_id", "category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "products_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_store_id_supplier_id_fkey"
            columns: ["store_id", "supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      profiles: {
        Row: {
          id: string
          email: string | null
          full_name: string
          phone: string | null
          avatar_path: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id: string
          email?: string | null
          full_name?: string
          phone?: string | null
          avatar_path?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          email?: string | null
          full_name?: string
          phone?: string | null
          avatar_path?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      purchase_items: {
        Row: {
          id: string
          store_id: string
          purchase_id: string
          line_no: number
          product_id: string
          product_unit_id: string
          product_name: string
          unit_name: string
          quantity: number
          unit_factor: number
          base_quantity: number
          unit_cost: number
          line_total: number
        }
        Insert: {
          id?: string
          store_id: string
          purchase_id: string
          line_no: number
          product_id: string
          product_unit_id: string
          product_name: string
          unit_name: string
          quantity: number
          unit_factor: number
          base_quantity: number
          unit_cost: number
          line_total: number
        }
        Update: {
          id?: string
          store_id?: string
          purchase_id?: string
          line_no?: number
          product_id?: string
          product_unit_id?: string
          product_name?: string
          unit_name?: string
          quantity?: number
          unit_factor?: number
          base_quantity?: number
          unit_cost?: number
          line_total?: number
        }
        Relationships: [
          {
            foreignKeyName: "purchase_items_store_id_product_id_fkey"
            columns: ["store_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "purchase_items_store_id_product_unit_id_fkey"
            columns: ["store_id", "product_unit_id"]
            isOneToOne: false
            referencedRelation: "product_units"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "purchase_items_store_id_purchase_id_fkey"
            columns: ["store_id", "purchase_id"]
            isOneToOne: false
            referencedRelation: "purchases"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      purchases: {
        Row: {
          id: string
          store_id: string
          purchase_number: number
          client_op_id: string
          supplier_id: string | null
          document_number: string | null
          purchase_date: string
          status: string
          total: number
          notes: string | null
          created_by: string
          created_at: string
          voided_by: string | null
          voided_at: string | null
          void_reason: string | null
          paid_from_cash: boolean
          cash_session_id: string | null
        }
        Insert: {
          id?: string
          store_id: string
          purchase_number: number
          client_op_id: string
          supplier_id?: string | null
          document_number?: string | null
          purchase_date?: string
          status?: string
          total: number
          notes?: string | null
          created_by: string
          created_at?: string
          voided_by?: string | null
          voided_at?: string | null
          void_reason?: string | null
          paid_from_cash?: boolean
          cash_session_id?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          purchase_number?: number
          client_op_id?: string
          supplier_id?: string | null
          document_number?: string | null
          purchase_date?: string
          status?: string
          total?: number
          notes?: string | null
          created_by?: string
          created_at?: string
          voided_by?: string | null
          voided_at?: string | null
          void_reason?: string | null
          paid_from_cash?: boolean
          cash_session_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "purchases_cash_session_fk"
            columns: ["store_id", "cash_session_id"]
            isOneToOne: false
            referencedRelation: "cash_sessions"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "purchases_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchases_store_id_supplier_id_fkey"
            columns: ["store_id", "supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      receivables: {
        Row: {
          id: string
          store_id: string
          customer_id: string
          sale_id: string
          original_amount: number
          paid_amount: number
          balance: number | null
          due_date: string | null
          status: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          store_id: string
          customer_id: string
          sale_id: string
          original_amount: number
          paid_amount?: number
          balance?: never
          due_date?: string | null
          status?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          store_id?: string
          customer_id?: string
          sale_id?: string
          original_amount?: number
          paid_amount?: number
          balance?: never
          due_date?: string | null
          status?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "receivables_store_id_customer_id_fkey"
            columns: ["store_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "receivables_store_id_sale_id_fkey"
            columns: ["store_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      role_permissions: {
        Row: {
          store_id: string
          role_id: string
          permission_code: string
        }
        Insert: {
          store_id: string
          role_id: string
          permission_code: string
        }
        Update: {
          store_id?: string
          role_id?: string
          permission_code?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_permission_code_fkey"
            columns: ["permission_code"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["code"]
          },
          {
            foreignKeyName: "role_permissions_store_id_role_id_fkey"
            columns: ["store_id", "role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      roles: {
        Row: {
          id: string
          store_id: string
          code: string
          name: string
          description: string | null
          is_system: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          store_id: string
          code: string
          name: string
          description?: string | null
          is_system?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          store_id?: string
          code?: string
          name?: string
          description?: string | null
          is_system?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "roles_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      sale_items: {
        Row: {
          id: string
          store_id: string
          sale_id: string
          line_no: number
          product_id: string
          product_unit_id: string
          product_name: string
          product_sku: string
          unit_name: string
          quantity: number
          unit_factor: number
          base_quantity: number
          unit_price: number
          discount_amount: number
          line_total: number
          unit_cost: number
          cost_total: number
          unit_symbol: string | null
        }
        Insert: {
          id?: string
          store_id: string
          sale_id: string
          line_no: number
          product_id: string
          product_unit_id: string
          product_name: string
          product_sku: string
          unit_name: string
          quantity: number
          unit_factor: number
          base_quantity: number
          unit_price: number
          discount_amount?: number
          line_total: number
          unit_cost?: number
          cost_total?: number
          unit_symbol?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          sale_id?: string
          line_no?: number
          product_id?: string
          product_unit_id?: string
          product_name?: string
          product_sku?: string
          unit_name?: string
          quantity?: number
          unit_factor?: number
          base_quantity?: number
          unit_price?: number
          discount_amount?: number
          line_total?: number
          unit_cost?: number
          cost_total?: number
          unit_symbol?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sale_items_store_id_product_id_fkey"
            columns: ["store_id", "product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "sale_items_store_id_product_unit_id_fkey"
            columns: ["store_id", "product_unit_id"]
            isOneToOne: false
            referencedRelation: "product_units"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "sale_items_store_id_sale_id_fkey"
            columns: ["store_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      sale_payments: {
        Row: {
          id: string
          store_id: string
          sale_id: string
          method: string
          amount: number
          reference: string | null
          bank_account_id: string | null
        }
        Insert: {
          id?: string
          store_id: string
          sale_id: string
          method: string
          amount: number
          reference?: string | null
          bank_account_id?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          sale_id?: string
          method?: string
          amount?: number
          reference?: string | null
          bank_account_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sale_payments_bank_fk"
            columns: ["store_id", "bank_account_id"]
            isOneToOne: false
            referencedRelation: "bank_accounts"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "sale_payments_store_id_sale_id_fkey"
            columns: ["store_id", "sale_id"]
            isOneToOne: false
            referencedRelation: "sales"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
      sales: {
        Row: {
          id: string
          store_id: string
          sale_number: number
          invoice_code: string
          client_op_id: string
          customer_id: string | null
          cash_session_id: string | null
          sale_type: string
          status: string
          subtotal: number
          discount_total: number
          total: number
          cost_total: number
          paid_amount: number
          credit_amount: number
          cash_received: number
          change_amount: number
          customer_prev_balance: number | null
          customer_new_balance: number | null
          due_date: string | null
          notes: string | null
          discount_authorized_by: string | null
          credit_override_by: string | null
          created_by: string
          created_at: string
          voided_by: string | null
          voided_at: string | null
          void_reason: string | null
          replaces_sale_id: string | null
          replaced_by_sale_id: string | null
          edited_by: string | null
          offline_device_id: string | null
          customer_label: string | null
        }
        Insert: {
          id?: string
          store_id: string
          sale_number: number
          invoice_code: string
          client_op_id: string
          customer_id?: string | null
          cash_session_id?: string | null
          sale_type: string
          status?: string
          subtotal: number
          discount_total?: number
          total: number
          cost_total?: number
          paid_amount?: number
          credit_amount?: number
          cash_received?: number
          change_amount?: number
          customer_prev_balance?: number | null
          customer_new_balance?: number | null
          due_date?: string | null
          notes?: string | null
          discount_authorized_by?: string | null
          credit_override_by?: string | null
          created_by: string
          created_at?: string
          voided_by?: string | null
          voided_at?: string | null
          void_reason?: string | null
          replaces_sale_id?: string | null
          replaced_by_sale_id?: string | null
          edited_by?: string | null
          offline_device_id?: string | null
          customer_label?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          sale_number?: number
          invoice_code?: string
          client_op_id?: string
          customer_id?: string | null
          cash_session_id?: string | null
          sale_type?: string
          status?: string
          subtotal?: number
          discount_total?: number
          total?: number
          cost_total?: number
          paid_amount?: number
          credit_amount?: number
          cash_received?: number
          change_amount?: number
          customer_prev_balance?: number | null
          customer_new_balance?: number | null
          due_date?: string | null
          notes?: string | null
          discount_authorized_by?: string | null
          credit_override_by?: string | null
          created_by?: string
          created_at?: string
          voided_by?: string | null
          voided_at?: string | null
          void_reason?: string | null
          replaces_sale_id?: string | null
          replaced_by_sale_id?: string | null
          edited_by?: string | null
          offline_device_id?: string | null
          customer_label?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sales_offline_device_id_fkey"
            columns: ["offline_device_id"]
            isOneToOne: false
            referencedRelation: "pos_devices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_replaced_by_fk"
            columns: ["replaced_by_sale_id"]
            isOneToOne: true
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_replaces_fk"
            columns: ["replaces_sale_id"]
            isOneToOne: true
            referencedRelation: "sales"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_store_id_cash_session_id_fkey"
            columns: ["store_id", "cash_session_id"]
            isOneToOne: false
            referencedRelation: "cash_sessions"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "sales_store_id_customer_id_fkey"
            columns: ["store_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "sales_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      store_counters: {
        Row: {
          store_id: string
          key: string
          value: number
        }
        Insert: {
          store_id: string
          key: string
          value?: number
        }
        Update: {
          store_id?: string
          key?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "store_counters_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      store_members: {
        Row: {
          id: string
          store_id: string
          user_id: string
          role_id: string
          active: boolean
          created_at: string
          created_by: string | null
          updated_at: string
          updated_by: string | null
          pin_hash: string | null
          pin_set_at: string | null
          pin_failed_attempts: number
          pin_locked_until: string | null
          login_kind: string
          is_owner: boolean
          last_login_at: string | null
          cash_register_id: string | null
        }
        Insert: {
          id?: string
          store_id: string
          user_id: string
          role_id: string
          active?: boolean
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
          pin_hash?: string | null
          pin_set_at?: string | null
          pin_failed_attempts?: number
          pin_locked_until?: string | null
          login_kind?: string
          is_owner?: boolean
          last_login_at?: string | null
          cash_register_id?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          user_id?: string
          role_id?: string
          active?: boolean
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
          pin_hash?: string | null
          pin_set_at?: string | null
          pin_failed_attempts?: number
          pin_locked_until?: string | null
          login_kind?: string
          is_owner?: boolean
          last_login_at?: string | null
          cash_register_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "store_members_cash_register_id_fkey"
            columns: ["cash_register_id"]
            isOneToOne: false
            referencedRelation: "cash_registers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_members_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: true
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "store_members_store_id_role_id_fkey"
            columns: ["store_id", "role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["store_id", "id"]
          },
          {
            foreignKeyName: "store_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      stores: {
        Row: {
          id: string
          name: string
          legal_name: string | null
          tax_id: string | null
          address: string | null
          phone: string | null
          email: string | null
          logo_path: string | null
          currency_code: string
          currency_symbol: string
          timezone: string
          active: boolean
          created_at: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          id?: string
          name: string
          legal_name?: string | null
          tax_id?: string | null
          address?: string | null
          phone?: string | null
          email?: string | null
          logo_path?: string | null
          currency_code?: string
          currency_symbol?: string
          timezone?: string
          active?: boolean
          created_at?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: string
          name?: string
          legal_name?: string | null
          tax_id?: string | null
          address?: string | null
          phone?: string | null
          email?: string | null
          logo_path?: string | null
          currency_code?: string
          currency_symbol?: string
          timezone?: string
          active?: boolean
          created_at?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      suppliers: {
        Row: {
          id: string
          store_id: string
          name: string
          tax_id: string | null
          contact_name: string | null
          phone: string | null
          email: string | null
          address: string | null
          notes: string | null
          active: boolean
          created_at: string
          created_by: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          id?: string
          store_id: string
          name: string
          tax_id?: string | null
          contact_name?: string | null
          phone?: string | null
          email?: string | null
          address?: string | null
          notes?: string | null
          active?: boolean
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          name?: string
          tax_id?: string | null
          contact_name?: string | null
          phone?: string | null
          email?: string | null
          address?: string | null
          notes?: string | null
          active?: boolean
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "suppliers_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
        ]
      }
      units: {
        Row: {
          id: string
          store_id: string
          code: string
          name: string
          symbol: string
          allows_fraction: boolean
          ref_unit_id: string | null
          ref_factor: number | null
          is_system: boolean
          active: boolean
          sort_order: number
          created_at: string
          created_by: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          id?: string
          store_id: string
          code: string
          name: string
          symbol: string
          allows_fraction?: boolean
          ref_unit_id?: string | null
          ref_factor?: number | null
          is_system?: boolean
          active?: boolean
          sort_order?: number
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: string
          store_id?: string
          code?: string
          name?: string
          symbol?: string
          allows_fraction?: boolean
          ref_unit_id?: string | null
          ref_factor?: number | null
          is_system?: boolean
          active?: boolean
          sort_order?: number
          created_at?: string
          created_by?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "units_store_id_fkey"
            columns: ["store_id"]
            isOneToOne: false
            referencedRelation: "stores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "units_store_id_ref_unit_id_fkey"
            columns: ["store_id", "ref_unit_id"]
            isOneToOne: false
            referencedRelation: "units"
            referencedColumns: ["store_id", "id"]
          },
        ]
      }
    }
    Views: {
      v_customer_list: {
        Row: {
          id: string | null
          store_id: string | null
          full_name: string | null
          phone: string | null
          address: string | null
          id_number: string | null
          credit_limit: number | null
          credit_days: number | null
          credit_blocked: boolean | null
          active: boolean | null
          notes: string | null
          created_at: string | null
          balance: number | null
          available_credit: number | null
          open_invoices: number | null
          overdue_amount: number | null
          oldest_due_date: string | null
          is_overdue: boolean | null
        }
        Relationships: []
      }
      v_product_list: {
        Row: {
          id: string | null
          store_id: string | null
          sku: string | null
          barcode: string | null
          name: string | null
          description: string | null
          active: boolean | null
          track_inventory: boolean | null
          min_stock: number | null
          image_path: string | null
          created_at: string | null
          updated_at: string | null
          category_id: string | null
          category_name: string | null
          parent_category_id: string | null
          parent_category_name: string | null
          supplier_id: string | null
          base_unit_id: string | null
          base_unit_name: string | null
          base_unit_symbol: string | null
          base_product_unit_id: string | null
          base_price: number | null
          quantity: number | null
          is_low: boolean | null
          avg_cost: number | null
          presentations_count: number | null
          base_allows_fraction: boolean | null
        }
        Relationships: []
      }
      v_product_stock: {
        Row: {
          product_id: string | null
          store_id: string | null
          sku: string | null
          name: string | null
          category_id: string | null
          active: boolean | null
          track_inventory: boolean | null
          min_stock: number | null
          quantity: number | null
          base_unit_id: string | null
          base_unit_name: string | null
          base_unit_symbol: string | null
          is_low: boolean | null
        }
        Relationships: []
      }
    }
    Functions: {
      adjust_inventory: { Args: { p_store_id: string; p_product_id: string; p_mode: string; p_quantity: number; p_reason: string; p_product_unit_id?: string; p_unit_cost?: number; p_client_op_id?: string }; Returns: number }
      bank_accounts_summary: { Args: { p_store_id: string }; Returns: Json }
      cash_open_permits_overview: { Args: { p_store_id: string }; Returns: Json }
      cash_open_status: { Args: { p_store_id: string }; Returns: Json }
      cash_withdrawals: { Args: { p_store_id: string; p_from: string; p_to: string }; Returns: Json }
      change_product_base_unit: { Args: { p_store_id: string; p_product_id: string; p_unit_id: string; p_allows_fraction: boolean }; Returns: undefined }
      close_cash_session: { Args: { p_session_id: string; p_counted_amount: number; p_notes?: string }; Returns: Json }
      configure_pos_device: { Args: { p_store_id: string; p_device_id: string; p_name: string; p_register_id: string; p_series: string }; Returns: undefined }
      correct_customer_payment: { Args: { p_store_id: string; p_payment_id: string; p_client_op_id: string; p_amount: number; p_method: string; p_reason: string; p_bank_account_id?: string; p_reference?: string }; Returns: Json }
      create_product: { Args: { p_store_id: string; p_product: Json; p_presentations?: Json; p_initial_qty?: number; p_initial_cost?: number; p_client_op_id?: string }; Returns: string }
      create_purchase: { Args: { p_store_id: string; p_client_op_id: string; p_items: Json; p_supplier_id?: string; p_document_number?: string; p_purchase_date?: string; p_notes?: string; p_paid_from_cash?: boolean }; Returns: Json }
      create_sale: { Args: { p_store_id: string; p_client_op_id: string; p_items: Json; p_payments?: Json; p_customer_id?: string; p_global_discount?: number; p_cash_received?: number; p_due_date?: string; p_notes?: string; p_credit_override?: boolean; p_customer_label?: string }; Returns: Json }
      customer_sales_items: { Args: { p_store_id: string; p_customer_id: string; p_sale_ids?: string[]; p_only_credit?: boolean }; Returns: Json }
      dashboard_summary: { Args: { p_store_id: string; p_date?: string }; Returns: Json }
      delete_product: { Args: { p_store_id: string; p_product_id: string; p_reason?: string }; Returns: undefined }
      delete_product_unit: { Args: { p_store_id: string; p_product_unit_id: string }; Returns: undefined }
      deposit_cash_to_bank: { Args: { p_store_id: string; p_account_id: string; p_amount: number; p_description: string; p_client_op_id: string }; Returns: number }
      device_snapshot: { Args: { p_store_id: string; p_device_token: string }; Returns: Json }
      edit_sale: { Args: { p_store_id: string; p_sale_id: string; p_client_op_id: string; p_reason: string; p_items: Json; p_payments?: Json; p_customer_id?: string; p_sale_date?: string; p_due_date?: string; p_notes?: string; p_credit_override?: boolean }; Returns: Json }
      employee_take_cash: { Args: { p_store_id: string; p_employee_id: string; p_client_op_id: string; p_amount: number; p_description: string }; Returns: string }
      employee_take_product: { Args: { p_store_id: string; p_employee_id: string; p_client_op_id: string; p_items: Json }; Returns: Json }
      employee_void_cash: { Args: { p_store_id: string; p_charge_id: string }; Returns: undefined }
      employees_overview: { Args: { p_store_id: string }; Returns: Json }
      get_audit_log: { Args: { p_store_id: string; p_from: string; p_to: string; p_user_id?: string; p_entity?: string; p_search?: string; p_limit?: number; p_offset?: number }; Returns: Json }
      get_cash_session: { Args: { p_session_id: string }; Returns: Json }
      get_inventory_movements: { Args: { p_store_id: string; p_product_id?: string; p_type?: string; p_from?: string; p_to?: string; p_limit?: number; p_offset?: number }; Returns: Json }
      get_my_cash_session: { Args: { p_store_id: string }; Returns: Json }
      get_my_context: { Args: Record<PropertyKey, never>; Returns: Json }
      get_sale_costs: { Args: { p_sale_id: string }; Returns: Json }
      inventory_summary: { Args: { p_store_id: string }; Returns: Json }
      keepalive: { Args: Record<PropertyKey, never>; Returns: Json }
      list_offline_ops: { Args: { p_store_id: string; p_state?: string; p_kind?: string; p_limit?: number; p_offset?: number }; Returns: Json }
      list_store_users: { Args: { p_store_id: string }; Returns: Json }
      my_employee_charges: { Args: { p_store_id: string }; Returns: Json }
      offline_review_count: { Args: { p_store_id: string }; Returns: number }
      open_cash_session: { Args: { p_store_id: string; p_register_id: string; p_opening_amount: number; p_notes?: string }; Returns: string }
      owner_overview: { Args: { p_store_id: string }; Returns: Json }
      owner_pay: { Args: { p_store_id: string; p_client_op_id: string; p_amount: number; p_notes?: string }; Returns: string }
      owner_take_products: { Args: { p_store_id: string; p_client_op_id: string; p_items: Json }; Returns: Json }
      owner_void_payment: { Args: { p_store_id: string; p_payment_id: string; p_reason?: string }; Returns: undefined }
      owner_void_take: { Args: { p_store_id: string; p_take_id: string; p_reason?: string }; Returns: undefined }
      pay_employee: { Args: { p_store_id: string; p_employee_id: string; p_client_op_id: string; p_gross: number; p_notes?: string }; Returns: Json }
      permit_cash_open: { Args: { p_store_id: string; p_user_id: string; p_date: string; p_opening_amount?: number }; Returns: string }
      provision_store: { Args: { p_store_name: string; p_admin_user_id: string; p_admin_full_name?: string }; Returns: string }
      register_bank_movement: { Args: { p_store_id: string; p_account_id: string; p_type: string; p_amount: number; p_description: string; p_client_op_id: string }; Returns: number }
      register_cash_movement: { Args: { p_store_id: string; p_type: string; p_amount: number; p_description: string; p_client_op_id?: string; p_from_profit?: boolean }; Returns: number }
      register_customer_payment: { Args: { p_store_id: string; p_client_op_id: string; p_customer_id: string; p_amount: number; p_method: string; p_reference?: string; p_notes?: string; p_allocations?: Json; p_bank_account_id?: string }; Returns: Json }
      report_cash: { Args: { p_store_id: string; p_from: string; p_to: string }; Returns: Json }
      report_inventory: { Args: { p_store_id: string }; Returns: Json }
      report_products: { Args: { p_store_id: string; p_from: string; p_to: string; p_limit?: number }; Returns: Json }
      report_purchases: { Args: { p_store_id: string; p_from: string; p_to: string }; Returns: Json }
      report_receivables: { Args: { p_store_id: string }; Returns: Json }
      report_sales: { Args: { p_store_id: string; p_from: string; p_to: string }; Returns: Json }
      reregister_customer_payment: { Args: { p_store_id: string; p_payment_id: string; p_client_op_id: string; p_amount: number; p_method: string; p_reference?: string; p_notes?: string; p_allocations?: Json; p_bank_account_id?: string }; Returns: Json }
      return_cash_withdrawal: { Args: { p_store_id: string; p_movement_id: number; p_reason: string }; Returns: number }
      review_offline_op: { Args: { p_store_id: string; p_op_id: string; p_note: string }; Returns: Json }
      revoke_cash_open_permit: { Args: { p_store_id: string; p_permit_id: string }; Returns: undefined }
      revoke_pos_device: { Args: { p_store_id: string; p_device_id: string }; Returns: undefined }
      sales_totals: { Args: { p_store_id: string; p_from: string; p_to: string }; Returns: Json }
      save_employee: { Args: { p_store_id: string; p_id: string; p_full_name: string; p_phone: string; p_pay_period: string; p_pay_amount: number; p_active?: boolean; p_user_id?: string }; Returns: string }
      save_member_access: { Args: { p_store_id: string; p_member_id: string; p_full_name: string; p_admin: boolean; p_permissions: string[] }; Returns: undefined }
      save_member_profile: { Args: { p_store_id: string; p_member_id: string; p_full_name: string; p_phone: string }; Returns: undefined }
      save_role: { Args: { p_store_id: string; p_role_id: string; p_code: string; p_name: string; p_description: string; p_permissions: string[] }; Returns: string }
      set_employee_attendance: { Args: { p_store_id: string; p_employee_id: string; p_date: string; p_present: boolean }; Returns: boolean }
      set_member_active: { Args: { p_store_id: string; p_member_id: string; p_active: boolean }; Returns: undefined }
      set_member_pin: { Args: { p_store_id: string; p_member_id: string; p_pin: string }; Returns: undefined }
      set_member_register: { Args: { p_store_id: string; p_member_id: string; p_register_id: string }; Returns: undefined }
      set_product_cost: { Args: { p_store_id: string; p_product_id: string; p_cost: number; p_reason?: string }; Returns: number }
      svc_add_store_member: { Args: { p_store: string; p_user: string; p_role: string; p_actor: string; p_full_name?: string }; Returns: string }
      svc_create_pin_member: { Args: { p_store: string; p_user: string; p_actor: string; p_full_name: string; p_pin: string; p_admin: boolean; p_permissions: string[] }; Returns: string }
      svc_device_profiles: { Args: { p_token_hash: string }; Returns: Json }
      svc_find_user_by_email: { Args: { p_email: string }; Returns: string }
      svc_pin_check: { Args: { p_token_hash: string; p_member_id: string; p_pin: string }; Returns: Json }
      svc_register_device: { Args: { p_user: string; p_store: string; p_token_hash: string; p_name: string }; Returns: Json }
      svc_user_has_permission: { Args: { p_user: string; p_store: string; p_perm: string }; Returns: boolean }
      sync_offline_op: { Args: { p_store_id: string; p_device_token: string; p_op: Json }; Returns: Json }
      sync_offline_sale: { Args: { p_store_id: string; p_device_token: string; p_op: Json }; Returns: Json }
      unit_conversion_factor: { Args: { p_from: string; p_to: string }; Returns: number }
      unlock_member_pin: { Args: { p_store_id: string; p_member_id: string }; Returns: undefined }
      update_store_member: { Args: { p_member_id: string; p_role_id: string; p_active: boolean }; Returns: undefined }
      void_customer_payment: { Args: { p_store_id: string; p_payment_id: string; p_reason: string }; Returns: undefined }
      void_purchase: { Args: { p_store_id: string; p_purchase_id: string; p_reason: string }; Returns: undefined }
      void_sale: { Args: { p_store_id: string; p_sale_id: string; p_reason: string }; Returns: undefined }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type PublicSchema = Database['public']
export type Tables<T extends keyof PublicSchema['Tables']> = PublicSchema['Tables'][T]['Row']
export type TablesInsert<T extends keyof PublicSchema['Tables']> = PublicSchema['Tables'][T]['Insert']
export type TablesUpdate<T extends keyof PublicSchema['Tables']> = PublicSchema['Tables'][T]['Update']
export type Views<T extends keyof PublicSchema['Views']> = PublicSchema['Views'][T]['Row']

