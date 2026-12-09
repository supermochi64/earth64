# Post-Soviet streets: shared patterns

For RU, BY, UA, MD and, with the differences in `central_asia.md`, KZ, UZ, TM, KG, TJ.
The Baltic states (LT, LV, EE) share the housing stock and the courtyards but have EU plates, EU signs and
Latin script: see `central_europe.md`. Vienna-convention basics are in `europe_vienna_signs.md`.
Country pages hold only what differs.

Some facts are general field knowledge that no source page here spells out; treat them as
defaults a country page may override. Everything else has a source at the bottom.

## 1. Script and wording

- Cyrillic everywhere in RU, BY, UA, KG, TJ, KZ (KZ moving to Latin from 2023 to 2031), Transnistria and part of MD.
  The engine must carry the Russian set plus Ukrainian і ї є ґ ', Belarusian і ў, Kazakh ә ғ қ ң ө ұ ү һ і,
  Kyrgyz ң ө ү, Tajik ғ ӣ қ ӯ ҳ ҷ, Tatar ә ө ү җ ң һ, Bashkir ғ ҙ ҡ ң ө ҫ ү һ ә, Sakha ҕ ҥ ө һ ү.
- Shop signs are very often set in **capitals**, in a wide bold grotesque or a condensed GOST-like face,
  frequently with the type of shop as the big word ("ПРОДУКТЫ", "АПТЕКА", "ШИНОМОНТАЖ") and a proper name in
  guillemets after it: `Магазин «Ромашка»`, `Кафе «Уют»`. The «» quotes are part of the look.
- Street words (Russian): улица (ул.), проспект (пр-т, просп.), переулок (пер.), бульвар (б-р), шоссе (ш.),
  площадь (пл.), набережная (наб.), проезд (пр.), тупик, микрорайон (мкр.), квартал (кв-л).
  On signs the type word may come after the name ("Тверская улица") or before ("улица Ленина"); names after people
  stand in the genitive ("улица Гагарина", "проспект Мира").
- Addresses: house number plus корпус (к., корп.) and строение (стр.): "д. 12 к. 2", "12к2", "15 стр. 1".
  Over each entrance (подъезд) a small plate gives the entrance number and the flat range, e.g. "Подъезд 3 / кв. 73–108"
 .

## 2. Street name signs

- Classic Soviet/post-Soviet corner sign: a rectangle on the building corner at about the first-floor sill,
  often a **light box** (квартальный указатель) with the street name on a long panel and the house number on a
  square panel beside it, lit at night.
- Moscow (2013 regulation, rolled out 2014-2018): **white letters on blue**. Main streets ("магистральный"):
  1.90 x 0.475 m name panel plus a 0.475 x 0.475 m number panel, internally lit; residential streets ("квартальный"):
  1.30 x 0.325 m plus 0.325 x 0.325 m. Box depth 70-150 mm. Before that every address sign was 0.9 x 0.3 m.
  In Soviet times plates were mostly black on white, in the 1990s many were blue on white.
- Elsewhere: blue-on-white, white-on-blue and black-on-white plates all occur; city-specific standards (Kyiv: dark blue,
  see UA.md). In small towns, painted tin plates and stencilled numbers on the wall are common.
- Bilingual: in national republics of Russia and in KZ, KG, TJ and BY the state language comes first (top), Russian
  below, often in the same size; Latin transliteration as a third line in capitals.

## 3. Road signs

- GOST R 52289/52290 (RU), STB 1140 (BY), DSTU 4100:2021 (UA) and the Central Asian standards all descend from the
  Soviet GOST 10807-78 set: Vienna shapes, white-field warning triangles, a narrow GOST-type alphabet.
- The octagonal STOP sign reads **Latin "STOP"** in RU, BY and UA (the Vienna text). Russia uses Cyrillic "СТОП" only on
  the supplementary stop-line sign 6.16; Belarus writes it in Latin even there.
- Direction signs: main roads blue with white text, motorways green; local signs white. Place-name (town entry) signs
  are white with black text, or blue on the way to a place.
- Pedestrian crossings: zebra, and in RU, BY, UA many are painted **yellow and white** alternating bars, often with
  the crossing sign on a fluorescent yellow-green backing board. Kerbs on main roads are painted **black and white**
  or white only, and low steel pedestrian railings run along big roads.

## 4. Plates

| country | format | look |
|---|---|---|
| RU | `А 123 ВС 77` (12 Cyrillic letters that look Latin) | white, black, 520 x 112 mm, right box with region number, "RUS" and flag; taxis and buses yellow `АВ 123 77`; police blue; diplomatic red |
| UA | `АВ 1234 ВС` | white, black, left band in flag colours with "UA" and the trident |
| BY | `1234 АВ-7` | white, black, the flag above "BY" on the left, no blue band |
| MD | `ABC 123` | white, black, wide blue band with the flag and "MD" |
| KZ | `123 ABC 02` | white, black, flag and "KZ" on the left, region number on the right (see KZ.md) |
| UZ | `01 A123BC` | white, black, region code at the left in a box, flag and "UZ" on the right |
| KG | `01 123ABC` | white, black, region code with the flag and "KG" under it on the left |
| TJ | `1234AB56` | white, black, flag and "TJ" |
| TM | `AB 12 34 CD` | white, black, flag above "TM" on the left |

## 5. Shared props

| prop id | look | size (m) |
|---|---|---|
| `gas_pipe` (new id) | **yellow-painted steel gas pipes** (#e8b100 to #f2c200) running along facades at 2-3 m, bridging over gateways and driveways in a hoop, with red-handled valves. Typical for low-rise and private houses in RU, UA, MD, the Caucasus and all of Central Asia | dia 0.05-0.1; runs 10-50 |
| `kiosk` | **ларёк / павильон**: a steel or plastic box kiosk, often a row of them near a stop or metro (`kiosk_cluster`): "Продукты", "Шаурма", "Цветы", "Пресса", "Ремонт обуви", "Табак". Roll-down steel shutters, window full of goods and price cards | 2-3 x 2 x 2.6 |
| `bus_shelter` | Soviet concrete or steel pavilions, often with mosaic or painted panels in the provinces; in cities glass shelters with ad panels | 4 x 1.5 x 2.6 |
| `dumpster` | container yard (контейнерная площадка): 3-6 steel bins of 0.75-1.1 m³ with lids, green, blue or grey, in a three-sided brick or metal-sheet pen | 1.3 x 0.9 x 1.2 each |
| `utility_pole` | concrete poles with a slotted or square section, lamp arm on top, wires and street lights on the same pole | 0.3 x 0.3 x 9 |
| `street_lamp` | concrete or steel pole with a cobra-head arm and an orange sodium lamp (newer LED) | 9-10 |
| `whitewashed_trunk` | tree trunks painted white with lime to 1-1.5 m in spring, kerb stones painted white or black and white with them | 1.2 high |
| `kerb_paint` | kerbs painted black and white (main roads) or white, renewed before May holidays | 0.15 high |
| `fence_railing` | low painted steel railings along pavements and lawns, often green or grey, 0.5-1.2 m | |
| `playground` (new id) | courtyard playground: steel climbing frames, swings, a slide, a wooden sandbox, all painted in bright enamel (red, yellow, blue, green); newer ones are moulded plastic kits | 10 x 10 area |
| `carpet_rack` (new id) | выбивалка: a steel frame of tubes, about 2 m high and 2-3 m wide, for beating carpets; doubles as a washing-line post | 2.5 x 0.1 x 2 |
| `planter` | painted car-tyre planters cut into swans, flowers or zigzags, white or rainbow colours, in courtyards and village front gardens | 0.6 x 0.6 x 0.3 |
| `bench` | entrance bench (лавочка) beside each подъезд door: wooden slats on concrete or steel legs | 1.8 x 0.5 x 0.8 |
| `memorial` | WWII memorial with a soldier, a tank or an eternal flame; Lenin statues still in RU, BY and Central Asia; removed in UA | 3-8 |
| `satellite_dish` | dishes on balconies of panel blocks | 0.6 dia |
| `well` | village well with a wooden roof and a winch, or a well-sweep (журавль) in UA, MD, south RU | 1.2 x 1.2 x 2.2 |
| `street_vendor_cart` | summer kvass barrel: a yellow or orange tank trailer with "КВАС" and a tap, seller on a stool under an umbrella; ice-cream carts | 2.5 x 1.3 x 1.6 |

## 6. Microrayon courtyards (двор)

The ordinary residential view and the best place for life in a level:

- 5-storey brick or panel **khrushchyovka**, 9-, 12- and 16-storey panel blocks, set around a large shared courtyard.
  Facades in grey panels, white or beige tiles, sometimes painted pastel stripes; new paint jobs in bright colour blocks.
- Every entrance: a concrete slab canopy, a steel door with an intercom panel and an entrance-number plate,
  a bench on each side (`benches_babushka`), a dustbin, flower beds behind a low fence, cats.
- Balconies closed in with all sorts of glazing (`glazed_balconies`), drying laundry, AC units, satellite dishes.
- Courtyard: a playground, the carpet rack, washing-line posts, a container yard, parked Ladas and foreign cars on the
  lawn edges, often a row of steel garages or "ракушка" shell garages (`garages_row`), bare-earth paths, birch, poplar
  and lilac trees, whitewashed trunks.
- At the edge of the estate: a one-storey shopping pavilion with "ПРОДУКТЫ", a pharmacy, a hairdresser and a
  "Ремонт обуви" kiosk.

## 7. Liveliness

`benches_babushka`, `garages_row`, `kiosk_cluster`, `glazed_balconies`, `street_animals` (stray dogs and courtyard
cats), `market_crowd` at the rynok (рынок), `laundry_line` on balconies, `posters` (adverts stuck on entrance doors and
poles: "Куплю квартиру", "Сдаётся", tear-off phone strips), `graffiti` (also stencilled phone numbers of drug sellers
on pavements in RU/UA cities), and grannies selling vegetables, seeds and flowers on upturned crates
outside metro stations.

## 8. Vehicles

- Lada (VAZ-2101 to -2107 "classic", Niva, Granta), UAZ "Bukhanka" van, GAZelle minibuses as marshrutkas (marked
  with route number boards in the windscreen), Soviet PAZ buses (small, yellowish or cream), trolleybuses with twin
  poles in almost every big city, trams in many.
- A white or yellow Gazelle marshrutka with a cardboard route list in the windscreen is the single most typical vehicle
  of the region. In Central Asia it is the Daewoo/Chevrolet Damas (see `central_asia.md`).

## Sources

- https://www.mos.ru/news/item/85059073/ (Moscow navigation history and styles)
- https://xn----7sbbargadqmrqs4bqxm5l.xn--p1ai/reglament-razm/ (Moscow street-sign regulation sizes)
- https://realty.ria.ru/20180222/1515113572.html (evolution of Moscow address plates)
- https://www.artlebedev.com/moscow/plates/process/
- https://en.wikipedia.org/wiki/Traffic_signs_in_post-Soviet_states
- https://en.wikipedia.org/wiki/Road_signs_in_Russia
- https://en.wikipedia.org/wiki/Road_signs_in_Belarus
- https://en.wikipedia.org/wiki/Road_signs_in_Ukraine
- https://en.wikipedia.org/wiki/Vehicle_registration_plates_of_Russia
- https://en.wikipedia.org/wiki/Vehicle_registration_plates_of_Ukraine
- https://en.wikipedia.org/wiki/Vehicle_registration_plates_of_Europe
- https://en.wikipedia.org/wiki/Vehicle_registration_plates_of_Uzbekistan
- https://en.wikipedia.org/wiki/Vehicle_registration_plates_of_Kyrgyzstan
- https://en.wikipedia.org/wiki/Vehicle_registration_plates_of_Tajikistan
- https://en.wikipedia.org/wiki/Vehicle_registration_plates_of_Turkmenistan
- https://en.wikipedia.org/wiki/Marshrutka
- https://en.wikipedia.org/wiki/Khrushchyovka
- https://en.wikipedia.org/wiki/Post_box (Russia and Belarus blue, Ukraine yellow)
