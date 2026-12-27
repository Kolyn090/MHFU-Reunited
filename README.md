# MHFU Reunited

*The hunt never ended.*

MHFU Reunited is an unofficial project for **Monster Hunter Freedom Unite on iOS**, built upon [Fairuzzzzz's FUPatch](https://github.com/Fairuzzzzz/FUPatch).

I started working on this project to make the game more comfortable to play on newer iOS devices, particularly iPads. Since then, the project has expanded to include power-efficiency improvements, localization and cross-platform multiplayer development.

## What's available

- **Interface and touch controls** that fit newer screens better, with larger and repositioned buttons on iPad. See [Interface and Controls](https://github.com/Kolyn090/MHFU-Reunited/wiki/Interface-and-Controls).
- **Lower CPU activity** in the graphics engine, which may improve battery life. See [Performance and Battery](https://github.com/Kolyn090/MHFU-Reunited/wiki/Performance-and-Battery).
- **Optional languages:** Japanese (日本語), Simplified Chinese (简体中文) and Traditional Chinese (繁體中文), alongside the five original languages. See [Localization](https://github.com/Kolyn090/MHFU-Reunited/wiki/Localization).
- **Restored Content (experimental, enabled by default):** 40 regional weapons and armor pieces, 7 materials, original quest rewards, 14 offline Challenge Quests, four Guild Card titles, a Piggie outfit and a collaboration bomb. An optional Japanese quest package, which is not included, adds ten collaboration event quests, 20 more pieces, 6 more materials and a second bomb. See [Restored Content](https://github.com/Kolyn090/MHFU-Reunited/wiki/Restored-Content).
- **Cheat Territory (experimental):** a Save Editor for the iOS version that can also change your hunter's name, and two optional cheats for offline quests, Damage Multiplier and Damage Display. The Wiki tells you how to get in. See [Gameplay and Cheats](https://github.com/Kolyn090/MHFU-Reunited/wiki/Gameplay-and-Cheats).
- **The original FUPatch improvements,** including device-specific layouts, Files app access and controller-related support.

There are seven device profiles for iPhone and iPad. Most of my own testing is on an iPad Air 11-inch (M2), so please check [Device Compatibility](https://github.com/Kolyn090/MHFU-Reunited/wiki/Device-Compatibility) before you choose one.

![Examples of enlarged and repositioned iPad controls](https://raw.githubusercontent.com/wiki/Kolyn090/MHFU-Reunited/assets/ui/ui-1-anonymized.png)

## Under development

**MHnet** is a multiplayer compatibility layer intended to let native iOS hunters meet and play together with PPSSPP hunters. Hunters on both platforms have already played quests together in private testing.

MHnet is **not yet publicly available**, and the patcher does not add it to your game. MHFU Reunited does not develop a patch for PSP or PPSSPP. See the [development progress](https://github.com/Kolyn090/MHFU-Reunited/wiki/Multiplayer-Development-Progress) for the current status.

## Patch your game

[**Open the browser-based patcher**](https://kolyn090.github.io/MHFU-Reunited/)

You will need your own original, decrypted international MHFU iOS 1.00.11 IPA and a compatible sideloading method. The patch is applied locally in your browser; your IPA is not uploaded, and the original file is not modified.

Restored Content is enabled by default and requires no additional files for the base restoration. The ten additional Japanese event quests require an optional quest package. The optional languages and cheats are off by default. The cheats are offered for iPad Air 11-inch and iPhone 12, 13 and 14 only. [Getting Started](https://github.com/Kolyn090/MHFU-Reunited/wiki/Getting-Started) explains every step.

This is experimental, heavily AI-assisted software. Unexpected bugs and data loss are possible. Use it at your own risk and **always back up your saves** before installing or updating.

**About Restored Content:** it uses the game's original save format. Restored items may appear as "dummy" in versions without Restored Content. Save persistence and downgrade compatibility have not yet been fully verified. Selected restoration features were tested on an iPad Air (M2) in private builds, while the standalone public implementation has passed offline verification. Please read [Save compatibility](https://github.com/Kolyn090/MHFU-Reunited/wiki/Restored-Content#save-compatibility-and-going-back) first.

**About Cheat Territory:** Damage Multiplier and Damage Display only take effect during offline gameplay. Enabling these features during online play has no effect. This first public version is experimental. It has passed checks on a computer, and I will continue testing it on devices after the release. The Save Editor works in your browser and does not upload your save. Changing a hunter's name has not been fully checked in the game yet, and the editor has not been tested in Safari.

## Documentation

The [MHFU Reunited Wiki](https://github.com/Kolyn090/MHFU-Reunited/wiki) has the guides, compatibility details and [FAQ](https://github.com/Kolyn090/MHFU-Reunited/wiki/Known-Limitations-and-FAQ). Before you install, please read [Save Data](https://github.com/Kolyn090/MHFU-Reunited/wiki/Save-Data) and [Safety and Privacy](https://github.com/Kolyn090/MHFU-Reunited/wiki/Safety-and-Privacy). New releases are listed in the [Log of Changes](https://github.com/Kolyn090/MHFU-Reunited/wiki/Log-of-Changes).

## Credits

Thank you to **Capcom** for the original game, **[Fairuzzzzz](https://github.com/Fairuzzzzz/FUPatch)** for FUPatch, and the [many other projects and contributors](https://github.com/Kolyn090/MHFU-Reunited/wiki/Credits-and-Acknowledgements) whose work helped make this possible. Thank you also to **viciousShadow** for preserving the Japanese event quests. The licenses of the software inside the browser patcher are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

MHFU Reunited is independent and is not affiliated with or endorsed by Capcom. The project does not distribute the original game IPA. The optional Japanese language support contains original Japanese game text by Capcom. The Chinese texts are unofficial translations of the game's text. The optional languages also use a modified language selection picture. Restored Content contains original Japanese names and descriptions by Capcom, and unofficial translations of them and of ten quests. The project does not distribute the Japanese quest package or its quest files, and none of the companies named in this content has endorsed it. The Save Editor contains the English names of items, equipment, monsters and awards from the game. Its name filter also uses hashes made from the game's own word lists, without permission from Capcom; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). All rights to the original game and its assets belong to their respective copyright holders. The cheats come as a compiled file whose source code is not public at the moment.
