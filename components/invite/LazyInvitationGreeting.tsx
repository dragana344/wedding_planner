"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import type { InvitationGreeting as InvitationGreetingComponent } from "./InvitationGreeting";

// The greeting box (video recorder, upload, media helpers) is needed only by a
// guest who has a personal link, unlocked it by name, or answered. It is split
// out of the invitation's first load, still server-rendered where it is shown
// at once (a personal link), so nothing changes there. Where it appears after
// a tap, this placeholder holds the box's height (from its own classes: the
// text-only box has no video block) until the chunk arrives.
const TEXT_ONLY_HEIGHT = 307;
const WITH_VIDEO_HEIGHT = 411;

function placeholder(minHeight: number) {
  return function GreetingPlaceholder() {
    return <div aria-hidden className="mt-6" style={{ minHeight }} />;
  };
}

const importGreeting = () => import("./InvitationGreeting").then((m) => m.InvitationGreeting);
const GreetingWithVideo = dynamic(importGreeting, { loading: placeholder(WITH_VIDEO_HEIGHT) });
const GreetingTextOnly = dynamic(importGreeting, { loading: placeholder(TEXT_ONLY_HEIGHT) });

export function InvitationGreeting(props: ComponentProps<typeof InvitationGreetingComponent>) {
  return props.videoSeconds === 0 ? <GreetingTextOnly {...props} /> : <GreetingWithVideo {...props} />;
}
