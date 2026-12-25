import type { Preview } from "@storybook/nextjs-vite";
import "../app/globals.css";
import "../app/venue/panel.css";
import "../app/venue/venue-ui.css";
import "../app/venue/mobile-venue.css";
import "../app/venue/mobile-venue-dash.css";
import "../app/venue/mobile-venue-res.css";
import "../app/couple/mobile-couple.css";
import "../components/seating/couple-seating.css";
import "../components/couple/theme/event-theme.css";
import "../app/couple/couple-look.css";
import "../app/admin/mobile-admin.css";
// Last, as in the panels' layouts: on phones and tablets their rules must win.
import "../app/tablet.css";
import "../app/phone.css";
import "../app/panel-top.css";
import "../app/side-menu.css";
import "../app/landing.css";
import { bodyFontClasses } from "./fonts";
import { montserrat, nunito } from "../components/marketing/fonts";

document.documentElement.lang = "mk";
document.body.classList.add(...bodyFontClasses.split(" "), montserrat.variable, nunito.variable, "antialiased");

// There is no server behind Storybook. API calls answer with a clear message
// instead of a 404 page, so a story shows the component's own error state.
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
  if (!url.startsWith("/api/")) return realFetch(input, init);
  return new Response(JSON.stringify({ error: "Во Storybook нема сервер: ова е само приказ." }), {
    status: 503,
    headers: { "content-type": "application/json" },
  });
};

const preview: Preview = {
  parameters: {
    layout: "fullscreen",
    nextjs: { appDirectory: true, navigation: { pathname: "/venue" } },
    controls: { expanded: true },
    options: {
      storySort: { order: ["Почетна страна", "Локал", "Пар", "Гости", "Сопственик", "Системски"] },
    },
  },
};

export default preview;
