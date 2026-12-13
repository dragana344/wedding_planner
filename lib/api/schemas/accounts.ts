// lib/api/schemas/accounts.ts
//
// Logins and passwords: couple login, venue manager elevation, owner-only manager management, password changes.
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";
import { PASSWORD_LENGTH_ERROR } from "@/lib/security/password";
import { INVALID_JSON_ERROR } from "@/lib/api/schemas/messages";
import { NAME_MAX, newPassword } from "@/lib/api/schemas/primitives";

// ---------------------------------------------------------------------------
// Couple: login

export const LOGIN_REQUIRED_ERROR = "Задолжителни се корисничкото име и лозинката.";
export const loginBody = z.object(
  {
    username: z.string({ error: LOGIN_REQUIRED_ERROR }).min(1, { error: LOGIN_REQUIRED_ERROR }).max(NAME_MAX),
    password: z.string({ error: LOGIN_REQUIRED_ERROR }).min(1, { error: LOGIN_REQUIRED_ERROR }).max(1000),
  },
  { error: INVALID_JSON_ERROR },
);

// ---------------------------------------------------------------------------
// Venue manager elevation

export const MANAGER_ELEVATION_REQUIRED_ERROR = "Задолжителни се името и лозинката.";
export const managerElevationBody = z.object(
  {
    name: z.string({ error: MANAGER_ELEVATION_REQUIRED_ERROR }).min(1, { error: MANAGER_ELEVATION_REQUIRED_ERROR }).max(NAME_MAX),
    password: z.string({ error: MANAGER_ELEVATION_REQUIRED_ERROR }).min(1, { error: MANAGER_ELEVATION_REQUIRED_ERROR }).max(1000),
  },
  { error: INVALID_JSON_ERROR },
);
export const managerDeauthorizeBody = z.object(
  { token: z.string({ error: INVALID_JSON_ERROR }).min(1) },
  { error: INVALID_JSON_ERROR },
);

// ---------------------------------------------------------------------------
// Owner-only manager management (Plan 3)

export const ADD_MANAGER_REQUIRED_ERROR = "Внесете име и лозинка.";
export const addManagerBody = z.object(
  {
    name: z.string({ error: ADD_MANAGER_REQUIRED_ERROR }).min(1).max(NAME_MAX),
    password: newPassword,
  },
  { error: ADD_MANAGER_REQUIRED_ERROR },
);

export const CURRENT_PASSWORD_REQUIRED_ERROR = "Внесете ја тековната лозинка.";

// Final review finding: a manager could change their own password without
// proving they know the current one — anyone at an unattended computer with
// a manager already logged in could lock the real manager out.
export const changeManagerPasswordBody = z.object(
  {
    currentPassword: z.string({ error: CURRENT_PASSWORD_REQUIRED_ERROR }).min(1, { error: CURRENT_PASSWORD_REQUIRED_ERROR }),
    newPassword,
  },
  { error: PASSWORD_LENGTH_ERROR },
);

/** Group D 4b: the couple (or an organizer) changes their own password on "Сметка". */
export const couplePasswordChangeBody = z.object({
  current_password: z.string({ error: CURRENT_PASSWORD_REQUIRED_ERROR }).min(1, { error: CURRENT_PASSWORD_REQUIRED_ERROR }).max(1000),
  new_password: newPassword,
});

export const regenerateEventPasswordBody = z.object(
  { password: newPassword },
  { error: PASSWORD_LENGTH_ERROR },
);
