# BO2 Emblem Studio

Turn a picture into a Black Ops II emblem. The whole app is one HTML file. Open it in Chrome or Edge, upload an image, and the studio builds a stack of up to 32 game shapes you can edit and recreate in-game.

No install, no account, and no upload. Your pictures stay on your computer.

## Get started

1. Download **[BO2 Emblem Studio.html](BO2%20Emblem%20Studio.html)**.
2. Open that file in Chrome or Edge.
3. Click **Upload image**, or drop a picture onto the window. You can also try the included [wolf sample](public/wolf.png).
4. Crop the picture, then click **Auto convert**.
5. Tweak any layer if you want, then open **Recreation guide** to rebuild the emblem in Black Ops II.

That is the whole setup.

## Tips

- Flat logos, silhouettes, and simple art work better than photos or tiny text.
- A 32-layer emblem cannot copy every picture. Check the result before you spend time recreating it.
- **Save project** keeps your work as a JSON file you can open later. **Save PNG** exports the emblem image.
- The guide is a visual rebuild aid. It does not import directly into the game.

## For developers

The source app uses Node and Vite. Double-click `Start-Emblem-Tool.cmd`, or run:

```powershell
npm install
npm run dev -- --host 127.0.0.1
npm run standalone
```

`npm run standalone` rebuilds `BO2 Emblem Studio.html`.

## Credits

Shape assets: [505e06b2/Black-Ops-2-Emblem-Editor](https://github.com/505e06b2/Black-Ops-2-Emblem-Editor). The reused engine keeps its MIT license in `src/solver/search/LICENSE`.

Fan tool. Not affiliated with Activision or Treyarch.
