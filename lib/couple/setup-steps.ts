// "Чекор по чекор": the couple's guided setup. Pure, so it is unit-tested
// without a database and shared by the shell, the guide page and Почетна.
//
// Every step ticks itself from the event's own data; there is nothing to
// mark by hand. The order is a suggestion (menu before the invitation,
// guests before seating): any step can be opened at any time.
import type { FeatureMap } from "@/lib/entitlements/features";

export interface SetupInput {
  guestCountEstimate: number | null;
  hasContact: boolean;
  hasMenu: boolean;
  agendaCount: number;
  locationCount: number;
  guestTotal: number;
  hasInvitation: boolean;
  invitationsSent: number;
  /** Rooms of the event, and which of them have a confirmed seating plan. */
  roomCount: number;
  confirmedRoomCount: number;
  /** The seating page of the first room that still needs confirming. */
  seatingHref: string;
}

export interface SetupStep {
  key: string;
  title: string;
  /** Why this step matters, in one sentence. */
  why: string;
  /** What to do, in order. */
  how: string[];
  href: string;
  cta: string;
  done: boolean;
  /** Where the couple stands right now, e.g. "4 гости на листата". */
  status: string;
}

export interface SetupProgress {
  steps: SetupStep[];
  doneCount: number;
  /** Index of the first step that is not done; null once everything is done. */
  currentIndex: number | null;
}

const AGENDA_MIN = 2;

function guests(n: number): string {
  return n === 1 ? "1 гостин" : `${n} гости`;
}

export function buildSetupSteps(input: SetupInput, features: Partial<FeatureMap>): SetupProgress {
  const on = (key: keyof FeatureMap) => features[key]?.enabled !== false;
  const halfOfGuests = Math.max(1, Math.ceil(input.guestTotal / 2));

  const all: (SetupStep & { enabled: boolean })[] = [
    {
      key: "guest-count",
      enabled: true,
      title: "Колку гости очекувате?",
      why: "Локалот според оваа бројка ја подготвува салата, масите и храната.",
      how: ["На Почетна, во горната картичка, кликнете на бројот на гости.", "Внесете приближна бројка и зачувајте. Подоцна може да ја смените."],
      href: "/couple",
      cta: "Отвори Почетна",
      done: (input.guestCountEstimate ?? 0) > 0,
      status: input.guestCountEstimate ? `Внесено: ${guests(input.guestCountEstimate)}` : "Уште не е внесено",
    },
    {
      key: "contact",
      enabled: true,
      title: "Оставете контакт",
      why: "За локалот да може да ве добие, и за известувања кога гостите одговараат.",
      how: ["На Почетна најдете „Контакт“.", "Внесете е-пошта или телефон и зачувајте."],
      href: "/couple",
      cta: "Отвори Почетна",
      done: input.hasContact,
      status: input.hasContact ? "Контактот е внесен" : "Нема контакт",
    },
    {
      key: "menu",
      enabled: true,
      title: "Изберете мени",
      why: "Менито се гледа на поканата, а гостите при потврда избираат кое јадење го сакаат.",
      how: ["Отворете „Мени“.", "Изберете едно од менијата што ги нуди локалот, или составете свое."],
      href: "/couple/menu",
      cta: "Отвори Мени",
      done: input.hasMenu,
      status: input.hasMenu ? "Менито е избрано" : "Уште не е избрано мени",
    },
    {
      key: "agenda",
      enabled: on("agenda"),
      title: "Испланирајте го денот",
      why: "Програмата ја гледаат гостите на поканата, за да знаат кога што се случува.",
      how: ["Отворете „Агенда“.", "Додајте ги главните моменти со час: венчавка, пречек, прв танц, вечера."],
      href: "/couple/agenda",
      cta: "Отвори Агенда",
      done: input.agendaCount >= AGENDA_MIN,
      status: `${input.agendaCount} од најмалку ${AGENDA_MIN} точки`,
    },
    {
      key: "locations",
      enabled: on("locations"),
      title: "Додајте ги локациите",
      why: "Гостите на поканата добиваат адреса и копче за мапа за секое место.",
      how: ["Отворете „Локации“.", "Додајте ги местата, на пример црква и матично, со адреса и линк до мапа."],
      href: "/couple/locations",
      cta: "Отвори Локации",
      done: input.locationCount >= 1,
      status: input.locationCount ? `${input.locationCount} ${input.locationCount === 1 ? "локација" : "локации"}` : "Нема додадено локации",
    },
    {
      key: "guests",
      enabled: true,
      title: "Внесете ги гостите",
      why: "Од оваа листа праќате покани, следите кој доаѓа и ги распоредувате по маси.",
      how: ["Отворете „Гости“.", "Додавајте еден по еден, или кликнете „Увези CSV“ за цела листа одеднаш.", "За секој гостин изберете страна и број на лица."],
      href: "/couple/guests",
      cta: "Отвори Гости",
      done: input.guestTotal >= 1,
      status: input.guestTotal ? `${guests(input.guestTotal)} на листата` : "Листата е празна",
    },
    {
      key: "invitation",
      enabled: on("invitation"),
      title: "Направете ја поканата",
      why: "Поканата е една страница со сè: датум, програма, локации, мени и потврда за доаѓање.",
      how: ["Отворете „Покана“.", "Изберете дизајн, напишете порака и по желба додајте фотографија.", "Кликнете „Генерирај линк“."],
      href: "/couple/invitation",
      cta: "Отвори Покана",
      done: input.hasInvitation,
      status: input.hasInvitation ? "Поканата е готова" : "Поканата уште не е направена",
    },
    {
      key: "send",
      enabled: on("personal_invite_links"),
      title: "Испратете ги поканите",
      why: "Секој гостин добива свој линк, па неговиот одговор сам се запишува кај вас.",
      how: ["Отворете „Гости“.", "Отворете гостин, кликнете „Прати покана“ и изберете WhatsApp, Viber, SMS или Email.", "Или „Масовно праќање“ за сите што уште немаат покана."],
      href: "/couple/guests",
      cta: "Отвори Гости",
      done: input.guestTotal > 0 && input.invitationsSent >= halfOfGuests,
      status: `Пратени ${input.invitationsSent} од ${input.guestTotal}, потребни се најмалку ${halfOfGuests}`,
    },
    {
      key: "seating",
      enabled: on("seating") && input.roomCount > 0,
      title: "Распоредете ги гостите по маси",
      why: "Кога распоредот е потврден, го гледа локалот, а гостите на поканата ја наоѓаат својата маса.",
      how: ["Отворете „Распоред“.", "Кликнете на маса и на секое столче изберете гостин.", "Кога сте готови, кликнете „Потврди распоред“."],
      href: input.seatingHref,
      cta: "Отвори Распоред",
      done: input.roomCount > 0 && input.confirmedRoomCount >= input.roomCount,
      status:
        input.roomCount > 1
          ? `Потврдени ${input.confirmedRoomCount} од ${input.roomCount} сали`
          : input.confirmedRoomCount >= input.roomCount
            ? "Распоредот е потврден"
            : "Распоредот уште не е потврден",
    },
  ];

  const steps: SetupStep[] = all.filter((s) => s.enabled).map((s) => ({ key: s.key, title: s.title, why: s.why, how: s.how, href: s.href, cta: s.cta, done: s.done, status: s.status }));
  const first = steps.findIndex((s) => !s.done);
  return { steps, doneCount: steps.filter((s) => s.done).length, currentIndex: first === -1 ? null : first };
}
