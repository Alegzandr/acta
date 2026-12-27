# macOS bundle resources

`scripts/package.mjs` copies each `<lang>.lproj/InfoPlist.strings` into `Acta.app/Contents/Resources/`. They translate the permission prompts of `Info.plist` (ADR 0014, 8), whose English text the script reads from `en.lproj`. UTF-8.
