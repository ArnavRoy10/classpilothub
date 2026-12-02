-- Run this in Supabase Dashboard → SQL Editor BEFORE deploying the batch-fee code.
-- Marks which month an automatically created invoice belongs to, and makes it impossible
-- to create the same student's invoice for the same month twice (manual invoices keep
-- billing_month empty, so they are never blocked).

alter table student_fees
  add column if not exists billing_month date;

create unique index if not exists student_fees_student_month_key
  on student_fees (student_id, billing_month);
