-- 0243: a fixed search_path on entitlement_locked().
--
-- It was the one function without it, and the one security warning of Supabase's
-- advisor (function_search_path_mutable). It only raises the "not in your plan"
-- message and reads no table, so nothing changes for enforce_entitlements(),
-- its one caller. tests/supabase/rls_guard.test.ts now checks every function.

alter function public.entitlement_locked() set search_path = public, pg_temp;
