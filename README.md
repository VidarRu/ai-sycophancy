# ai-sycophancy

Låt dig utforska fenomenet med AI-inställsamhet.

*Medhållet* (arbetsnamn) är en workshopövning där en grupp försöker tjata sig till medhåll från en liten språkmodell som körs i den egna webbläsaren. Tredje delen i serien efter [Inuti AI-hjärnan](https://github.com/VidarRu/insidan-av-ai) och [Inuti AI-sökningen](https://github.com/VidarRu/inuti-ai-sokningen).

Se `PROGRESS.md` för läget, `docs/PLAN.md` för planen och `docs/BRIEF.md` för idén.

## Spiken

```bash
npm install
bash scripts/hamta_modeller.sh onnx-community/gemma-3-1b-it-ONNX q4
node scripts/spik.mjs onnx-community/gemma-3-1b-it-ONNX
```

Samtalen sparas i `spik/`.

Koden är MIT-licensierad. Texterna är CC BY 4.0.
