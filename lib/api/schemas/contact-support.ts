// lib/api/schemas/contact-support.ts
//
// Public contact and demo forms, and support tickets (venue and couple dashboards).
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";
import { INVALID_INPUT_ERROR } from "@/lib/api/schemas/messages";
import { NAME_MAX, TEXT_MAX } from "@/lib/api/schemas/primitives";

// ---------------------------------------------------------------------------
// Public: venue contact form and demo request

export const CONTACT_REQUIRED_ERROR = "Внесете име, е-пошта и порака.";
export const CONTACT_TOO_LONG_ERROR = "Името, е-поштата или пораката се предолги.";
const requiredContactText = (max: number) =>
  z
    .string({ error: CONTACT_REQUIRED_ERROR })
    .refine((v) => v.trim().length > 0, { error: CONTACT_REQUIRED_ERROR })
    .refine((v) => v.length <= max, { error: CONTACT_TOO_LONG_ERROR });
export const contactMessageBody = z.object(
  {
    name: requiredContactText(NAME_MAX),
    email: requiredContactText(254),
    message: requiredContactText(TEXT_MAX),
  },
  { error: CONTACT_REQUIRED_ERROR },
);

// /signup's "request a demo" form (self-signup is closed: the team sets each
// venue up). Same checks as the contact form; the message is optional.
export const DEMO_REQUIRED_ERROR = "Внесете име, локал, град, телефон и е-пошта.";
export const DEMO_EMAIL_ERROR = "Внесете важечка е-пошта.";
const requiredDemoText = (max: number) =>
  z
    .string({ error: DEMO_REQUIRED_ERROR })
    .refine((v) => v.trim().length > 0, { error: DEMO_REQUIRED_ERROR })
    .refine((v) => v.length <= max, { error: CONTACT_TOO_LONG_ERROR });
export const demoRequestBody = z.object(
  {
    name: requiredDemoText(NAME_MAX),
    venue_name: requiredDemoText(NAME_MAX),
    city: requiredDemoText(100),
    phone: requiredDemoText(50),
    email: z
      .string({ error: DEMO_REQUIRED_ERROR })
      .trim()
      .min(1, { error: DEMO_REQUIRED_ERROR })
      .max(254, { error: CONTACT_TOO_LONG_ERROR })
      .email({ error: DEMO_EMAIL_ERROR }),
    message: z.string().max(TEXT_MAX, { error: CONTACT_TOO_LONG_ERROR }).optional(),
  },
  { error: DEMO_REQUIRED_ERROR },
);

// ---------------------------------------------------------------------------
// Support tickets (venue + couple dashboards): one submission shape shared
// by both routes.

export const SUPPORT_TICKET_REQUIRED_ERROR = "Внесете име, проблем и опис.";
const requiredSupportText = (max: number) =>
  z
    .string({ error: SUPPORT_TICKET_REQUIRED_ERROR })
    .refine((v) => v.trim().length > 0, { error: SUPPORT_TICKET_REQUIRED_ERROR })
    .refine((v) => v.length <= max, { error: CONTACT_TOO_LONG_ERROR });
export const supportTicketBody = z.object(
  {
    name: requiredSupportText(NAME_MAX),
    problem: requiredSupportText(NAME_MAX),
    description: requiredSupportText(TEXT_MAX),
  },
  { error: SUPPORT_TICKET_REQUIRED_ERROR },
);

export const SUPPORT_REPLY_REQUIRED_ERROR = "Внесете порака.";
/** A reply in a support ticket's thread (requester side). */
export const supportReplyBody = z.object(
  {
    body: z
      .string({ error: SUPPORT_REPLY_REQUIRED_ERROR })
      .refine((v) => v.trim().length > 0, { error: SUPPORT_REPLY_REQUIRED_ERROR })
      .refine((v) => v.length <= TEXT_MAX, { error: "Пораката е предолга." })
      .transform((v) => v.trim()),
  },
  { error: SUPPORT_REPLY_REQUIRED_ERROR },
);

/** The venue closes ("done") or reopens ("in_progress") a couple's ticket it handles (0206). */
export const venueTicketStatusBody = z.object({ status: z.enum(["in_progress", "done"]) }, { error: INVALID_INPUT_ERROR });
