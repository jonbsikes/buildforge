-- 048: fund_draw_apply — apply a draw-funding plan in ONE transaction.
-- APPLIED 2026-12-16 (dry-run verified against draw #13 as an authenticated admin, rolled back).
--
-- fundDraw (src/app/actions/draws.ts) used to post three journal entries,
-- bump loan balances, flag and lock invoices, create vendor payments and flip
-- the draw status as ~15 separate API calls, guarded by a manual
-- 'submitted' → 'funding' claim and a best-effort revert. A failure part-way
-- could leave some of those writes in place.
--
-- The app now computes the whole plan first (src/lib/draw-funding.ts, pure and
-- unit-tested) and passes it here. Everything below runs in the function's
-- implicit transaction: any error rolls back every write.
--
-- SECURITY INVOKER (the default): runs as the calling user, so the existing
-- RLS policies on every table still apply exactly as they did to the
-- individual API calls.

CREATE OR REPLACE FUNCTION public.fund_draw_apply(
  p_draw_id uuid,
  p_fund_reference text,
  p_journal_entries jsonb,
  p_loan_increments jsonb,
  p_wip_posted_invoice_ids uuid[],
  p_lock_invoice_ids uuid[],
  p_vendor_payments jsonb,
  p_final_status text
)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_status text;
  v_entry jsonb;
  v_vp jsonb;
  v_vp_id uuid;
  v_updated integer;
BEGIN
  IF p_final_status NOT IN ('funded', 'paid') THEN
    RAISE EXCEPTION 'Invalid final status: %', p_final_status;
  END IF;

  -- Lock the draw row. A concurrent call waits here, then sees the new status
  -- and stops — replaces the old 'funding' claim.
  SELECT status INTO v_status FROM loan_draws WHERE id = p_draw_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Draw not found';
  END IF;
  IF v_status <> 'submitted' THEN
    RAISE EXCEPTION 'Only submitted draws can be marked as funded (this draw is %)', v_status;
  END IF;

  -- Never double-post a funding entry.
  IF EXISTS (
    SELECT 1 FROM journal_entries
    WHERE reference = p_fund_reference AND status = 'posted'
  ) THEN
    RAISE EXCEPTION 'A funding journal entry already exists for this draw — review the GL before retrying.';
  END IF;

  -- Journal entries (post_journal_entry re-checks that each one balances).
  FOR v_entry IN SELECT * FROM jsonb_array_elements(p_journal_entries)
  LOOP
    PERFORM post_journal_entry(
      (v_entry->>'entry_date')::date,
      v_entry->>'reference',
      v_entry->>'description',
      v_entry->>'status',
      v_entry->>'source_type',
      (v_entry->>'source_id')::uuid,
      (v_entry->>'loan_id')::uuid,
      (v_entry->>'user_id')::uuid,
      v_entry->'lines'
    );
  END LOOP;

  -- Loan balances: add in place (no read-then-write).
  UPDATE loans l
  SET current_balance = COALESCE(l.current_balance, 0) + inc.amount
  FROM (
    SELECT (e->>'loan_id')::uuid AS loan_id, SUM((e->>'amount')::numeric) AS amount
    FROM jsonb_array_elements(p_loan_increments) AS e
    GROUP BY 1
  ) inc
  WHERE l.id = inc.loan_id;

  -- Invoices whose WIP/AP entry was posted above.
  IF COALESCE(array_length(p_wip_posted_invoice_ids, 1), 0) > 0 THEN
    UPDATE invoices SET wip_ap_posted = true WHERE id = ANY (p_wip_posted_invoice_ids);
    GET DIAGNOSTICS v_updated = ROW_COUNT;
    IF v_updated <> array_length(p_wip_posted_invoice_ids, 1) THEN
      RAISE EXCEPTION 'Could not flag every invoice as WIP-posted (% of %)',
        v_updated, array_length(p_wip_posted_invoice_ids, 1);
    END IF;
  END IF;

  -- Lock invoices against re-draw.
  IF COALESCE(array_length(p_lock_invoice_ids, 1), 0) > 0 THEN
    UPDATE invoices SET pending_draw = false WHERE id = ANY (p_lock_invoice_ids);
    GET DIAGNOSTICS v_updated = ROW_COUNT;
    IF v_updated <> array_length(p_lock_invoice_ids, 1) THEN
      RAISE EXCEPTION 'Could not lock every invoice in the draw (% of %)',
        v_updated, array_length(p_lock_invoice_ids, 1);
    END IF;
  END IF;

  -- One pending vendor payment per vendor, linked to its invoices.
  FOR v_vp IN SELECT * FROM jsonb_array_elements(p_vendor_payments)
  LOOP
    INSERT INTO vendor_payments (draw_id, vendor_id, vendor_name, amount, status)
    VALUES (
      p_draw_id,
      (v_vp->>'vendor_id')::uuid,
      v_vp->>'vendor_name',
      (v_vp->>'amount')::numeric,
      'pending'
    )
    RETURNING id INTO v_vp_id;

    INSERT INTO vendor_payment_invoices (vendor_payment_id, invoice_id)
    SELECT v_vp_id, (inv_id)::uuid
    FROM jsonb_array_elements_text(v_vp->'invoice_ids') AS inv_id;
  END LOOP;

  -- Commit point.
  UPDATE loan_draws SET status = p_final_status WHERE id = p_draw_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.fund_draw_apply(uuid, text, jsonb, jsonb, uuid[], uuid[], jsonb, text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fund_draw_apply(uuid, text, jsonb, jsonb, uuid[], uuid[], jsonb, text) TO authenticated, service_role;
