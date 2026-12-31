<p align="center"><img src="medien/strom-marke.svg" width="120" alt="Strom logo"></p>
<h1 align="center">Strom</h1>
<p align="center"><b>The urban cycling app for your indoor trainer.</b><br>Ride through Düsseldorf, Berlin and Paderborn in 3D, right on your Mac.</p>
<p align="center"><i>Pre-release 0.1.3 · Three cities, five loops</i></p>
<p align="center"><a href="https://github.com/jwckr/strom/releases/download/v0.1.3/Strom-0.1.3.dmg"><b>Download 0.1.3 for Mac</b></a> · <a href="https://jwckr.github.io/strom/">See it in motion</a> · <a href="#build-it-yourself">Build it yourself</a></p>

[![Passing Schloß Hamborn in the evening sun on the Paderborn loop](https://jwckr.github.io/strom/medien/fahrt-paderborn.jpg)](https://jwckr.github.io/strom/#haxterberg)

## Three cities, seven loops in this branch

| Loop                   | Where                 | Distance | Climbing |
| ---------------------- | --------------------- | -------- | -------- |
| Rheinrunde             | Düsseldorf            | 9.1 km   | 32 m     |
| Löricker Runde         | Düsseldorf            | 13.2 km  | 35 m     |
| Große Rheinschleife    | Düsseldorf to Krefeld | 36.9 km  | 65 m     |
| Grafenberger Bergrunde | Düsseldorf            | 22.0 km  | 165 m    |
| Havelrunde             | Berlin                | 22.1 km  | 153 m    |
| Haxterberg und Almetal | Paderborn             | 24.5 km  | 248 m    |
| Paderborner Seentour   | Paderborn             | 25.9 km  | 66 m     |

Roads, elevation and buildings come from open map and survey data, rebuilt for the game.

[Build from source](#build-it-yourself) to ride the [Grafenberg loop](src/grafenberg-course/README.md) and the [Paderborner Seentour](src/paderborn-course/Seentour.md). The development pack adds [street façades and films for Grafenberg](tools/welcome/README.md#grafenberger-bergrunde) and [detailed buildings and films for the lakes](tools/welcome/README.md#paderborner-seentour). With the public pack the new loops use simpler buildings and illustrated previews.

**New in 0.1.3** · Use the arrow keys to make pedalling easier or harder during a controlled workout. In a heart rate workout, Strom keeps your zone and continues from the new load. The ride view leaves more of the road visible. [Release notes](docs/releases/0.1.3.md)

Thanks to [David (@DavidIsermann)](https://github.com/DavidIsermann) for contributing [Haxterberg und Almetal in PR #1](https://github.com/jwckr/strom/pull/1), the [Paderborner Seentour in PR #2](https://github.com/jwckr/strom/pull/2) and the [Grafenberger Bergrunde in PR #3](https://github.com/jwckr/strom/pull/3). [See the ride](https://jwckr.github.io/strom/#haxterberg) · [Route and survey notes](src/paderborn-course/README.md)

## Your ride

![Cockpit with power, speed, time and map](https://jwckr.github.io/strom/medien/cockpit-en.webp)

- Ride freely or plan a workout with power targets, heart rate zones, warm-up and cooldown.
- Check trainer and heart rate signals before riding. Review the measured values for each workout phase afterwards.
- Set minutes or kilometres and ride for a finish line. Press **G** in a free demo ride to try 13 virtual gears.
- Open live statistics mid-ride. Look at charts, splits and climbs afterwards, or replay the ride in 3D.
- Choose from seven jerseys and set up colours, name and number.
- Your rides stay in the browser on your Mac. No account needed.

![Kit room with jerseys and colours](https://jwckr.github.io/strom/medien/umkleide-en.webp)

## Install

You need a Mac with Apple silicon, macOS 13 or later and [Google Chrome](https://www.google.com/chrome/). To train, add a Bluetooth trainer (FTMS). The demo ride works without one.

1. Download [Strom-0.1.3.dmg](https://github.com/jwckr/strom/releases/download/v0.1.3/Strom-0.1.3.dmg) and open it. All five loops and their scenery are included. A [SHA-256 checksum](https://github.com/jwckr/strom/releases/download/v0.1.3/Strom-0.1.3.dmg.sha256) is available.
2. Drag **Strom** onto the folder next to it, which is your Applications folder.
3. Open Strom. macOS says it cannot verify the app. Click **Done**.
4. In **System Settings > Privacy & Security**, scroll down and choose **Open Anyway** next to Strom. You do this once, because Strom is not notarised by Apple yet.
5. Strom opens in Chrome, with a bicycle in the menu bar. Choose **Demo ride** for a first look. To train, pedal briefly and choose **Connect hardware**.

The app starts in German. For English, open **Einstellungen** (the gear), then **Bedienung**, and click **English**.

To quit, save your ride first, then use the bicycle in the menu bar. Quit the old version before replacing it and use the same Chrome profile after updating. To remove Strom, delete it from Applications. Your rides stay in your Chrome profile until you delete the website data for `localhost:5190`.

## Known limits

Strom 0.1.3 is a pre-release. Expect rough edges, and please [open an issue](https://github.com/jwckr/strom/issues) when something breaks.

- **Trainer control is experimental.** During earlier rides, one trainer kept applying resistance after control stopped. The revised handover still needs to be checked on real hardware. You can follow a workout without giving Strom control.
- **Bluetooth compatibility is limited.** Heart rate has been tested with a WHOOP band. Other heart rate sensors may work over standard Bluetooth profiles. There is no Apple Watch app.
- **No online multiplayer yet.** Two people can ride together only on the same local network. Riding with friends in other places is planned.
- **Mac and Chrome only.** On smaller Macs the picture can stutter in large windows.

## Build it yourself

You need [Node.js](https://nodejs.org) 22.12 or later and Google Chrome.

```sh
git clone https://github.com/jwckr/strom.git
cd strom
npm ci
npm run assets:sync   # optional public pack with terrain, city models and films, about 393 MB
npm run assets:check  # verify the installed pack
npm start             # builds Strom and opens http://localhost:5190
```

For a lighter installation, skip both asset commands. All seven loops also work with simplified scenery. The local tour still shows maps and descriptions for the five published loops. The [0.1.2 data pack](https://github.com/jwckr/strom/releases/download/v0.1.2/Strom-assets-0.1.2.tar.gz) includes the detailed Paderborn city model and preview films for those five loops. The Mac app includes these files. If you have an older source checkout, run `npm run assets:sync` again after updating the code.

For development use `npm run dev` on port 5187. `npm test` runs the unit tests. See [Contributing](CONTRIBUTING.md) for verified data packs, release checks and the test ports.

To build `Strom.app` on a Mac with Apple silicon, install the Xcode command line tools (`xcode-select --install`), then:

```sh
npm run build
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
| `produkt`                                 | [Website, ride films and screenshots](produkt/README.md)                         |
| `docs`                                    | Developer notes, mostly in German. Start with [Entwicklung](docs/Entwicklung.md) |

## Add your city

You can bring your own city to Strom. [Adding a city](docs/Adding-a-city.md) explains the whole way, from the first research and open survey data to buildings, trees and the comparison with aerial images. [Data sources](docs/Data-sources.md) lists where to find the data. If you work with a coding agent, it finds the ground rules in [AGENTS.md](AGENTS.md).

Development happens here on `main`. Start a short branch from the latest public commit and send a [pull request](CONTRIBUTING.md). Bug reports and ideas are welcome as [issues](https://github.com/jwckr/strom/issues).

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
