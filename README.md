<p align="center"><img src="medien/strom-marke.svg" width="120" alt="Strom logo"></p>
<h1 align="center">Strom</h1>
<p align="center"><b>The urban cycling app for your indoor trainer.</b><br>Ride through Düsseldorf, Berlin and Paderborn in 3D, right on your Mac.</p>
<p align="center"><i>Mac download 0.1.1 · Five loops in the development version</i></p>
<p align="center"><a href="https://github.com/jwckr/strom/releases/download/v0.1.1/Strom-0.1.1.dmg"><b>Download 0.1.1 for Mac</b></a> · <a href="https://jwckr.github.io/strom/">See it in motion</a> · <a href="#build-it-yourself">Build it yourself</a></p>

![Riding into the evening sun on the Rhine promenade in Düsseldorf](medien/sonne.jpg)

## Three cities, five loops

| Loop                   | Where                 | Distance | Climbing |
| ---------------------- | --------------------- | -------- | -------- |
| Rheinrunde             | Düsseldorf            | 9.1 km   | 32 m     |
| Löricker Runde         | Düsseldorf            | 13.2 km  | 35 m     |
| Große Rheinschleife    | Düsseldorf to Krefeld | 36.9 km  | 65 m     |
| Havelrunde             | Berlin                | 22.1 km  | 153 m    |
| Haxterberg und Almetal | Paderborn             | 24.5 km  | 248 m    |

Roads, elevation and buildings come from open map and survey data, rebuilt for the game.

The [Mac download](#install) includes the four loops in Düsseldorf and Berlin. To ride [Haxterberg und Almetal](src/paderborn-course/README.md) in Paderborn, [build the development version](#build-it-yourself). Thanks to [@DavidIsermann](https://github.com/DavidIsermann) for contributing the [Paderborn loop](https://github.com/jwckr/strom/pull/1).

## Your ride

![Cockpit with power, speed, time and map](medien/cockpit-en.webp)

- Ride freely, hold a power target or stay in your heart rate range.
- Set minutes or kilometres and ride for a finish line.
- Open live statistics mid-ride. Look at charts, splits and climbs afterwards, or replay the ride in 3D.
- Choose from seven jerseys and set up colours, name and number.
- Your rides stay in the browser on your Mac. No account needed.

![Kit room with jerseys and colours](medien/umkleide-en.webp)

## Install

You need a Mac with Apple silicon, macOS 13 or later and [Google Chrome](https://www.google.com/chrome/). To train, add a Bluetooth trainer (FTMS). The demo ride works without one.

1. Download [Strom-0.1.1.dmg](https://github.com/jwckr/strom/releases/download/v0.1.1/Strom-0.1.1.dmg), about 390 MB, and open it.
2. Drag **Strom** onto the folder next to it, which is your Applications folder.
3. Open Strom. macOS says it cannot verify the app. Click **Done**.
4. In **System Settings > Privacy & Security**, scroll down and choose **Open Anyway** next to Strom. You do this once, because Strom is not notarised by Apple yet.
5. Strom opens in Chrome, with a bicycle in the menu bar. Choose **Demo ride** for a first look. To train, pedal briefly and choose **Connect hardware**.

The app starts in German. For English, open **Einstellungen** (the gear), then **Bedienung**, and click **English**.

To quit, save your ride first, then use the bicycle in the menu bar. To remove Strom, delete it from Applications. Your rides stay in your Chrome profile until you delete the website data for `localhost:5190`.

## This is a very early version

Strom 0.1 is a first look. Expect rough edges, and please [open an issue](../../issues) when something breaks.

- **Trainer control is experimental.** Power targets have been tried on one trainer. We still need to confirm that the trainer reliably releases the load when control stops. The app asks before taking control.
- **WHOOP works, other brands are untested.** Heart rate from a WHOOP band has been tested and works. Watches, sensors and trainers from Garmin, Apple and other brands have not been tried yet. Devices with standard Bluetooth profiles may work. There is no Apple Watch app.
- **No online multiplayer yet.** Two people can ride together only on the same local network. Riding with friends in other places is planned.
- **Mac and Chrome only.** On smaller Macs the picture can stutter in large windows.

## Build it yourself

You need [Node.js](https://nodejs.org) 22.12 or later and Google Chrome.

```sh
git clone https://github.com/jwckr/strom.git
cd strom
npm ci
npm run assets:sync   # optional public pack with terrain, city models and films, about 344 MB
npm run assets:check  # verify the installed pack
npm start             # builds Strom and opens http://localhost:5190
```

For a lighter installation, skip both asset commands. All five loops also work with simplified scenery. The [public pack](https://github.com/jwckr/strom/releases/tag/v0.1.0) predates Paderborn. The game uses simpler buildings there and shows an elevation profile when a preview is missing. You can install the [optional Paderborn previews](tools/welcome/README.md#paderborn) separately before building.

For development use `npm run dev` on port 5187. `npm test` runs the unit tests. See [Contributing](CONTRIBUTING.md) for verified data packs, release checks and the test ports.

To build `Strom.app` on a Mac with Apple silicon, install the Xcode command line tools (`xcode-select --install`), then:

```sh
npm run build
bash native/mac-ble/build.sh
node native/mac-app/runtime.mjs
node native/mac-app/build.mjs
```

| Folder                                    | What is inside                                                                   |
| ----------------------------------------- | -------------------------------------------------------------------------------- |
| `src/world`, `src/city`, …                | The 3D world, one folder per place                                               |
| `src/ui`                                  | The interface                                                                    |
| `src/training`, `src/ride`, `src/sensors` | Goals, riding physics, Bluetooth                                                 |
| `native`                                  | The Mac app and its Bluetooth helper                                             |
| `tools`                                   | Scripts that turn open map and survey data into the world                        |
| `docs`                                    | Developer notes, mostly in German. Start with [Entwicklung](docs/Entwicklung.md) |

## Add your city

You can bring your own city to Strom. [Adding a city](docs/Adding-a-city.md) explains the whole way, from the first research and open survey data to buildings, trees and the comparison with aerial images. [Data sources](docs/Data-sources.md) lists where to find the data. If you work with a coding agent, it finds the ground rules in [AGENTS.md](AGENTS.md).

Development happens here on `main`. Start a short branch from the latest public commit and send a [pull request](CONTRIBUTING.md). Bug reports and ideas are welcome as [issues](../../issues).

## Licences

The code of Strom is free software under the [GNU AGPL 3.0](LICENSE) or later. You may use, change and share it. If you pass on a changed version, or let others use it over a network, you have to share its source code under the same licence. There is no warranty. The name Strom and its logo are not covered, so please give your own version a different name.

The AGPL does not apply to the data from other sources. It keeps its own licences:

| Data                                                                                    | Source                                                                  | Licence                                                                  |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Maps and everything derived from them, such as the tables and coordinate lists in `src` | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)               |
| Terrain, buildings and aerial images                                                    | Geobasis NRW, City of Düsseldorf, Geoportal Berlin                      | [Data licence Germany – Zero 2.0](https://www.govdata.de/dl-de/zero-2-0) |
| Surfaces and skies                                                                      | [Poly Haven](https://polyhaven.com/)                                    | CC0                                                                      |
| Faces, based on                                                                         | [MakeHuman](https://static.makehumancommunity.org/)                     | CC0                                                                      |

The READMEs in the source folders name the source of each data set. Libraries and fonts keep their own licences too. In the app, you find all licence texts under **Licences and map data** in the menu bar.

Strom is a game. Do not use its routes to navigate outside.
