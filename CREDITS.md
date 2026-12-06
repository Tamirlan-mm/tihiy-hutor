# Тихий хутор — источники

Игра оригинальная. Все готовые ресурсы взяты под лицензией **CC0 1.0** (общественное достояние, указание автора не обязательно — указываем с благодарностью).

## 3D-модели — Quaternius (https://quaternius.com), через OpenGameArt

| Пак | Страница | Что взято |
|---|---|---|
| LowPoly Crops Pack | https://opengameart.org/content/lowpoly-crops-pack | стадии роста овощей, урожай (`assets/crops.glb`); апельсиновое дерево, ягодный куст, плоды для сада и леса (`assets/content.glb`) |
| LowPoly Medieval Village Pack | https://opengameart.org/content/lowpoly-medieval-village-pack | домик, мельница, хлев, колодец, забор, сено, лавка, костёр (`assets/village.glb`) |
| LowPoly Survival Pack | https://opengameart.org/content/lowpoly-survival-pack | топор, брёвна (`assets/village.glb`) |
| Stylized Nature MegaKit | https://opengameart.org/content/stylized-nature-megakit | деревья, ели, кусты, трава, цветы, камни (`assets/nature.glb`) |
| LowPoly Animated Farm Animal Pack | https://opengameart.org/content/lowpoly-animated-farm-animal-pack | корова, овца, свинья, лошадь (`assets/*.fbx`) |
| Ultimate Animated Character Pack | https://opengameart.org/content/animated-characters-pack | 8 героев для создания персонажа: Cowboy_Female/Male, Casual_Female, Casual2_Female/Male, Casual3_Female/Male, Casual_Bald (`assets/chars/*.json` — только сетка и скелет, без анимаций) |
| Universal Animation Library (Standard) | https://opengameart.org/content/universal-animation-library | ходьба, бег, стояние, сидение, подбор, работа на коленях и др. (`assets/anim/ual.json`) |
| Universal Animation Library 2 (Standard) | https://opengameart.org/content/universal-animation-library-2 | посадка, полив, сбор урожая, рубка дров, «ура», бросок (заброс удочки), лечь/встать и др. (`assets/anim/ual.json`) |

Статичные модели переконвертированы из OBJ в GLB, текстуры уменьшены до 512 px. У персонажей перекрашена кожа; сетки героев пересохранены в компактный JSON. Анимации библиотек UAL переносятся на скелет героев прямо в игре (character.js), из файлов взяты только нужные клипы.

Пруд (вода, камыш, кувшинки), мостки, удочка, поплавок, рыбы, стрекозы, боровики, рамки грядок, парники, дождеватель и кормушка — собраны прямо в коде игры (`pond.js`, `forage.js`, `content.js`), без сторонних ресурсов.

## Звуки и музыка — OpenGameArt (CC0)

| Файл | Автор / страница |
|---|---|
| amb_day.mp3 | Forest Ambience — https://opengameart.org/content/forest-ambience |
| amb_night.mp3 | Crickets ambient noise (loopable) — https://opengameart.org/content/crickets-ambient-noise-loopable |
| rain.ogg | Rain (loopable) — https://opengameart.org/content/rain-loopable |
| fire.ogg | Fire crackling — https://opengameart.org/content/fire-crackling |
| music_1.ogg | «Etirwer» by Kistol — https://opengameart.org/content/etirwer |
| music_2.mp3 | «A Small Fire Will Do (Calming Loop)» by Trex0n — https://opengameart.org/content/a-small-fire-will-do-calming-loop |
| dig_*.ogg | 25 CC0 mud SFX — https://opengameart.org/content/25-cc0-mud-sfx |
| water_*.ogg, pop_*.ogg, door.ogg, click.ogg | 100 CC0 SFX — https://opengameart.org/content/100-cc0-sfx |
| chop_*.ogg, coins.ogg, wood_drop.ogg | 80 CC0 RPG SFX — https://opengameart.org/content/80-cc0-rpg-sfx |

## Код

three.js r170 (MIT) — https://threejs.org
