// Supabase Auth & Postgres Database Layer
(function () {
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function safeUuid() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      const r = (Math.random() * 16) | 0;
      const v = c === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function isUuid(v) {
    return typeof v === "string" && UUID_RE.test(v.trim());
  }

  function ensureUuid(v) {
    return isUuid(v) ? v.trim().toLowerCase() : safeUuid();
  }

  let client = null;

  function getClient() {
    if (client) return client;
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      throw new Error("Supabase SDK failed to load. Check your internet connection and reload.");
    }
    const cfg = window.APP_CONFIG || {};
    if (!cfg.supabaseUrl || !cfg.supabasePublishableKey) {
      throw new Error("Missing Supabase configuration in config.js.");
    }
    client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
    return client;
  }

  function mapBusinessFromDb(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      gstin: row.gstin || "",
      address: row.address || "",
      state: row.state_code || "",
      phone: row.phone || "",
      email: row.email || "",
      pan: row.pan || "",
      prefix: row.invoice_prefix || "INV",
      activeTemplate: row.active_template || "T001"
    };
  }

  function mapCustomerFromDb(row) {
    return {
      id: row.id,
      name: row.name,
      trade: row.trade_name || "",
      gstin: row.gstin || "",
      consigneeGstin: row.consignee_gstin || "",
      address: row.address || "",
      state: row.state_code || "",
      shipAddress: row.ship_address || "",
      shipState: row.ship_state_code || "",
      phone: row.phone || "",
      email: row.email || ""
    };
  }

  function mapHsnFromDb(row) {
    return {
      id: row.id,
      code: row.code,
      desc: row.description,
      gst: Number(row.gst_rate || 0),
      cess: Number(row.cess_rate || 0)
    };
  }

  function mapInvoiceFromDb(row) {
    const items = Array.isArray(row.invoice_items)
      ? [...row.invoice_items]
          .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
          .map((it) => ({
            id: it.id,
            code: it.hsn_code || "",
            desc: it.description || "",
            narr: it.narration || "",
            qty: Number(it.qty || 0),
            unit: it.unit || "NOS",
            rate: Number(it.rate || 0),
            discount: Number(it.discount || 0),
            gst: Number(it.gst_rate || 0),
            gstRate: Number(it.gst_rate || 0),
            cess: Number(it.cess_amount || 0),
            cessRate: Number(it.cess_rate || 0),
            taxable: Number(it.taxable_amount || 0),
            taxAmount: Number(it.tax_amount || 0)
          }))
      : [];

    const payments = Array.isArray(row.invoice_payments)
      ? [...row.invoice_payments]
          .sort((a, b) => String(a.payment_date).localeCompare(String(b.payment_date)))
          .map((p) => ({
            id: p.id,
            date: p.payment_date,
            amount: Number(p.amount || 0),
            mode: p.mode || "Bank transfer",
            reference: p.reference || ""
          }))
      : [];

    return {
      id: row.id,
      customerId: row.customer_id || null,
      number: row.invoice_number,
      date: row.invoice_date,
      fy: row.financial_year,
      pos: row.place_of_supply,
      reverse: !!row.reverse_charge,
      category: row.supply_category || "domestic",
      template: row.template_id || "T001",
      status: row.status || "Issued",
      customer: row.customer_snapshot || {},
      items,
      payments,
      paidAmount: Number(row.legacy_paid_amount || 0),
      taxable: Number(row.taxable_total || 0),
      cgst: Number(row.cgst_total || 0),
      sgst: Number(row.sgst_total || 0),
      igst: Number(row.igst_total || 0),
      cess: Number(row.cess_total || 0),
      total: Number(row.grand_total || 0),
      irn: row.irn || "",
      ackNo: row.ack_no || "",
      ackDate: row.ack_date || "",
      notes: row.notes || ""
    };
  }

  function mapNoteFromDb(row) {
    return {
      id: row.id,
      invoiceId: row.invoice_id,
      number: row.note_number,
      type: row.note_type,
      date: row.note_date,
      fy: row.financial_year,
      invoiceNumber: row.invoice_number,
      customer: row.customer_name,
      reason: row.reason || "",
      status: row.status || "Issued",
      taxable: Number(row.taxable_total || 0),
      cgst: Number(row.cgst_total || 0),
      sgst: Number(row.sgst_total || 0),
      igst: Number(row.igst_total || 0),
      cess: Number(row.cess_total || 0),
      total: Number(row.grand_total || 0)
    };
  }

  function buildInvoiceRpcArgs(inv) {
    const pInvoice = {
      id: ensureUuid(inv.id),
      customer_id: isUuid(inv.customerId) ? inv.customerId : null,
      invoice_number: inv.number,
      invoice_date: inv.date,
      financial_year: inv.fy,
      place_of_supply: inv.pos,
      reverse_charge: !!inv.reverse,
      supply_category: inv.category || "domestic",
      template_id: inv.template || "T001",
      status: inv.status || "Issued",
      customer_snapshot: inv.customer || {},
      taxable_total: Number(inv.taxable || 0),
      cgst_total: Number(inv.cgst || 0),
      sgst_total: Number(inv.sgst || 0),
      igst_total: Number(inv.igst || 0),
      cess_total: Number(inv.cess || 0),
      grand_total: Number(inv.total || 0),
      legacy_paid_amount: Number(inv.paidAmount || 0),
      irn: inv.irn || "",
      ack_no: inv.ackNo || "",
      ack_date: inv.ackDate || "",
      notes: inv.notes || ""
    };

    const pItems = (inv.items || []).map((it) => ({
      id: ensureUuid(it.id),
      hsn_code: it.code || "",
      description: it.desc || "",
      narration: it.narr || "",
      qty: Number(it.qty || 0),
      unit: it.unit || "NOS",
      rate: Number(it.rate || 0),
      discount: Number(it.discount || 0),
      gst_rate: Number(it.gstRate !== undefined ? it.gstRate : it.gst || 0),
      cess_rate: Number(it.cessRate !== undefined ? it.cessRate : 0),
      taxable_amount: Number(it.taxable || 0),
      tax_amount: Number(it.taxAmount || 0),
      cess_amount: Number(it.cess || 0)
    }));

    return { p_invoice: pInvoice, p_items: pItems };
  }

  window.DB = {
    safeUuid,
    ensureUuid,

    async init(onAuthState) {
      const sb = getClient();
      sb.auth.onAuthStateChange((event, session) => {
        onAuthState(event, session);
      });
      const { data, error } = await sb.auth.getSession();
      if (error) throw error;
      return data.session;
    },

    async signUp(email, password, fullName) {
      const sb = getClient();
      const redirectTo = window.location.origin + window.location.pathname;
      const { data, error } = await sb.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: redirectTo,
          data: { full_name: fullName || "" }
        }
      });
      if (error) throw error;
      return data;
    },

    async signIn(email, password) {
      const sb = getClient();
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return data;
    },

    async signOut() {
      const sb = getClient();
      const { error } = await sb.auth.signOut();
      if (error) throw error;
    },

    async resetPassword(email) {
      const sb = getClient();
      const redirectTo = window.location.origin + window.location.pathname;
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) throw error;
    },

    async updatePassword(newPassword) {
      const sb = getClient();
      const { data, error } = await sb.auth.updateUser({ password: newPassword });
      if (error) throw error;
      return data;
    },

    async resendConfirmation(email) {
      const sb = getClient();
      const redirectTo = window.location.origin + window.location.pathname;
      const { error } = await sb.auth.resend({
        type: "signup",
        email,
        options: { emailRedirectTo: redirectTo }
      });
      if (error) throw error;
    },

    async fetchAllUserData() {
      const sb = getClient();
      const [bizRes, custRes, hsnRes, invRes, noteRes] = await Promise.all([
        sb.from("businesses").select("*").maybeSingle(),
        sb.from("customers").select("*").order("name", { ascending: true }),
        sb.from("hsn_codes").select("*").order("code", { ascending: true }),
        sb.from("invoices").select("*, invoice_items(*), invoice_payments(*)").order("invoice_date", { ascending: true }),
        sb.from("credit_debit_notes").select("*").order("note_date", { ascending: true })
      ]);

      for (const r of [bizRes, custRes, hsnRes, invRes, noteRes]) {
        if (r.error) throw r.error;
      }

      return {
        business: mapBusinessFromDb(bizRes.data),
        customers: (custRes.data || []).map(mapCustomerFromDb),
        hsn: (hsnRes.data || []).map(mapHsnFromDb),
        invoices: (invRes.data || []).map(mapInvoiceFromDb),
        notes: (noteRes.data || []).map(mapNoteFromDb)
      };
    },

    async saveBusiness(b) {
      const sb = getClient();
      const { data, error } = await sb
        .from("businesses")
        .upsert(
          {
            name: b.name,
            gstin: b.gstin || "",
            address: b.address || "",
            state_code: b.state,
            phone: b.phone || "",
            email: b.email || "",
            pan: b.pan || "",
            invoice_prefix: b.prefix || "INV",
            active_template: b.activeTemplate || "T001"
          },
          { onConflict: "user_id" }
        )
        .select("*")
        .single();
      if (error) throw error;
      return mapBusinessFromDb(data);
    },

    async saveActiveTemplate(businessId, templateId) {
      if (!businessId) return;
      const sb = getClient();
      const { error } = await sb
        .from("businesses")
        .update({ active_template: templateId })
        .eq("id", businessId);
      if (error) throw error;
    },

    async saveCustomer(c) {
      const sb = getClient();
      const payload = {
        id: ensureUuid(c.id),
        name: c.name,
        trade_name: c.trade || "",
        gstin: c.gstin || "",
        consignee_gstin: c.consigneeGstin || "",
        address: c.address || "",
        state_code: c.state,
        ship_address: c.shipAddress || "",
        ship_state_code: c.shipState || "",
        phone: c.phone || "",
        email: c.email || ""
      };
      const { data, error } = await sb
        .from("customers")
        .upsert(payload, { onConflict: "id" })
        .select("*")
        .single();
      if (error) throw error;
      return mapCustomerFromDb(data);
    },

    async deleteCustomer(id) {
      const sb = getClient();
      const { error } = await sb.from("customers").delete().eq("id", id);
      if (error) throw error;
    },

    async saveHsn(h) {
      const sb = getClient();
      const payload = {
        id: ensureUuid(h.id),
        code: h.code,
        description: h.desc,
        gst_rate: Number(h.gst || 0),
        cess_rate: Number(h.cess || 0)
      };
      const { data, error } = await sb
        .from("hsn_codes")
        .upsert(payload, { onConflict: "id" })
        .select("*")
        .single();
      if (error) throw error;
      return mapHsnFromDb(data);
    },

    async deleteHsn(id) {
      const sb = getClient();
      const { error } = await sb.from("hsn_codes").delete().eq("id", id);
      if (error) throw error;
    },

    async saveInvoice(inv) {
      const sb = getClient();
      const args = buildInvoiceRpcArgs(inv);
      const { data, error } = await sb.rpc("save_invoice_with_items", args);
      if (error) throw error;
      return data;
    },

    async cancelInvoice(id) {
      const sb = getClient();
      const { error } = await sb.from("invoices").update({ status: "Cancelled" }).eq("id", id);
      if (error) throw error;
    },

    async deleteDraftInvoice(id) {
      const sb = getClient();
      const { error } = await sb
        .from("invoices")
        .delete()
        .eq("id", id)
        .eq("status", "Draft");
      if (error) throw error;
    },

    async addPayment(invoiceId, payment) {
      const sb = getClient();
      const { data, error } = await sb
        .from("invoice_payments")
        .insert({
          id: ensureUuid(payment.id),
          invoice_id: invoiceId,
          payment_date: payment.date,
          amount: Number(payment.amount),
          mode: payment.mode || "Bank transfer",
          reference: payment.reference || ""
        })
        .select("*")
        .single();
      if (error) throw error;
      return {
        id: data.id,
        date: data.payment_date,
        amount: Number(data.amount),
        mode: data.mode,
        reference: data.reference || ""
      };
    },

    async saveNote(n) {
      const sb = getClient();
      const payload = {
        id: ensureUuid(n.id),
        invoice_id: n.invoiceId,
        note_number: n.number,
        note_type: n.type,
        note_date: n.date,
        financial_year: n.fy,
        invoice_number: n.invoiceNumber,
        customer_name: n.customer,
        reason: n.reason || "",
        status: n.status || "Issued",
        taxable_total: Number(n.taxable || 0),
        cgst_total: Number(n.cgst || 0),
        sgst_total: Number(n.sgst || 0),
        igst_total: Number(n.igst || 0),
        cess_total: Number(n.cess || 0),
        grand_total: Number(n.total || 0)
      };
      const { data, error } = await sb
        .from("credit_debit_notes")
        .upsert(payload, { onConflict: "id" })
        .select("*")
        .single();
      if (error) throw error;
      return mapNoteFromDb(data);
    },

    async cancelNote(id) {
      const sb = getClient();
      const { error } = await sb
        .from("credit_debit_notes")
        .update({ status: "Cancelled" })
        .eq("id", id);
      if (error) throw error;
    },

    async importFullDataset(payload, existingData) {
      const sb = getClient();
      const existingCustomers = existingData?.customers || [];
      const existingHsn = existingData?.hsn || [];
      const existingInvoices = existingData?.invoices || [];
      const existingNotes = existingData?.notes || [];

      // 1. Business profile
      if (payload.business && payload.business.name && payload.business.state) {
        await this.saveBusiness({
          ...payload.business,
          activeTemplate: payload.activeInvoiceTemplate || payload.business.activeTemplate || "T001"
        });
      }

      // 2. Customers (remap non-UUIDs, avoid duplicate name+state/GSTIN)
      const customerIdMap = new Map();
      for (const c of payload.customers || []) {
        if (!c || !c.name || !c.state) continue;
        const match = existingCustomers.find(
          (ec) =>
            (c.gstin && ec.gstin && ec.gstin.toUpperCase() === c.gstin.toUpperCase()) ||
            (ec.name.toLowerCase() === c.name.toLowerCase() && ec.state === c.state)
        );
        const mappedId = match ? match.id : ensureUuid(c.id);
        if (c.id) customerIdMap.set(c.id, mappedId);
        await this.saveCustomer({ ...c, id: mappedId });
      }

      // 3. HSN/SAC codes (dedupe by code)
      for (const h of payload.hsn || []) {
        if (!h || !h.code || !h.desc) continue;
        const match = existingHsn.find(
          (eh) => eh.code.trim().toLowerCase() === String(h.code).trim().toLowerCase()
        );
        const mappedId = match ? match.id : ensureUuid(h.id);
        await this.saveHsn({ ...h, id: mappedId });
      }

      // 4. Invoices + Items + Payments (dedupe by invoice number)
      const invoiceIdMap = new Map();
      for (const rawInv of payload.invoices || []) {
        if (!rawInv || !rawInv.number || !rawInv.date) continue;
        const existingInv = existingInvoices.find(
          (ei) => ei.number.trim().toLowerCase() === String(rawInv.number).trim().toLowerCase()
        );
        const mappedInvId = existingInv ? existingInv.id : ensureUuid(rawInv.id);
        if (rawInv.id) invoiceIdMap.set(rawInv.id, mappedInvId);

        const rawCust = rawInv.customer || {};
        const mappedCustId = rawCust.id && customerIdMap.has(rawCust.id)
          ? customerIdMap.get(rawCust.id)
          : (isUuid(rawInv.customerId) ? rawInv.customerId : null);

        const normalizedItems = (rawInv.items || []).map((it) => {
          const taxable = Number(it.taxable || 0);
          const gstRate = Number.isFinite(Number(it.gstRate))
            ? Number(it.gstRate)
            : (it.taxAmount !== undefined ? Number(it.gst || 0) : (taxable > 0 ? Math.round((Number(it.gst || 0) / taxable) * 10000) / 100 : Number(it.gst || 0)));
          const taxAmount = it.taxAmount !== undefined ? Number(it.taxAmount || 0) : Math.round((taxable * gstRate) / 100 * 100) / 100;
          const cessRate = Number.isFinite(Number(it.cessRate)) ? Number(it.cessRate) : 0;
          const cessAmount = Number(it.cess || 0);
          return {
            ...it,
            id: ensureUuid(it.id),
            gstRate,
            taxAmount,
            cessRate,
            cess: cessAmount
          };
        });

        await this.saveInvoice({
          ...rawInv,
          id: mappedInvId,
          customerId: mappedCustId,
          items: normalizedItems
        });

        // Replace payments cleanly for this imported invoice if payments array exists
        if (Array.isArray(rawInv.payments) && rawInv.payments.length > 0) {
          await sb.from("invoice_payments").delete().eq("invoice_id", mappedInvId);
          for (const p of rawInv.payments) {
            if (!p || !(Number(p.amount) > 0)) continue;
            await this.addPayment(mappedInvId, {
              id: ensureUuid(p.id),
              date: p.date || rawInv.date,
              amount: Number(p.amount),
              mode: p.mode || "Bank transfer",
              reference: p.reference || ""
            });
          }
        }
      }

      // 5. Credit / Debit notes (dedupe by note number)
      const noteList = payload.creditDebitNotes || payload.notes || [];
      for (const n of noteList) {
        if (!n || !n.number || !n.invoiceId) continue;
        const mappedInvId = invoiceIdMap.get(n.invoiceId) || (isUuid(n.invoiceId) ? n.invoiceId : null);
        if (!mappedInvId) continue;
        const existingNote = existingNotes.find(
          (en) => en.number.trim().toLowerCase() === String(n.number).trim().toLowerCase()
        );
        const mappedNoteId = existingNote ? existingNote.id : ensureUuid(n.id);
        await this.saveNote({
          ...n,
          id: mappedNoteId,
          invoiceId: mappedInvId
        });
      }
    }
  };
})();
