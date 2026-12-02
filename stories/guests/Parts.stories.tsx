import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { GuestAlbum, OwnUploads, UploadResult, type GuestAlbumFeatures, type OwnUpload } from "@/components/album/GuestAlbum";
import "@/components/album/guest-album.css";
import { RsvpForm } from "@/components/invite/RsvpForm";
import { SeatFinder } from "@/components/invite/SeatFinder";
import { CountdownTimer, DayBanner } from "@/components/invite/countdown";
import { GUEST_TOKEN, invitee } from "../fixtures";

const meta: Meta = { title: "Гости/Делови" };
export default meta;

type Story = StoryObj;

// The album as its page shows it (app/e/[token]/page.tsx): the component
// alone has no stylesheet and no header.
const albumPage = (features?: GuestAlbumFeatures) => (
  <main className="ga-page">
    <header className="ga-header">
      <p className="ga-kicker">Албум</p>
      <h1 className="ga-title">Ана & Марко</h1>
      <p className="ga-date">14 ноември 2026 · Ресторан Панорама</p>
    </header>
    <GuestAlbum token="storybook-album-token" features={features} />
    <p className="ga-footer">Политика за приватност</p>
  </main>
);

// The states the album reaches only after uploading (group D): shown with
// their parts alone, since Storybook has no server to upload to.
const albumParts = (...parts: React.ReactNode[]) => (
  <main className="ga-page">
    <header className="ga-header">
      <p className="ga-kicker">Албум</p>
      <h1 className="ga-title">Ана & Марко</h1>
      <p className="ga-date">14 ноември 2026 · Ресторан Панорама</p>
    </header>
    <div className="ga-stack">{parts}</div>
  </main>
);

const resultCard = (result: React.ReactNode) => (
  <section key="result" className="ga-card">
    <h2 className="ga-h2">Прикачи фотографии и видеа</h2>
    {result}
  </section>
);

const swatch = (color: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="${color}"/></svg>`)}`;

const ownUploads: OwnUpload[] = [
  { id: "1", kind: "photo", url: swatch("#c9a86a"), createdAt: "2026-11-14T21:10:00Z" },
  { id: "2", kind: "video", url: "data:video/mp4;base64,AAAA", createdAt: "2026-11-14T21:05:00Z" },
  { id: "3", kind: "photo", url: swatch("#b0607a"), createdAt: "2026-11-14T20:40:00Z" },
  { id: "4", kind: "photo", url: swatch("#7a9a8c"), createdAt: "2026-11-14T20:15:00Z" },
];

const failedFile = (key: number, name: string, reason: string, waiting = false) => ({ key, file: { name }, reason, waiting });

const card = (node: React.ReactNode) => <div style={{ maxWidth: 520, margin: "0 auto", padding: 24 }}>{node}</div>;

export const RsvpShared: Story = {
  name: "Потврда: заеднички линк",
  render: () => card(<RsvpForm slug="storybook" accentColor="#b0607a" coupleNames="Ана & Марко" venueName="Ресторан Панорама" />),
};

export const RsvpPersonal: Story = {
  name: "Потврда: личен линк",
  render: () => card(<RsvpForm slug="storybook" accentColor="#b0607a" coupleNames="Ана & Марко" invitee={invitee} guestToken={GUEST_TOKEN} />),
};

export const RsvpPersonalConfirmed: Story = {
  name: "Потврда: веќе одговорено",
  render: () =>
    card(
      <RsvpForm
        slug="storybook"
        accentColor="#b0607a"
        invitee={{ ...invitee, rsvpStatus: "confirmed", childrenCount: 1, rsvpComment: "Едвај чекаме!" }}
        guestToken={GUEST_TOKEN}
      />,
    ),
};

export const KadeSedam: Story = {
  name: "Каде седам?",
  render: () => card(<SeatFinder slug="storybook" color="#b0607a" lineColor="#e8d5dc" />),
};

export const Countdown: Story = {
  name: "Одбројување",
  render: () => card(<CountdownTimer target={new Date(Date.now() + 39 * 86_400_000 + 5 * 3_600_000)} color="#b0607a" />),
};

export const CountdownPassed: Story = {
  name: "Одбројување: поминат датум",
  render: () => card(<CountdownTimer target={new Date("2020-01-01T18:00:00")} color="#b0607a" />),
};

// The banner only shows on the day itself and the day before.
const skopjeDay = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Europe/Skopje" });

export const DayToday: Story = {
  name: "Лента: денес е денот",
  render: () => card(<DayBanner eventDate={skopjeDay(0)} color="#b0607a" />),
};

export const DayTomorrow: Story = {
  name: "Лента: утре е денот",
  render: () => card(<DayBanner eventDate={skopjeDay(1)} color="#b0607a" />),
};

export const AlbumAll: Story = {
  name: "Албум: фотографии и видеа",
  render: () => albumPage(),
};

export const AlbumShortVideos: Story = {
  name: "Албум: видеа до 30 секунди",
  render: () => albumPage({ photos: true, videoSeconds: 30 }),
};

export const AlbumPhotosOnly: Story = {
  name: "Албум: само фотографии",
  render: () => albumPage({ photos: true, videoSeconds: 0 }),
};

export const AlbumNothing: Story = {
  name: "Албум: ништо во пакетот",
  render: () => albumPage({ photos: false, videoSeconds: 0 }),
};

export const AlbumOwnUploads: Story = {
  name: "Албум: вашите прикачени",
  render: () => albumParts(<OwnUploads key="mine" items={ownUploads} hasMore onDelete={() => {}} />),
};

export const AlbumBatchPartlyFailed: Story = {
  name: "Албум: дел не успеа",
  render: () =>
    albumParts(
      resultCard(
        <UploadResult
          uploaded={38}
          failed={[
            failedFile(1, "IMG_4812.jpg", "Врската се прекина додека се прикачуваше. Проверете го интернетот и обидете се повторно."),
            failedFile(2, "VID_0033.mp4", "Не успеа прикачувањето. Обидете се повторно."),
          ]}
          skipped={[
            { key: 3, name: "VID_0031.mp4", reason: "Видеото е подолго од 30 секунди." },
            { key: 4, name: "IMG_4790.heic", reason: "Оваа фотографија не може да се обработи. Обидете се со JPEG или направете screenshot." },
          ]}
          onRetry={() => {}}
        />,
      ),
    ),
};

export const AlbumVideoLimit: Story = {
  name: "Албум: многу видеа, почекајте",
  render: () =>
    albumParts(
      resultCard(
        <UploadResult
          uploaded={30}
          failed={["VID_0040.mp4", "VID_0041.mp4", "VID_0042.mp4"].map((name, i) =>
            failedFile(i, name, "Прикачивте многу видеа — обидете се повторно за неколку минути.", true),
          )}
          skipped={[]}
          onRetry={() => {}}
        />,
      ),
    ),
};
