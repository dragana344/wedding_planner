// The restaurant's table-by-table PDF: the kitchen sheet's per-table part as
// a file the kitchen can keep. Built with @react-pdf/renderer on the server,
// in the same ivory and gold as the printed kitchen sheet. It carries only
// what the nameless data carries: totals, tables, seats and menus. Venue-owned
// on purpose: nothing from the couple's keepsake or the media modules.
import path from "path";
import { Document, Ellipse, Font, G, Page, Rect, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { ALLERGY_COUNT_HINT, COUPLE_ALLERGY_NOTE, allergyHeadText, allergyPlaces, allergyPlacesText, allergyText, KITCHEN_EMPTY_MESSAGE, mismatchText, mixedGroupText, NO_ALLERGIES_MESSAGE, noChoiceText, seatsSummary } from "@/lib/kitchen-tables";
import { estimateNote, NO_MEAL_LABEL } from "@/lib/menu-numbers";
import { printContentBox, printScale, printTextSize, type PrintItem, type PrintRoom } from "@/lib/seating/print";
import type { KitchenSheetData } from "@/lib/venue/kitchen-sheet";

const FONT_DIR = path.join(process.cwd(), "assets", "fonts");
const SERIF = "KitchenSerif";
const SANS = "KitchenSans";

let fontsReady = false;
function registerFonts() {
  if (fontsReady) return;
  Font.register({
    family: SERIF,
    fonts: [
      { src: path.join(FONT_DIR, "CormorantGaramond-Regular.ttf") },
      { src: path.join(FONT_DIR, "CormorantGaramond-Italic.ttf"), fontStyle: "italic" },
      { src: path.join(FONT_DIR, "CormorantGaramond-SemiBold.ttf"), fontWeight: 600 },
    ],
  });
  Font.register({
    family: SANS,
    fonts: [
      { src: path.join(FONT_DIR, "Montserrat-Regular.ttf") },
      { src: path.join(FONT_DIR, "Montserrat-Medium.ttf"), fontWeight: 500 },
      { src: path.join(FONT_DIR, "Montserrat-SemiBold.ttf"), fontWeight: 600 },
    ],
  });
  Font.registerHyphenationCallback((word) => [word]);
  fontsReady = true;
}

const C = { paper: "#FBF7EE", tint: "#FAF3E2", gold: "#C9A24A", goldDark: "#A8822F", ink: "#2E2617", muted: "#8A7D64", line: "#EADDBF", warn: "#7D1F1F" };

const s = StyleSheet.create({
  page: { backgroundColor: C.paper, color: C.ink, fontFamily: SANS, fontSize: 9.5, paddingTop: 36, paddingBottom: 44, paddingHorizontal: 40 },
  title: { fontFamily: SERIF, fontStyle: "italic", fontSize: 24 },
  sub: { color: C.muted, marginTop: 2 },
  headcount: { marginTop: 14, fontSize: 12 },
  headcountNum: { fontFamily: SERIF, fontWeight: 600, fontSize: 24 },
  h2: { marginTop: 14, marginBottom: 5, fontSize: 10, fontWeight: 600, letterSpacing: 1, textTransform: "uppercase", color: C.goldDark, borderBottomWidth: 1, borderBottomColor: C.gold, paddingBottom: 2 },
  row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2.5, borderBottomWidth: 0.5, borderBottomColor: C.line },
  note: { marginTop: 6, padding: 6, backgroundColor: C.tint, borderWidth: 0.7, borderColor: C.gold, borderRadius: 4 },
  warn: { marginTop: 6, padding: 6, borderWidth: 0.7, borderColor: C.warn, borderRadius: 4, color: C.warn },
  empty: { marginTop: 8, fontFamily: SERIF, fontStyle: "italic", fontSize: 13, color: C.goldDark },
  table: { marginTop: 8, padding: 7, backgroundColor: "#FFFDF8", borderWidth: 0.7, borderColor: C.line, borderRadius: 4 },
  tableHead: { fontFamily: SERIF, fontWeight: 600, fontSize: 14 },
  summary: { fontWeight: 600, marginTop: 2, marginBottom: 3 },
  seatNo: { width: 44, color: C.muted },
  allergy: { marginTop: 4, color: C.warn },
  foot: { position: "absolute", left: 40, right: 40, bottom: 20, flexDirection: "row", justifyContent: "space-between", fontSize: 8, color: C.muted },
});

const PAGE_INNER_WIDTH = 595.28 - 80;
const SKETCH_MAX_HEIGHT = 250;
const SKETCH_GOLD = "#B8913A";

export function SketchItem({ item, scale }: { item: PrintItem; scale: number }) {
  const cx = item.x + item.w / 2;
  const cy = item.y + item.h / 2;
  const transform = item.rotation ? `rotate(${item.rotation} ${cx} ${cy})` : undefined;
  const stroke = 3 * scale;
  if (item.kind === "floor") {
    return (
      <G transform={transform}>
        <Ellipse cx={cx} cy={cy} rx={item.w / 2} ry={item.h / 2} fill="none" stroke={SKETCH_GOLD} strokeWidth={stroke * 2.5} />
      </G>
    );
  }
  if (item.kind === "pillar") return <Rect x={item.x} y={item.y} width={item.w} height={item.h} fill="#D8D0C2" transform={transform} />;
  const fontSize = printTextSize(item, scale);
  const label = item.text ? (
    <G transform={item.vertical ? `rotate(90 ${cx} ${cy})` : undefined}>
      <Text x={cx} y={cy + fontSize * 0.35} textAnchor="middle" fill={C.ink} style={{ fontFamily: SANS, fontWeight: 600, fontSize }}>
        {item.text}
      </Text>
    </G>
  ) : null;
  return (
    <G transform={transform}>
      {item.shape === "circle" ? (
        <Ellipse cx={cx} cy={cy} rx={item.w / 2} ry={item.h / 2} fill="#FFFDF8" stroke={SKETCH_GOLD} strokeWidth={stroke} />
      ) : (
        <Rect x={item.x} y={item.y} width={item.w} height={item.h} fill="#FFFDF8" stroke={item.kind === "zone" ? "#C7B79C" : SKETCH_GOLD} strokeWidth={stroke} />
      )}
      {label}
    </G>
  );
}

/**
 * One hall drawn with every table by its number (the same items as the
 * printed plan), so the kitchen can find "Маса 4". Layout only, no names.
 */
export function KitchenSketchPdf({ room, showName }: { room: PrintRoom; showName: boolean }) {
  const box = printContentBox(room);
  const scale = printScale(box);
  const height = Math.min(SKETCH_MAX_HEIGHT, (PAGE_INNER_WIDTH * box.h) / box.w);
  const width = (height * box.w) / box.h;
  return (
    <View wrap={false} style={{ marginBottom: 6, alignItems: "center" }}>
      <Svg width={width} height={height} viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}>
        {room.items.map((item) => (
          <SketchItem key={item.id} item={item} scale={scale} />
        ))}
      </Svg>
      {showName ? <Text style={{ fontSize: 8.5, color: C.muted }}>{room.name}</Text> : null}
    </View>
  );
}

/** Tables with more seats than this may break across pages; smaller ones stay in one piece. */
export const PDF_WRAP_SEATS = 30;

export function KitchenTablesPdf({ data }: { data: KitchenSheetData }) {
  const { tables: view, latest } = data;
  const allergies = allergyPlaces(view);
  const sub = [data.date, data.start, data.halls.join(", ")].filter(Boolean).join(" · ");
  return (
    <Document title={`Лист за кујна по маса — ${data.title}`} language="mk">
      <Page size="A4" style={s.page} wrap>
        <View>
          <Text style={s.title}>{`Лист за кујна по маса — ${data.title}`}</Text>
          <Text style={s.sub}>{sub}</Text>
        </View>

        {data.sketch.length > 0 ? (
          <View>
            <Text style={s.h2}>Скица на салата</Text>
            <Text style={{ color: C.muted, marginBottom: 4 }}>Бројот на секоја маса е ист како во листата подолу („Маса 4“).</Text>
            {data.sketch.map((room) => (
              <KitchenSketchPdf key={room.id} room={room} showName={data.sketch.length > 1} />
            ))}
          </View>
        ) : null}

        {latest ? (
          <View>
            <Text style={s.headcount}>
              {"Вкупно лица: "}
              <Text style={s.headcountNum}>{String(data.headcount)}</Text>
              {data.estimated > 0 ? `  (${estimateNote(data.estimated)})` : ""}
            </Text>
            <Text style={s.h2}>Менија</Text>
            {data.menus.map((m) => (
              <View style={s.row} key={m.id}>
                <Text>{m.name}</Text>
                <Text>{`${m.count}${m.estimated > 0 ? ` (${estimateNote(m.estimated)})` : ""}`}</Text>
              </View>
            ))}
            <View style={s.row}>
              <Text>{NO_MEAL_LABEL}</Text>
              <Text>{String(data.noMeal)}</Text>
            </View>
            {data.changes.length > 0 ? (
              <View style={s.note}>
                <Text style={{ fontWeight: 600 }}>Промени по испратените бројки — проверете со парот</Text>
                {data.changes.map((c) => (
                  <Text key={c.id}>{`• ${c.text}`}</Text>
                ))}
              </View>
            ) : null}
          </View>
        ) : (
          <Text style={s.headcount}>Парот сè уште не ги испратил бројките за мени.</Text>
        )}

        {latest || allergies.length > 0 ? (
          <View>
          <Text style={s.h2}>Алергии</Text>
          {data.allergySummary ? <Text>{`${COUPLE_ALLERGY_NOTE}: ${data.allergySummary}`}</Text> : null}
          {allergies.length > 0 ? <Text style={{ color: C.muted }}>{ALLERGY_COUNT_HINT}</Text> : null}
          {allergies.map((a) => (
            <View key={a.text} style={{ marginTop: 3 }} wrap={false}>
              <Text style={{ fontWeight: 600, color: C.warn }}>{allergyHeadText(a)}</Text>
              <Text>{allergyPlacesText(a)}</Text>
            </View>
          ))}
          {!data.allergySummary && allergies.length === 0 ? <Text>{NO_ALLERGIES_MESSAGE}</Text> : null}
          </View>
        ) : null}

        <Text style={s.h2}>Распоред по маса</Text>
        {view.isEmpty ? (
          <Text style={s.empty}>{KITCHEN_EMPTY_MESSAGE}</Text>
        ) : (
          <View>
            {view.seatingNotice ? <Text style={s.warn}>{view.seatingNotice}</Text> : null}
            {view.mismatch.length > 0 ? <Text style={s.warn}>{mismatchText(view.mismatch, view.sentEstimated)}</Text> : null}
            <Text style={{ marginTop: 6 }}>{`Зафатени места: ${view.totals.seats}`}</Text>
            {view.totals.menus.map((m) => (
              <Text key={m.name}>{`${m.count}× ${m.name}`}</Text>
            ))}
            {view.totals.noMeal > 0 ? <Text>{`${view.totals.noMeal}× ${NO_MEAL_LABEL}`}</Text> : null}
            {view.totals.noChoice > 0 ? <Text>{noChoiceText(view.totals.noChoice)}</Text> : null}
            {view.totals.mixedGroups.map((g) => (
              <Text key={`g${g.group}`}>{`Мешана група ${g.group} — ${mixedGroupText(g)}`}</Text>
            ))}
            {view.tables.map((t) => (
              <View style={s.table} key={`${t.roomId}-${t.elementId}`} wrap={t.seats.length > PDF_WRAP_SEATS}>
                <Text style={s.tableHead}>{`${t.title} · ${t.seatCount} ${t.seatCount === 1 ? "место" : "места"}`}</Text>
                {t.seatCount > 0 ? <Text style={s.summary}>{seatsSummary(t)}</Text> : null}
                {t.seats.map((seat, i) => (
                  <View style={s.row} key={`${seat.seatNumber}-${i}`}>
                    <Text style={s.seatNo}>{`Столче ${seat.seatNumber}`}</Text>
                    <Text>{seat.label}</Text>
                  </View>
                ))}
                {t.mixedGroups.map((g) => (
                  <Text key={g.group} style={{ marginTop: 3 }}>{`Мешана група ${g.group}: ${mixedGroupText(g)}${g.seatsHere ? ` (на оваа маса: ${g.seatsHere})` : ""}`}</Text>
                ))}
                {t.allergies.length > 0 ? <Text style={s.allergy}>{`Алергии: ${t.allergies.map(allergyText).join(", ")}`}</Text> : null}
              </View>
            ))}
          </View>
        )}

        <View style={s.foot} fixed>
          <Text>{`Генерирано на ${data.generatedAt}`}</Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

export async function renderKitchenTablesPdf(data: KitchenSheetData): Promise<Buffer> {
  registerFonts();
  return renderToBuffer(<KitchenTablesPdf data={data} />);
}
