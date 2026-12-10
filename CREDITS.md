# Тихий хутор — источники

Игра оригинальная. Все готовые ресурсы взяты под лицензией **CC0 1.0** (общественное достояние, указание автора не обязательно — указываем с благодарностью).

## 3D-модели — Quaternius (https://quaternius.com), через OpenGameArt

| Пак | Страница | Что взято |
|---|---|---|
| LowPoly Crops Pack | https://opengameart.org/content/lowpoly-crops-pack | стадии роста овощей, урожай (`assets/crops.glb`); апельсиновое дерево, ягодный куст, плоды для сада и леса (`assets/content.glb`) |
| LowPoly Medieval Village Pack | https://opengameart.org/content/lowpoly-medieval-village-pack | домик, мельница, хлев, колодец, забор, сено, лавка, костёр (`assets/village.glb`) |
| LowPoly Survival Pack | https://opengameart.org/content/lowpoly-survival-pack | топор, брёвна (`assets/village.glb`) |
| Stylized Nature MegaKit | https://opengameart.org/content/stylized-nature-megakit | деревья, ели, кусты, трава, цветы, камни (`assets/nature.glb`) |
| LowPoly Medieval Village Pack + Stylized Nature MegaKit | см. выше | мельница и колодец (переконвертированы без «проволоки»), мешок, коробка, камушек; из MegaKit — ель Pine_4, сухое дерево, папоротник, растения, цветы, клевер, камушки, высокая трава; из LowPoly Crops Pack — ягодный куст, трава, гриб (`assets/world.glb`) |
| LowPoly Animated Farm Animal Pack | https://opengameart.org/content/lowpoly-animated-farm-animal-pack | корова, овца, свинья, лошадь (`assets/*.fbx`) |
| Ultimate Animated Character Pack | https://opengameart.org/content/animated-characters-pack | 18 героев для создания персонажа: Cowboy_Female/Male, Casual_Female, Casual_Male, Casual2_Female/Male, Casual3_Female/Male, Casual_Bald, Chef_Female/Male, Doctor_Female_Young/Old, Doctor_Male_Young, Kimono_Female, Suit_Female/Male, OldClassy_Male (одежда перекрашена в рабочую) (`assets/chars/*.json` — только сетка и скелет, без анимаций) |
| Universal Animation Library (Standard) | https://opengameart.org/content/universal-animation-library | ходьба, бег, стояние, сидение, подбор, работа на коленях и др. (`assets/anim/ual.json`) |
| Universal Animation Library 2 (Standard) | https://opengameart.org/content/universal-animation-library-2 | посадка, полив, сбор урожая, рубка дров, «ура», бросок (заброс удочки), лечь/встать и др. (`assets/anim/ual.json`) |

Статичные модели переконвертированы из OBJ в GLB, текстуры уменьшены до 512 px. У персонажей перекрашена кожа; сетки героев пересохранены в компактный JSON. Анимации библиотек UAL переносятся на скелет героев прямо в игре (character.js), из файлов взяты только нужные клипы.
| Ultimate House Interior Pack | https://opengameart.org/content/lowpoly-house-interior-pack | камин, комнатные растения, ковры, кресло (`assets/interior.glb`) |
| Fantasy Props MegaKit (Standard) | https://opengameart.org/content/fantasy-props-megakit | кровать, сундук, стол, стулья, скамья, шкаф, книжный шкаф, свечи, фонарь, чугунок, кружка, тарелки, бочка яблок, вазы, книги, свиток, гобелен (`assets/interior.glb`) |
| Ultimate Food Pack | https://opengameart.org/content/low-poly-food-pack | котелок с супом, сковорода, хлеб, банка, бутылка (`assets/interior.glb`) |
В доме окна взяты из Medieval Village Pack, у Fantasy Props отброшены карты нормалей; стены, пол, дверь и русская печь — процедурные (код игры).

Куры, петух, утки, пчёлы, курятник с флюгером, ульи, клумба, подсолнухи, корзинка, дымарь, рамка с сотами и банка мёда — тоже процедурные, в плоских цветах под паки Quaternius (`hens.js`, `ducks.js`, `bees.js`, `critteracts.js`); их голоса — кудахтанье, песня несушки, петушиное «кукареку», кряканье, жужжание пасеки, хлопанье крыльев, пыхтение дымаря и шорох зерна — синтезируются прямо в игре (`crittersfx.js`), файлов звука для них нет.
Пруд (вода, камыш, кувшинки), мостки, удочка, поплавок, рыбы, стрекозы, боровики, рамки грядок, парники, дождеватель и кормушка — собраны прямо в коде игры (`pond.js`, `forage.js`, `content.js`), без сторонних ресурсов.
Мастерская во дворе (сыроварня, коптильня, верстак), украшения двора (горшки с цветами, клумба, скворечник с птичкой, лавочка, фонарик, пугало, гирлянда), поделки (венок, горка из камешков, подвеска из перьев), шишки, камешки и перья, медный таз, банки варенья и полка для них, а также щелчок затвора в фото-режиме — сделаны кодом (`craftmodels.js`, `photo.js`), без сторонних ресурсов.
В OBJ мельницы и колодца есть пара отдельных рёбер (`l`), из-за которых загрузчик делал весь объект линиями; при конвертации `assets/world.glb` они вырезаны. Рельеф, горы, дальний лес (спрайты), облака, пламя, искры и дым костра нарисованы кодом (`world.js`, `fire.js`).


## Звуки и музыка (CC0)

Все записи — CC0 1.0. Почти все звуки обработаны для игры: вырезаны фрагменты, убран гул и резкие верха, выровнена громкость, перекодировано в mp3. Звон в `upgrade.mp3` синтезирован заново.

### Музыка — OpenGameArt

| Файл | Трек, автор | Страница |
|---|---|---|
| mus_meadow.mp3 | «Meadow Thoughts», écrivain (арфа) | https://opengameart.org/content/meadow-thoughts |
| mus_wooden_inn.mp3 | «Wooden Inn», indieteur | https://opengameart.org/content/wooden-inn |
| mus_sunset.mp3 | «Sunset Plains», yoiyami (первые 3:20) | https://opengameart.org/content/sunset-plains |
| mus_first_light.mp3 | «First Light Particles», yoiyami | https://opengameart.org/content/first-light-particles-%E2%80%93-cc0-atmospheric-pianoambient-track |
| mus_small_fire.mp3 | «A Small Fire Will Do (Calming Loop)», Trex0n (петля ×2) | https://opengameart.org/content/a-small-fire-will-do-calming-loop |

### Фон и звуки — OpenGameArt

| Файлы | Источник |
|---|---|
| rain.mp3 | AMB Rain Loop 2 — kresiek-the-furry — https://opengameart.org/content/amb-rain-loop-2 |
| step_grass_*, step_dirt_* (слой шороха) | Fantozzi's Footsteps (Grass/Sand & Stone) — Fantozzi / qubodup — https://opengameart.org/content/fantozzis-footsteps-grasssand-stone |
| harvest_*, feed_*, rustle_*, apple, mushroom (шорох) | 20 Rustles of dry leaves — qubodup — https://opengameart.org/content/20-rustles-dry-leaves |
| coins_*, door, door_open, door_close, collect, bed (одеяло) | 50 RPG sound effects — Kenney — https://opengameart.org/content/50-rpg-sound-effects |
| bird_3 … bird_6 | Ambient Bird Sounds — isaiah658 — https://opengameart.org/content/ambient-bird-sounds |

### Фон и звуки — Freesound (только CC0; страница звука: https://freesound.org/s/НОМЕР/)

| Файлы | Номер — название — автор |
|---|---|
| amb_day | 538793 — french sunny meadow at noon — bruno.auzet |
| amb_wind | 714265 — gusts in a tree — bruno.auzet |
| amb_night | 522299 — Crickets At Night - Raw sound — Defelozedd94 |
| fire, stove (огонь) | 729396 — Campfire 02 — HECKFRICKER |
| step_grass_*, step_dirt_* (удар) | 521587 — Hiking Boot Footsteps on Grass — Fission9 |
| step_wood_* | 543685 — Footsteps_Wood_Walk_Mono — Nox_Sound |
| water_* | 532890 — Watering with a Watering Can — Bricklover |
| well_* | 491705 — Wooden Crank, Handle with rope, winding — aUREa; 508178 — Water Pouring Out of Bucket — Breviceps |
| dig_* | 696531 — Digging Into Soft Soil with Small Trowell — dhallcomposer |
| harvest_*, mushroom | 387083 — Pull Plant — Jofae; 700532 — Pulls Out Plant — WxLMusic365 |
| chop_* | 753925 — Axe chopping wood — xkeril |
| feed_*, eat_1 | 365138 — Horse Eating — gibarroule |
| wood_1, wood_2 | 801818 — Throwing a log on a pile of logs — Sadiquecat; 194692 — PieceofWood05 — kingsrow |
| click | 692828 — Woodblock-soft — hollandm |
| cast | 853287 — Casting Fishing Rod for Game Fishing SFX — el_boss |
| reel | 831928 — Fishing reel winding — 1bob |
| fish_bite, plop | 853279 — Fishing Lure Plop Water - Game SFX — el_boss |
| splash | 321490 — Tiny Splash — dslrguide |
| stove (дверца) | 234735 — oven door 1 — FenrirFangs |
| bed (скрип) | 655947 — Bed Creaking FX — Santi171 |
| upgrade (молоток) | 707864 — Hammer on Wood — L.i.Z.e.L.l.E_+ |
| apple (щелчок ветки) | 354103 — few small branches snapping — Bini_trns |
| cow_1, cow_2, cow_3 | 163727 — Cow mooing in south of France — felix.blume; 401636 — cows_mooing_mono — Mystikuum; 181955 — Felix Blume - Cows Mooing 1 min — qubodup |
| sheep_1, sheep_2, sheep_3 | 710300 — Sheep baaing 5 — michaelperfect; 677221 — Ewe baa — satoristudios3; 692900 — Ewe Shetland Sheep Baa — satoristudios3 |
| pig_1 … pig_4 | 536746 — Pig.ogg — egomassive; 442906 — Pig Oink — qubodup; 442907 — Pig Grunt — qubodup; 652361 — Pig grunts — nomerodin1 |
| horse_1 … horse_3, horse_neigh | 538697 — horse snort — bruno.auzet; 475483 — Horse(snort)_3 — o_ciz; 826753 — Renill de cavall / Horse Neigh — Salsero_classic |
| bird_1, bird_2 | 423309 — Spring: Oriole and others birds in south of France — felix.blume |
| bird_7, bird_8 | 122618 — Chaffinch (ziablik) — urupin |
| bird_9, bird_10 | 515291 — European singing birds — Breviceps |
| owl_1, owl_2, owl_3 | 558396 и 558397 — owl_hooting — Gerent; 465697 — Owl Hoot — Breviceps |

## Сделано в коде (без готовых файлов)

- Гром — синтезирован прямо в игре (`seasons.js`: шум через фильтры с огибающей раскатов), записей нет.
- Снег, лепестки, листопад, радуга, молнии, лёд на пруду — процедурно, в шейдерах `seasons.js`.

## Гости и события (events.js)

Новых файлов со стороны нет. Соседи, коробейник, купец и гармонист — те же шаблоны героев Quaternius (CC0) и анимации Universal Animation Library (Quaternius, CC0), что и у героя. Дорога, почтовый ящик, посылка, ярмарка (арка, флажки, гирлянды, палатка, стол с самоваром), гармонь, украшения двора (пугало, скворечник, флюгер-петушок, самовар, огоньки), падающая звезда и светлячки собраны в коде игры. Товары на прилавке, бочка, ящики и скамья — модели Quaternius из паков, которые уже есть в игре. Гармонь, колокольчик падающей звезды и звук посылки синтезируются в Web Audio; наигрыши гармониста написаны для игры.

## Код

three.js r170 (MIT) — https://threejs.org
PeerJS 1.5.5 (MIT, © Michelle Bu, Eric Zhang и авторы) — https://peerjs.com — игра вместе по сети (`lib/peerjs.min.js`, лицензия — `lib/peerjs.LICENSE`). Сервер-посредник по умолчанию — бесплатный публичный 0.peerjs.com.
В сборку PeerJS вшиты: webrtc-adapter (BSD-3-Clause, © 2014 The WebRTC project authors, © 2018 The adapter.js project authors), sdp (MIT, © 2017 Philipp Hancke), eventemitter3 (MIT, © 2014 Arnout Kazemier), peerjs-js-binarypack (MIT, © 2012 Eric Zhang). Полные уведомления и тексты лицензий — в `lib/peerjs.LICENSE`.
