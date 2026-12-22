import type { Metadata } from "next";
import Link from "next/link";
import { FullInvitation } from "@/components/invite/FullInvitation";
import type { PublicInvitation } from "@/lib/couple/invitations";
import { todayIn } from "@/lib/date";
import { siteUrl } from "@/lib/site";
import "./primer.css";

export const metadata: Metadata = {
  title: "Пример покана | Каде си?",
  description: "Вака изгледа дигиталната покана што гостите ја добиваат на телефон.",
  alternates: { canonical: siteUrl("/primer-pokana") },
};

// The date follows the year, so the sample never shows a wedding that has passed.
export const dynamic = "force-dynamic";

/** Invented names and menu; the page itself is the one real guests open. */
function sample(): PublicInvitation {
  const year = Number(todayIn().slice(0, 4)) + 1;
  return {
    couple_names: "Ана и Марко",
    event_date: `${year}-06-12`,
    start_time: "18:00:00",
    event_type: "wedding",
    venue_name: "Вашата сала",
    room_names: ["Голема сала"],
    template_id: "elegant-gold",
    message: "Би сакале овој ден да го поминеме со Вас.",
    photo_path: null,
    agenda: [
      { time: "16:00", title: "Венчавка", location: "Црква", address: null, map_url: null },
      { time: "18:00", title: "Пречек на гостите", location: "Вашата сала", address: null, map_url: null },
      { time: "20:00", title: "Прв танц", location: null, address: null, map_url: null },
      { time: "23:30", title: "Торта", location: null, address: null, map_url: null },
    ],
    locations: [],
    menus: [
      {
        id: "classic",
        name: "Класично мени",
        dishes: [
          { course: "starter", name: "Шопска салата" },
          { course: "main", name: "Телешко печено" },
          { course: "dessert", name: "Баклава" },
        ],
      },
      {
        id: "lent",
        name: "Посно мени",
        dishes: [
          { course: "starter", name: "Печурки на жар" },
          { course: "main", name: "Полнети пиперки" },
          { course: "dessert", name: "Овошна салата" },
        ],
      },
    ],
  };
}

export default function SampleInvitationPage() {
  return (
    <main className="pp">
      <header className="pp-bar">
        <div>
          <h1>Пример покана</h1>
          <p>Вака ја гледаат гостите на телефон. Имињата се измислени, а формата тука не праќа одговор.</p>
        </div>
        <div className="pp-actions">
          <Link href="/" className="pp-btn">
            Назад
          </Link>
          <Link href="/signup" className="pp-btn pp-btn-main">
            Побарај демо
          </Link>
        </div>
      </header>
      <div className="pp-phone">
        <FullInvitation slug="primer" invitation={sample()} photoUrl={null} preview />
      </div>
    </main>
  );
}
